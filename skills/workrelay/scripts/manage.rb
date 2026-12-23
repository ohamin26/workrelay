#!/usr/bin/env ruby
# frozen_string_literal: true

require 'stringio'
require_relative 'route'
require_relative 'request'
require_relative 'checkpoint'

module WorkRelayManage
  Verify = WorkRelayVerify
  Intake = WorkRelayIntake
  Checkpoint = WorkRelayCheckpoint
  InvalidInput = Verify::InvalidInput
  OPTIONS = {
    'prepare' => [%w[--profile --task --file --criteria --record], %w[--target --base]],
    'change' => [%w[--intake --request --change --approve-change --approval-ref --notes], []],
    'save' => [%w[--intake --request --notes], []],
    'recover' => [%w[--intake --request], []]
  }.freeze
  USAGE = <<~TEXT
    Usage: ruby manage.rb prepare --profile PROFILE --task TASK --file ORIGINAL
                          [--target OWNER/REPO --base BRANCH] --criteria CRITERIA --record
           ruby manage.rb change --intake RECEIPT --request ORIGINAL --change PROPOSAL
                          --approve-change DIGEST --approval-ref REF --notes NOTES
           ruby manage.rb save --intake RECEIPT --request ORIGINAL --notes NOTES
           ruby manage.rb recover --intake RECEIPT --request ORIGINAL

    Use the local native workflow with either provider. Recovery output contains
    private notes. Plan changes require the exact proposal approved by the user.
  TEXT
  module_function

  def arguments(args)
    command = args.shift
    required, optional = OPTIONS.fetch(command) { raise InvalidInput, 'Unknown management operation.' }
    options = {}
    until args.empty?
      flag = args.shift
      value = flag == '--record' ? true : args.shift
      unless (required.include?(flag) || optional.include?(flag)) && !options.key?(flag) &&
             (value == true || (value && !value.empty? && !value.start_with?('--')))
        raise InvalidInput, 'Invalid management options. Use --help for usage.'
      end

      options[flag] = value
    end
    unless (required - options.keys).empty?
      raise InvalidInput, 'Management operation is missing a required option.'
    end

    [command, options]
  end

  def preview_intake(options)
    output = StringIO.new
    flags = options.slice('--profile', '--task', '--file', '--target', '--base').to_a.flatten
    status = Intake.run(flags, output: output)
    [status, output.string]
  end

  def version
    value = Intake.read_regular(File.expand_path('../VERSION', __dir__), 128, 'Skill version').strip
    Intake.version(value, 'Verifier skill version')
  end

  def present?(path)
    File.lstat(path)
    true
  rescue Errno::ENOENT
    false
  end

  def prepare(options)
    status, raw = preview_intake(options)
    return status unless status.zero?

    preview = Verify.json(raw, 'Intake preview')
    unless preview.fetch('implementationMethod', 'native') == 'native'
      raise InvalidInput, 'Managed preparation requires a native profile.'
    end

    records, task = preview.values_at('recordsDir', 'task')
    path = File.join(records, "#{task}.intake.json")
    input = Intake.read_regular(options.fetch('--criteria'), Verify::INPUT_LIMIT, 'Criteria')
    extra = Verify.json(input, 'Criteria')
    raise InvalidInput, 'Criteria must be an array.' unless extra.is_a?(Array)

    criteria = Verify.validated_criteria(Verify.profile_criteria(preview.fetch('verification')) + extra)
    Intake.save_snapshot(raw, records, task) unless present?(path)
    intake = Verify.intake_snapshot(path)
    unless intake.sha256 == Digest::SHA256.hexdigest(raw)
      raise Verify::RecordError, 'Existing intake differs from the prepared inputs.'
    end

    plan = Verify.with_task_lock(intake) do
      binding = WorkRelayRoute.binding({}, intake)
      if %w[execution execution-seal].any? { |key| present?(WorkRelayBinding.path(intake, key)) }
        raise InvalidInput, 'Managed preparation requires the existing native owner.' unless
          WorkRelayBinding.validated(intake).first.eql?(binding)
      end
      unless present?(File.join(records, Verify.plan_filename(task)))
        Tempfile.create('.criteria-', records) do |file|
          file.binmode.write(input)
          file.close
          Verify.freeze_plan({ '--criteria' => file.path }, intake, version)
        end
      end
      current = Verify.current_plan(intake)
      unless current['planVersion'] == 1 && current['criteria'] == criteria
        raise Verify::RecordError, 'Existing plan differs from the prepared criteria.'
      end

      WorkRelayRoute.bind_once(intake, binding)
      current
    end
    puts JSON.generate('status' => 'prepared', 'intake' => path, 'plan' => plan)
    0
  end

  def verify_request(intake, request)
    text = Intake.read_regular(request, Intake::REQUEST_LIMIT, 'Original request')
    unless WorkRelayRequest.matches?(intake, text)
      raise InvalidInput, 'The original request does not match this intake.'
    end

    route, = WorkRelayBinding.validated(intake)
    unless route.values_at('method', 'owner') == %w[native current-agent]
      raise InvalidInput, 'Managed operations require a native current-agent task.'
    end
  end

  def update(command, options, intake)
    path = WorkRelayBinding.path(intake, 'checkpoint')
    Verify.with_task_lock(intake) do
      verify_request(intake, options.fetch('--request'))
      case command
      when 'recover'
        saved = Checkpoint.read(intake, path)
        unless saved.eql?(Checkpoint.current(intake, saved.fetch('notes')))
          raise InvalidInput, 'The checkpoint does not match the current task.'
        end

        { 'status' => 'recovered', 'notes' => saved.fetch('notes'), 'plan' => Verify.current_plan(intake) }
      when 'save'
        Checkpoint.save(intake, path, options.fetch('--notes'))
        { 'status' => 'saved' }
      when 'change'
        change(options, intake, path)
      end
    end
  end

  def change(options, intake, path)
    # Validate the replacement summary before appending the approved plan.
    data = Verify.read_private(options.fetch('--notes'), 'Notes')
    notes = Verify.json(data, 'Notes')
    content = JSON.generate(Checkpoint.current(intake, notes)) + "\n"
    raise InvalidInput, 'Checkpoint is too large.' if content.bytesize > Verify::INPUT_LIMIT

    begin
      File.lstat(path)
      Checkpoint.read(intake, path)
    rescue Errno::ENOENT
      # The accepted change may establish the first checkpoint.
    end
    Tempfile.create('.notes-', intake.records) do |file|
      file.chmod(0o600)
      file.binmode.write(data)
      file.close
      plan = Verify.revise_plan(options, intake, version)
      Checkpoint.save(intake, path, file.path)
      { 'status' => 'changed', 'plan' => plan }
    end
  end

  def run(args)
    if args == ['--help'] || args == ['-h']
      puts USAGE
      return 0
    end

    command, options = arguments(args)
    return prepare(options) if command == 'prepare'

    intake = Verify.intake_snapshot(options.fetch('--intake'))
    puts JSON.generate(update(command, options, intake))
    0
  rescue InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue Verify::RecordError => e
    warn "Error: #{e.message}"
    73
  rescue SystemCallError, IOError, EncodingError, ArgumentError, JSON::GeneratorError
    warn 'Error: Cannot safely process the private management inputs.'
    74
  end
end

exit WorkRelayManage.run(ARGV) if $PROGRAM_NAME == __FILE__
