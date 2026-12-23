# frozen_string_literal: true

require_relative '../verify'

# The caller serializes updates with the supervisor lock. Readers can observe
# the last complete state without taking that lock.
module WorkRelayNotice
  Verify = WorkRelayVerify
  STATES = %w[running verifying restarting repairing verified cancelled needs_input].freeze
  PROVIDERS = %w[codex claude].freeze
  NEXT_ACTION = {
    'permission_denied' => 'Review the agent permissions before starting another run.',
    'needs_input' => 'Review the task privately and provide the missing decision.',
    'agent_failed' => 'Inspect the local agent run and decide whether to resume.',
    'repeated_failure' => 'Review the repeated verification failures before editing again.',
    'budget_exhausted' => 'Review the repair attempts and decide how to proceed.',
    'checkpoint_invalid' => 'Review the saved checkpoint and confirm the task can resume.',
    'validation_failed' => 'Review the local verification configuration and result.',
    'restart_limit' => 'Inspect the interruptions before starting another run.',
    'timeout' => 'Inspect the timed-out operation before starting another run.',
    'binding_changed' => 'Confirm the workspace, request and current verification plan.',
    'workspace_invalid' => 'Use a Git checkout root with an existing commit for local supervision.',
    'incomplete' => 'Review the outstanding verification checks.',
    'destination_required' => 'Confirm the repository and base branch for this task.',
    'handoff_blocked' => 'Review the handoff requirements and latest verified revision.',
    'review_required' => 'Inspect the private task state and decide how to proceed.'
  }.freeze
  REASONS = (NEXT_ACTION.keys + %w[cancelled interrupted verified]).freeze
  module_function

  def path(intake)
    File.join(intake.records, "#{intake.task}.supervisor-status.json")
  end

  # Keep the status stable across either a supervisor run or a separate
  # handoff. The short task lock remains available to the underlying helpers.
  def with_supervisor_lock(intake)
    Verify.owned_directory!(intake.records)
    path = File.join(intake.records, "#{intake.task}.supervisor.lock")
    flags = File::RDWR | File::CREAT | File::NONBLOCK | File::NOFOLLOW
    File.open(path, flags, 0o600) do |lock|
      stat = lock.stat
      unless Verify.private_file?(stat) && stat.nlink == 1 &&
             lock.flock(File::LOCK_EX | File::LOCK_NB) && File.identical?(lock, path)
        raise Verify::RecordError, 'Supervisor busy or unsafe lock.'
      end
      yield
    end
  end

  def record(intake, state:, reason:, provider:, restarts:, repairs:, run:)
    unless STATES.include?(state) && PROVIDERS.include?(provider) &&
           [restarts, repairs].all? { |count| count.is_a?(Integer) && count >= 0 }
      raise Verify::InvalidInput, 'Invalid supervisor status.'
    end
    WorkRelayIntake.slug(run, 'Run id') unless run.nil?
    if state == 'needs_input'
      reason = 'review_required' unless NEXT_ACTION.key?(reason)
      notice = { 'event' => 'workrelay_decision_required', 'task' => intake.task,
                 'provider' => provider, 'reason' => reason, 'nextAction' => NEXT_ACTION.fetch(reason) }
    elsif reason && !REASONS.include?(reason)
      reason = 'review_required'
    end
    { 'schemaVersion' => 1, 'task' => intake.task, 'intakeSha256' => intake.sha256,
      'state' => state, 'provider' => provider, 'reason' => reason, 'run' => run,
      'restarts' => restarts, 'repairs' => repairs, 'notice' => notice }
  end

  def read(intake)
    Verify.owned_directory!(intake.records)
    raw = File.open(path(intake), File::RDONLY | File::NONBLOCK | File::NOFOLLOW) do |file|
      stat = file.stat
      # A concurrent atomic update can unlink the already-open old file.
      unless Verify.private_file?(stat) && stat.nlink <= 1
        raise Verify::InvalidInput, 'Invalid private supervisor status file.'
      end
      WorkRelayIntake.bounded_utf8(file, Verify::INPUT_LIMIT, 'Supervisor status')
    end
    saved = Verify.json(raw, 'Supervisor status')
    fields = %w[state reason provider restarts repairs run]
    if saved.is_a?(Hash)
      values = saved.slice(*fields).transform_keys(&:to_sym)
      return saved if values.size == fields.size && saved.eql?(record(intake, **values))
    end
    raise Verify::InvalidInput, 'Supervisor status does not match this task.'
  rescue Errno::ENOENT
    return nil if File.directory?(intake.records)

    raise Verify::InvalidInput, 'Supervisor records directory is unavailable.'
  rescue SystemCallError, IOError
    raise Verify::InvalidInput, 'Cannot read private supervisor status.'
  end

  def update(intake, state:, reason:, provider:, restarts:, repairs:, run: nil)
    prior = read(intake)
    status = record(intake, state: state, reason: reason, provider: provider, restarts: restarts,
                    repairs: repairs, run: run)
    unless status.eql?(prior)
      Tempfile.create('.supervisor-status-', intake.records) do |file|
        file.chmod(0o600)
        file.binmode
        file.write(JSON.generate(status) + "\n")
        file.close
        File.rename(file.path, path(intake))
      end
    end
    notice = status['notice']
    # Save before emitting. If the process exits before stderr receives the
    # event, the pending decision can still be read from the status record.
    $stderr.puts(JSON.generate(notice)) if notice && notice != prior&.fetch('notice')
    status
  end
end
