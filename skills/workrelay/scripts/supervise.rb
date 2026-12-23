#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'lib/supervisor'
require_relative 'lib/supervised_agent'
require_relative 'lib/live_codex'
require_relative 'lib/live_claude'
require_relative 'lib/verification_snapshot'
require_relative 'lib/validator_isolation'
require_relative 'lib/task_context'

# Keep automatic selection conservative. A changed provider protocol needs
# its own smoke test before it can be enabled without an explicit request.
module WorkRelayLiveMode
  CLIENTS = { 'codex' => 'codex-cli 0.179.0', 'claude' => '2.1.357 (Claude Code)' }.freeze
  module_function

  def available?(provider, validator, workspace, process:, automatic:)
    return false unless WorkRelayValidatorIsolation.available?(validator) &&
                        WorkRelayVerificationSnapshot.supported?(workspace, process: process)
    return true unless automatic

    status, version = process.call([provider, '--version'], '')
    status.success? && version.strip == CLIENTS.fetch(provider)
  rescue WorkRelayProcess::Failed, WorkRelayProcess::TimedOut, WorkRelayProcess::Interrupted
    false
  end
end

# The validator is deliberately separate from the model. Only an explicit,
# operator-owned executable outside the editable checkout can produce observations.
class WorkRelayLocalHost
  Invalid = WorkRelayVerify::InvalidInput

  def initialize(intake, provider, validator, timeout, guidance: WorkRelayTaskContext::GUIDANCE)
    @workspace = intake.workspace.fetch('path')
    @guidance = guidance
    @process = WorkRelayProcess.new(@workspace, timeout: timeout)
    @argv = WorkRelayAgent.argv(provider)
    @provider = provider
    @validator = validator
    @validator_id = validator_id
  end

  def cancel!
    @process.cancel!
  end

  # The marker belongs to the trusted executable, never to the checkout.
  # Old validators can require ambient settings or perform side effects.
  def live_enabled?(mode)
    return false if mode == 'off'
    return false if mode == 'auto' && !snapshot_compatible?

    supported = WorkRelayLiveMode.available?(@provider, @validator, @workspace, process: @process, automatic: mode == 'auto')
    raise Invalid if mode == 'on' && !supported

    supported
  end

  def call(operation, data, &early_check)
    raise WorkRelayProcess::Cancelled if @process.cancelled?
    raise Invalid unless validator_id == @validator_id

    case operation
    when :revision then revision
    when :verify then verify(data)
    when :work, :recover, :repair
      checkout_head
      adapter, tool = live_adapter if early_check
      prompt = WorkRelayTaskContext.prompt(operation, data, workspace: @workspace, features: @guidance, live_tool: tool)
      return live_turn(adapter, prompt, &early_check) if early_check

      status, stdout = @process.call(@argv, prompt)
      WorkRelayAgent.outcome(@provider, status, stdout)
    else raise Invalid
    end
  end

  private

  def snapshot_compatible?
    interpreter, marker = File.binread(@validator, 1024).lines.first(2).map(&:chomp)
    compatible = ["#!#{RbConfig.ruby}", "#!#{File.realpath(RbConfig.ruby)}", '#!/usr/bin/env ruby', '#!/bin/sh']
    compatible.include?(interpreter) && marker == '# workrelay: isolated-v1'
  end

  def live_adapter
    @provider == 'codex' ? [WorkRelayLiveCodex, WorkRelayLiveCodex::TOOL] :
                           [WorkRelayLiveClaude, WorkRelayLiveClaude::MODEL_TOOL]
  end

  def live_turn(adapter, prompt)
    @live = true
    @process.converse(adapter.argv) do |io|
      adapter.run(io, @workspace, prompt) do
        JSON.generate(WorkRelayTaskContext.live_result(yield, workspace: @workspace, features: @guidance))
      end
    end
  rescue WorkRelayProcess::Interrupted
    :interrupted
  end

  def validator_id
    stat = File.lstat(@validator)
    unless File.realpath(@validator) == @validator && !@validator.start_with?(@workspace + '/') &&
           stat.file? && stat.uid == Process.euid && stat.nlink == 1 && (stat.mode & 0o777) == 0o700
      raise Invalid, 'Expected an approved executable outside the workspace with mode 0700.'
    end
    [stat.dev, stat.ino, Digest::SHA256.file(@validator).hexdigest]
  end

  def git(*args)
    status, text = @process.call(['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', *args], '')
    raise Invalid unless status.success?

    text
  end

  def checkout_head
    raise Invalid unless git('rev-parse', '--show-toplevel').chomp == @workspace

    head = git('rev-parse', '--verify', 'HEAD').strip
    raise Invalid unless WorkRelayVerify::REVISION.match?(head)

    head
  rescue Invalid
    raise WorkRelaySupervisor::InvalidWorkspace
  end

  # Keep uncommitted work identifiable without staging or publishing it.
  def revision
    head = checkout_head
    if @live && WorkRelayVerificationSnapshot.hidden_entries?(git('ls-files', '-v', '-z'))
      raise Invalid
    end
    return head if git('status', '--porcelain', '--untracked-files=all').empty?

    hash = Digest::SHA256.new.update(head)
    # A validator may inspect staged content even when worktree bytes stay fixed.
    hash.update(Digest::SHA256.digest(git('ls-files', '--stage', '-z')))
    git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split("\0").sort.each do |name|
      file = File.join(@workspace, name)
      hash.update(name).update("\0")
      begin
        stat = File.lstat(file)
      rescue Errno::ENOENT
        hash.update('deleted')
        next
      end
      raise Invalid unless File.realpath(File.dirname(file)) == File.dirname(file)

      hash.update(stat.mode.to_s).update("\0")
      if stat.symlink?
        hash.update(Digest::SHA256.hexdigest(File.readlink(file)))
      elsif stat.file?
        hash.update(Digest::SHA256.file(file).hexdigest)
      else
        raise Invalid
      end
    end
    hash.hexdigest
  end

  def observations(data, before, snapshot: nil)
    raise Invalid unless validator_id == @validator_id

    input = data.slice('run', 'criteria', 'planSha256').merge('revision' => before)
    payload = JSON.generate(input) + "\n"
    status, output = if snapshot
                       WorkRelayValidatorIsolation.run(@process, [@validator], payload, snapshot: snapshot)
                     else
                       @process.call([@validator], payload)
                     end
    raise Invalid unless status.success? && output.bytesize <= WorkRelayVerify::INPUT_LIMIT

    result = WorkRelayVerify.json(output, 'Validator observations')
    return { 'checks' => result } if result.is_a?(Array)

    WorkRelayIntake.object(result, %w[checks regression], 'Validator report')
    raise Invalid unless result['regression'].is_a?(Hash)

    result
  end

  def verify(data)
    head = checkout_head
    before = revision
    report = if data['provisional']
               WorkRelayVerificationSnapshot.with(@workspace, process: @process, tick: @process.method(:check_deadline!)) do |copy|
                 raise Invalid unless revision == before && checkout_head == head

                 observations(data, before, snapshot: copy)
               end
             else
               observations(data, before)
             end
    raise Invalid unless checkout_head == head && validator_id == @validator_id

    report.merge('revision' => before, 'head' => head)
  end
