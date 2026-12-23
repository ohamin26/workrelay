# frozen_string_literal: true

require 'securerandom'
require_relative '../checkpoint'
require_relative '../request'
require_relative '../feedback'
require_relative 'decision_notice'
require_relative 'supervised_process'

# One explicit invocation owns one task. Embedded hosts use the same transitions
# as the local CLI. Only the host observes process exits and runs trusted checks.
class WorkRelaySupervisor
  class InvalidWorkspace < StandardError; end

  Verify = WorkRelayVerify
  Invalid = Verify::InvalidInput
  RESTART_LIMIT = 2

  def initialize(receipt:, request:, provider:, access:)
    @receipt = File.expand_path(receipt)
    @intake = Verify.intake_snapshot(@receipt)
    @request = File.expand_path(request)
    @provider = provider
    @access = access
    raise Invalid, 'Unknown provider.' unless WorkRelayNotice::PROVIDERS.include?(provider)
    raise Invalid, 'Unknown access.' unless %w[allowed denied needs_input].include?(access)

    @restarts = @repairs = 0
    @checkpoint = WorkRelayBinding.path(@intake, 'checkpoint')
  end

  attr_reader :intake

  def run(interrupted: false, verify_first: false, on_start: nil, &host)
    exclusive do
      on_start&.call
      @host = host
      supervise(interrupted, verify_first)
    rescue WorkRelayProcess::Cancelled
      update('cancelled', 'cancelled')
    rescue WorkRelayProcess::TimedOut
      stop('timeout')
    rescue InvalidWorkspace
      stop('workspace_invalid')
    rescue Invalid, Verify::RecordError, SystemCallError, IOError, ArgumentError, KeyError,
           WorkRelayProcess::Failed, JSON::GeneratorError, EncodingError
      stop(@failure || 'binding_changed')
    end
  end

  private

  # Separate from the short intake lock: subprocesses must be able to take
  # that lock for local reads. Never hold a publication lock across a model turn.
  def exclusive
    path = File.join(@intake.records, "#{@intake.task}.supervisor.lock")
    flags = File::RDWR | File::CREAT | File::NONBLOCK | File::NOFOLLOW
    File.open(path, flags, 0o600) do |lock|
      stat = lock.stat
      unless Verify.private_file?(stat) && stat.nlink == 1 && lock.flock(File::LOCK_EX | File::LOCK_NB) &&
             File.identical?(lock, path)
        raise Verify::RecordError, 'Supervisor busy or unsafe lock.'
      end
      # A rejected launch must never replace the previous provider's status.
      prior = WorkRelayNotice.read(@intake)
      raise Invalid, 'Supervisor provider changed.' if prior && prior['provider'] != @provider

      yield
    end
  end

  def update(state, reason = nil)
    WorkRelayNotice.update(@intake, state: state, reason: reason, provider: @provider,
                          restarts: @restarts, repairs: @repairs, run: @run)
  end

  def stop(reason)
    update('needs_input', reason)
  end

  def binding!
    @failure = 'binding_changed'
    raise Invalid unless Verify.intake_snapshot(@receipt).sha256 == @intake.sha256

    execution, pin = WorkRelayBinding.validated(@intake)
    raise Invalid unless execution.values_at('owner', 'method') == %w[current-agent native]

    path = execution.fetch('workspace')
    raise Invalid if @intake.records == path || @intake.records.start_with?(path + '/')

    stat = File.stat(path)
    text = WorkRelayIntake.read_regular(@request, WorkRelayIntake::REQUEST_LIMIT, 'Original request')
    raise Invalid unless WorkRelayRequest.matches?(@intake, text)

    criteria, plan = Verify.load_plan(@intake)
    identity = [pin, plan, stat.dev, stat.ino]
    @identity ||= identity
    raise Invalid unless @identity == identity

    @original, @criteria, @plan = text, criteria, plan
  end

  def checkpoint!
    binding!
    @failure = 'checkpoint_invalid'
    saved = WorkRelayCheckpoint.read(@intake, @checkpoint)
    raise Invalid unless saved == WorkRelayCheckpoint.current(@intake, saved['notes'])

    @notes ||= saved['notes']
    raise Invalid unless saved['notes'] == @notes
  end

  def save_progress(run)
    @notes = @notes.merge('lastRun' => run, 'lastCheck' => 'See the latest private verification record.',
                          'nextAction' => 'Use the recorded decision and active verification plan.')
    Tempfile.create('.progress-', @intake.records) do |file|
      file.write(JSON.generate(@notes))
      file.close
      WorkRelayCheckpoint.save(@intake, @checkpoint, file.path)
    end
  end

  def supervise(interrupted, verify_first)
    return stop('permission_denied') if @access == 'denied'
    return stop('needs_input') if @access != 'allowed'

    Verify.with_task_lock(@intake) { checkpoint! }
    action = interrupted ? :recover : :work
    failures = []
    loop do
      unless verify_first
        outcome = work(action, failures)
        case outcome
        when :interrupted
          action = :recover
          next
        when :cancelled then return update('cancelled', 'cancelled')
        when :needs_input then return stop('needs_input')
        when :limit then return stop('restart_limit')
        when :completed then nil
        else return stop('agent_failed')
        end
      end
      verify_first = false
      decision, failures = verify
      case decision['action']
      when 'repair'
        @repairs += 1
        action = :repair
      when 'handoff_ready', 'local_verified' then return update('verified', 'verified')
      else return stop(decision['reason'])
      end
    end
  end

  def work(action, failures)
    return :limit if action == :recover && @restarts >= RESTART_LIMIT

    Verify.with_task_lock(@intake) { checkpoint! }
    if action == :repair
      @failure = 'validation_failed'
      raise Invalid unless @host.call(:revision, {}) == @verified_revision
    end
    @restarts += 1 if action == :recover
    update({ work: 'running', recover: 'restarting', repair: 'repairing' }.fetch(action))
    @failure = 'agent_failed'
    @host.call(action, { 'request' => @original, 'criteria' => @criteria, 'notes' => @notes, 'failures' => failures })
  end

  def verify
    Verify.with_task_lock(@intake) { checkpoint! }
    update('verifying')
    @failure = 'validation_failed'
    run = "supervised-#{SecureRandom.hex(10)}"
    result = @host.call(:verify, { 'run' => run, 'criteria' => @criteria, 'planSha256' => @plan })
    WorkRelayIntake.object(result, %w[revision checks], 'Validation')
    revision = result.fetch('revision')
    raise Invalid unless revision.is_a?(String) && Verify::REVISION.match?(revision)
    checks = result.fetch('checks')
    observed = Verify.checked_outcomes(@criteria, checks, intake: @intake, plan_sha: @plan, revision: revision)
    blocked = observed.any? { |check| check['required'] && check['status'] != 'pass' }
    # Existing verification records have second precision. A tie must never
    # make two records eligible for handoff.
    if @notes['lastRun']
      previous = Verify.read_run(@intake, @notes['lastRun'])
      delay = Verify.recorded_time(previous['observedAt']) + 1 - Time.now
      raise Invalid if delay > 1
      sleep(delay) if delay.positive?
    end
    raise Invalid unless @host.call(:revision, {}) == revision

    Verify.with_task_lock(@intake) do
      checkpoint!
      @failure = 'validation_failed'
      record(run, revision, checks, blocked)
      @verified_revision = revision
      @run = run
      save_progress(run)
      # A successful local artifact may still need a commit or destination.
      # Only the separate handoff helper can establish publication eligibility.
      if !blocked && (revision.size != 40 || !WorkRelayDestination.resolve(@intake))
        return [{ 'action' => 'local_verified' }, []]
      end
      decision = WorkRelayFeedback.decide(@intake, '--run' => run, '--revision' => revision, '--access' => @access)
      failures = if decision['action'] == 'repair'
                   path = WorkRelayBinding.path(@intake, "repair@#{decision.fetch('attempt')}")
                   WorkRelayFeedback.read(path).fetch('failures')
                 else
                   []
                 end
      [decision, failures]
    end
  end

  def record(run, revision, checks, blocked)
    results = { 'revision' => revision, 'planSha256' => @plan, 'checks' => checks,
                'state' => blocked ? 'blocked' : 'completed',
                'nextAction' => blocked ? 'Resolve required failures and rerun all checks.' : '' }
    version = File.read(File.expand_path('../../VERSION', __dir__)).strip
    Tempfile.create('.observations-', @intake.records) do |file|
      file.write(JSON.generate(results))
      file.close
      Verify.record_run({ '--run' => run, '--results' => file.path }, @intake, version)
    end
  end
end
