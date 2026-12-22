#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'verify'
require_relative 'lib/destination'
require_relative 'lib/github_pull_request'

module WorkRelayHandoff
  InvalidInput = WorkRelayVerify::InvalidInput
  RecordError = WorkRelayVerify::RecordError
  SHA = /\A[0-9a-f]{40}\z/
  FAILURE_STATUSES = %w[no_pr remote_head_missing merged closed blocked ambiguous head_changed draft].freeze
  USAGE = <<~TEXT
    Usage: ruby handoff.rb --intake RECEIPT.json --run RUN --checkout PATH --branch BRANCH
                           [--publish --title TITLE --body-file REVIEWED.md]

    Check for an open GitHub PR matching a completed verification run. Read-only
    on GitHub unless --publish is explicitly supplied. Never pushes or merges.
  TEXT

  module_function

  def arguments(args)
    required = %w[--intake --run --checkout --branch]
    optional = %w[--title --body-file]
    options = {}
    until args.empty?
      key = args.shift
      if (required + optional).include?(key)
        value = args.shift
        unless value.is_a?(String) && !value.empty? && !value.start_with?('--')
          raise InvalidInput, 'A required option value is missing.'
        end
      elsif key == '--publish'
        value = true
      else
        raise InvalidInput, 'Unknown handoff option.'
      end
      raise InvalidInput, 'Handoff options may not be repeated.' if options.key?(key)

      options[key] = value
    end
    unless required.all? { |key| options.key?(key) }
      raise InvalidInput, 'An intake, verification run, checkout, and branch are required.'
    end
    if options['--publish'] ? !optional.all? { |key| options.key?(key) } : optional.any? { |key| options.key?(key) }
      raise InvalidInput, 'Use --publish only with both an explicit title and a reviewed body file.'
    end

    options
  end

  def exists?(path)
    File.lstat(path)
    true
  rescue Errno::ENOENT
    false
  end

  def ensure_record(records, name, expected, create:)
    path = File.join(records, name)
    if exists?(path)
      actual = WorkRelayVerify.json(WorkRelayVerify.read_private(path, 'Handoff record'), 'Handoff record')
      unless actual == expected && actual['schemaVersion'].is_a?(Integer)
        raise RecordError, 'Existing handoff record conflicts with this branch or verified PR.'
      end
    elsif create
      WorkRelayVerify.save_private(records, name, JSON.pretty_generate(expected) + "\n")
    end
  end

  def with_task_lock(intake, &block)
    WorkRelayVerify.with_task_lock(intake, &block)
  end

  def publication_content(options, records)
    return [nil, nil] unless options['--publish']

    title = WorkRelayIntake.descriptive_text(options['--title'], 'PR title')
    raise InvalidInput, 'PR title must be valid UTF-8 and at most 256 bytes.' unless title.valid_encoding? && title.bytesize <= 256

    requested_path = File.expand_path(options.fetch('--body-file'))
    path = File.realpath(requested_path)
    records_prefix = records.end_with?('/') ? records : records + '/'
    if path.start_with?(records_prefix) || !File.lstat(requested_path).file?
      raise InvalidInput, 'PR body must be a reviewed regular file outside the private records directory.'
    end
    flags = File::RDONLY | File::NONBLOCK | File::NOFOLLOW
    File.open(path, flags) do |file|
      stat = file.stat
      original = File.lstat(requested_path)
      unless stat.file? && stat.nlink == 1 && original.file? && [stat.dev, stat.ino] == [original.dev, original.ino]
        raise InvalidInput, 'PR body must be a reviewed regular file, not a symlink or hard link.'
      end
      [title, WorkRelayIntake.bounded_utf8(file, 64 * 1024, 'PR body')]
    end
  rescue SystemCallError, IOError
    raise InvalidInput, 'Cannot read the explicitly reviewed PR body.'
  end

  def validate_branch!(destination, head)
    WorkRelayIntake.destination(destination.fetch('target'), head, 'Working branch')
    raise InvalidInput, 'The working branch and PR base must differ.' if head == destination.fetch('base')
  end

  def local_prerequisites!(intake, completed, execution = nil)
    # Advisory in status; authoritative in handoff and merge under the shared task lock.
    WorkRelayVerify.ensure_latest!(intake, completed)
    if exists?(File.join(intake.records, WorkRelayVerify.feedback_stop_filename(intake, completed.fetch('run'))))
      raise InvalidInput, 'Resolve the feedback stop and record a new verification run before handoff.'
    end
    revision = completed.fetch('revision')
    unless SHA.match?(revision)
      raise InvalidInput, 'The completed verification run must name a GitHub commit (40 lowercase hex characters).'
    end
    destination = WorkRelayDestination.resolve(intake)
    raise InvalidInput, 'This intake has no explicitly selected destination.' unless destination
    if execution && execution['owner'] == 'registered-session'
      validate_branch!(destination, execution.fetch('session').fetch('branch'))
    end

    destination
  end

  # This gate is local-only; callers performing handoff or merge hold the task lock.
  def local_requirements(options, intake)
    execution = nil
    completed = WorkRelayVerify.completed_run(intake, options.fetch('--run')) { |selected| execution = selected }
    destination = local_prerequisites!(intake, completed, execution)
    target, base = destination.values_at('target', 'base')
    head = options.fetch('--branch')
    validate_branch!(destination, head) unless execution['owner'] == 'registered-session'

    checkout = File.realpath(options.fetch('--checkout'))
    raise InvalidInput, 'A Git checkout directory is required.' unless File.directory?(checkout)

    if execution['owner'] == 'registered-session' && execution.fetch('session').values_at('worktreePath', 'branch') != [checkout, head]
      raise InvalidInput, 'Use the worktree and branch from the selected registered execution session.'
    end

    pin = { 'schemaVersion' => 1, 'task' => intake.task, 'intakeSha256' => intake.sha256,
            'target' => target, 'base' => base, 'branch' => head }
    [completed, checkout, pin]
  end

  def handoff(options, intake)
    with_task_lock(intake) do
      completed, checkout, pin = local_requirements(options, intake)
      target, base, head = pin.values_at('target', 'base', 'branch')
      revision = completed.fetch('revision')
      title, body = publication_content(options, intake.records)
      pin_name = "#{intake.task}.handoff-pin.json"
      identity_name = "#{intake.task}.handoff-pr.json"
      receipt_name = "#{intake.task}.#{completed.fetch('run')}.handoff.json"
      ensure_record(intake.records, pin_name, pin, create: false)
      # Routing and record writers honor the task lock, but external changes
      # to the selected workspace, session or playbook do not.
      revalidate_local = lambda do
        current = WorkRelayVerify.intake_snapshot(options.fetch('--intake'))
        unless current.sha256 == intake.sha256 && local_requirements(options, current) == [completed, checkout, pin]
          raise RecordError, 'The intake, execution binding or verification changed during handoff. Inspect GitHub before retrying.'
        end
      end
      pin_task = -> { ensure_record(intake.records, pin_name, pin, create: true) }
      before_publish = lambda do
        if [identity_name, receipt_name].any? { |name| exists?(File.join(intake.records, name)) }
          raise RecordError, 'This task previously handed off a PR that could not be found. Inspect GitHub; no replacement was opened.'
        end

        revalidate_local.call
        pin_task.call
      end
      remote = ResumePullRequest.new(target: target, base: base, head: head, local_head: revision, verified_head: revision,
                                     worktree: checkout, task: intake.task, open_pr: options['--publish'],
                                     title: title, body: body, portable_handoff: true, before_publish: before_publish)
      outcome = remote.run
      result = remote.observation
      unless outcome.zero? && %w[open created].include?(result[:status])
        status = result[:status]
        puts JSON.generate('status' => (FAILURE_STATUSES.include?(status) ? status : 'blocked'))
        # The shared transport class returns fixed messages (or a numeric HTTP status), never subprocess stderr.
        hint = status == 'no_pr' ? 'No open PR matches; confirm publication authority and use --publish with a reviewed title and body.' :
                                  result[:nextAction]
        warn "Error: #{hint || 'Inspect GitHub and retry the read-only handoff.'}"
        return 1
      end

      url = result[:prUrl]
      unless result.values_at(:localHead, :remoteHead, :prHead, :verifiedHead).all? { |sha| sha == revision } &&
             url.is_a?(String) && %r{\Ahttps://github\.com/#{Regexp.escape(target)}/pull/[1-9][0-9]*\z}i.match?(url)
        raise RecordError, 'Could not confirm the canonical open PR URL and verified commit.'
      end
      begin
        revalidate_local.call
      rescue InvalidInput => e
        raise RecordError, "#{e.message} Inspect GitHub before retrying; an open PR may already exist."
      end
      pin_task.call
      ensure_record(intake.records, identity_name, pin.merge('prUrl' => url), create: true)
      summary = { 'status' => 'handed_off', 'target' => target, 'base' => base,
                  'branch' => head, 'verifiedHead' => revision, 'prUrl' => url }
      stored = summary.merge('schemaVersion' => 1, 'task' => intake.task, 'run' => completed.fetch('run'),
                             'intakeSha256' => intake.sha256, 'planSha256' => completed.fetch('planSha256'))
      ensure_record(intake.records, receipt_name, stored, create: true)
      puts JSON.generate(summary)
      0
    end
  end

  def run(args)
    if args == ['--help'] || args == ['-h']
      puts USAGE
      return 0
    end

    options = arguments(args)
    intake = WorkRelayVerify.intake_snapshot(options.fetch('--intake'))
    handoff(options, intake)
  rescue InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue RecordError => e
    warn "Error: #{e.message}"
    73
  rescue SystemCallError, IOError, EncodingError, JSON::GeneratorError, ArgumentError
    warn 'Error: Cannot safely process the handoff inputs or private records.'
    74
  end
end

exit WorkRelayHandoff.run(ARGV) if $PROGRAM_NAME == __FILE__