end

module WorkRelaySupervise
  Invalid = WorkRelayVerify::InvalidInput
  USAGE = <<~TEXT
    Usage: ruby supervise.rb run --intake RECEIPT --request ORIGINAL --provider codex|claude
           --validator ABSOLUTE_EXECUTABLE --access allowed|denied|needs_input
           [--verify-first] [--live-verification[=auto|on|off]] [--background] [--timeout SECONDS]
           [--repair-guidance causes,minimal,diagnostics|none]
           ruby supervise.rb status --intake RECEIPT

    Explicitly delegate a checkpointed native task. A trusted 0700 validator
    receives the plan on stdin and returns the full JSON checks array. No publication.
    Default auto requires an isolated-v1 validator and supported isolation.
    A bare --live-verification means on. Unsupported forced runs stop before launch.
  TEXT
  module_function

  def parse(args)
    options = {}
    until args.empty?
      key = args.shift
      if key == '--live-verification' || key.start_with?('--live-verification=')
        mode = key == '--live-verification' ? 'on' : key.split('=', 2).last
        raise Invalid if options.key?('--live-verification') || !%w[auto on off].include?(mode)

        options['--live-verification'] = mode
        next
      end
      raise Invalid if options.key?(key)
      if %w[--background --verify-first].include?(key)
        options[key] = true
      else
        raise Invalid unless %w[--intake --provider --request --validator --access --timeout --repair-guidance].include?(key)
        value = args.shift
        raise Invalid unless value && !value.empty? && !value.start_with?('--')
        options[key] = value
      end
    end
    options
  end

  def run(args)
    if [%w[-h], %w[--help]].include?(args)
      puts USAGE
      return 0
    end
    command = args.shift
    options = parse(args)
    receipt = options.fetch('--intake')
    if command == 'status' && options.size == 1
      puts JSON.generate(WorkRelayNotice.read(WorkRelayVerify.intake_snapshot(receipt)) || { 'state' => 'idle' })
      return 0
    end
    raise Invalid unless command == 'run'

    timeout = Integer(options.fetch('--timeout', '1800'), 10)
    raise Invalid unless timeout.positive?
    provider = options.fetch('--provider')
    supervisor = WorkRelaySupervisor.new(receipt: receipt, request: options.fetch('--request'),
                                         access: options.fetch('--access'), provider: provider)
    guidance = WorkRelayTaskContext.features(options.fetch('--repair-guidance', WorkRelayTaskContext::GUIDANCE.join(',')))
    host = WorkRelayLocalHost.new(supervisor.intake, provider, options.fetch('--validator'), timeout, guidance: guidance)
    live = options['--access'] == 'allowed' && !options['--verify-first'] &&
           host.live_enabled?(options.fetch('--live-verification', 'auto'))
    job = lambda do |started = nil|
      %w[INT TERM].each { |name| Signal.trap(name) { host.cancel! } }
      result = supervisor.run(verify_first: options['--verify-first'], live_verification: live,
                              on_start: started, &host.method(:call))
      puts JSON.generate(result.reject { |k, _| k == 'notice' }.merge('liveVerification' => live))
      result['state'] == 'verified' ? 0 : 1
    end
    return job.call unless options['--background']

    # Keep a real terminal or redirected log for decision events, never keep
    # a caller's capture pipe open. The private status is always queryable.
    reader, writer = IO.pipe
    pid = Process.fork do
      reader.close
      Process.setsid
      STDIN.reopen(File::NULL)
      STDOUT.reopen(File::NULL, 'w')
      STDERR.reopen(File::NULL, 'w') if STDERR.stat.pipe? || STDERR.stat.socket?
      exit!(job.call(-> { writer.write('1'); writer.close }))
    end
    writer.close
    Process.detach(pid)
    raise Invalid unless reader.read(1) == '1'

    reader.close
    puts JSON.generate('state' => 'launched', 'pid' => pid, 'liveVerification' => live)
    0
  rescue Invalid, WorkRelayVerify::RecordError, ArgumentError, KeyError, SystemCallError, IOError
    warn 'Cannot start or inspect supervision. Check options, task lock, private files and validator.'
    64
  end
end

exit WorkRelaySupervise.run(ARGV) if $PROGRAM_NAME == __FILE__
