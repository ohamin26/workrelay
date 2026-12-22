#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'status'

# Assign a private repair to the already selected owner. No execution, agent
# launch, publication or implicit run selection takes place here.
module WorkRelayFeedback
  Verify = WorkRelayVerify
  InvalidInput = Verify::InvalidInput
  LIMIT = 2
  FLAGS = %w[--intake --run --revision --access].freeze
  USAGE = <<~TEXT
    Usage: ruby feedback.rb --intake RECEIPT.json --run RUN --revision CANDIDATE_SHA
                            --access allowed|denied|needs_input

    Decide the next local step for the latest run. Supply the actual revision
    and the caller's independent assessment of repair permission and scope.
    Only "repair" allocates a private TASK.repair@N.json (two per task).
    "handoff_ready" is local eligibility, never publication authority.
  TEXT
  STOPS = {
    'permission_denied' => 'Obtain the missing permission before a fresh verification.',
    'needs_input' => 'Ask the user for the missing decision, then verify in a new run.',
    'incomplete' => 'Finish or resume the missing checks and record a fresh full run.',
    'repeated_failure' => 'Stop automatic edits. Review the repeated failures with the user before a manual correction.',
    'budget_exhausted' => 'No automatic repairs remain. Report both attempts and request manual intervention.',
    'handoff_blocked' => 'Inspect the local handoff prerequisites with status.rb; do not publish.'
  }.freeze

  module_function

  def arguments(args)
    options = {}
    args.each_slice(2) do |key, value|
      unless FLAGS.include?(key) && !options.key?(key) && value && !value.empty? && !value.start_with?('--')
        raise InvalidInput, 'Invalid or repeated feedback option. Use --help for usage.'
      end
      options[key] = value
    end
    unless options.size == FLAGS.size && Verify::REVISION.match?(options['--revision']) &&
           %w[allowed denied needs_input].include?(options['--access'])
      raise InvalidInput, 'Supply the intake, run, candidate revision and repair access. Use --help for usage.'
    end
    options
  end

  def decision(action, reason, next_action)
    { 'action' => action, 'reason' => reason, 'nextAction' => next_action }
  end

  def identity(result)
    result.slice('schemaVersion', 'task', 'intakeSha256', 'run', 'planSha256', 'revision', 'executionSha256')
  end

  def save(intake, name, data)
    content = JSON.pretty_generate(data) + "\n"
    raise InvalidInput, 'Feedback record is too large.' if content.bytesize > Verify::RECORDED_RUN_LIMIT

    Verify.save_private(intake.records, name, content)
  end

  def read(path)
    Verify.json(Verify.read_private(path, 'Feedback record', limit: Verify::RECORDED_RUN_LIMIT), 'Feedback record')
  end

  def stop(intake, result, reason)
    response = decision('stop', reason, STOPS.fetch(reason))
    save(intake, Verify.feedback_stop_filename(intake, result.fetch('run')), identity(result).merge(response))
    response
  end

  def previous_stop(intake, result)
    path = File.join(intake.records, Verify.feedback_stop_filename(intake, result.fetch('run')))
    return unless WorkRelayStatus.present?(path)

    saved = read(path)
    reason = saved['reason'] if saved.is_a?(Hash)
    response = decision('stop', reason, STOPS[reason])
    raise InvalidInput, 'Invalid stop record.' unless STOPS.key?(reason) && saved.eql?(identity(result).merge(response))

    response
  end

  def packet(result, execution, attempt)
    failures = result['checks'].select { |row| row['required'] && row['status'] == 'fail' }
    identity(result).merge(execution.slice('owner', 'method')).merge(
      'attempt' => attempt, 'nextAction' => result['nextAction'],
      'failures' => failures.map { |row| row.reject { |key, _| key == 'runnerCommand' } }
    )
  end

  # Slots are task-wide, not per run, plan or commit. Reconstruct each from
  # its original verification, not from today's possibly amended criteria.
  def history(intake, execution, pin)
    prefix = "#{intake.task}.repair@"
    names = Dir.children(intake.records).select { |name| name.start_with?(prefix) }.sort
    names.each_with_index.map do |name, index|
      attempt = index + 1
      unless attempt <= LIMIT && name == "#{prefix}#{attempt}.json"
        raise InvalidInput, 'Invalid repair history. Inspect the private records.'
      end
      saved = read(File.join(intake.records, name))
      raise InvalidInput, 'Invalid repair record.' unless saved.is_a?(Hash)

      original = Verify.read_run(intake, saved['run'])
      expected = packet(original, execution, attempt)
      unless original['state'] == 'blocked' && original['executionSha256'] == pin &&
             !expected['failures'].empty? && saved.eql?(expected)
        raise InvalidInput, 'Repair record does not match its original verification.'
      end
      expected
    end
  end

  def assign(intake, result, execution, pin)
    prior = history(intake, execution, pin)
    attempt = prior.size + 1
    request = packet(result, execution, attempt)
    return stop(intake, result, 'incomplete') if request['failures'].empty?
    if prior.any? { |item| item['run'] == result['run'] }
      return decision('stop', 'already_assigned', 'Inspect the existing repair with its owner; do not dispatch it again.')
    end
    return stop(intake, result, 'budget_exhausted') if attempt > LIMIT

    # Checks are in frozen criterion order. A new commit or different wording
    # of the evidence does not turn an identical set into a new failure.
    ids = request['failures'].map { |row| row['id'] }
    if prior.any? { |item| item['planSha256'] == result['planSha256'] && item['failures'].map { |row| row['id'] } == ids }
      return stop(intake, result, 'repeated_failure')
    end
    save(intake, "#{intake.task}.repair@#{attempt}.json", request)
    decision('repair', 'required_failure', 'Give the private packet to the sealed owner, then recheck the full plan in a new run.')
      .merge('attempt' => attempt, 'remaining' => LIMIT - attempt)
  end

  def decide(intake, options)
    result = Verify.read_run(intake, options.fetch('--run'))
    Verify.ensure_latest!(intake, result)
    saved = previous_stop(intake, result)
    return saved if saved
    return stop(intake, result, 'needs_input') if result['state'] == 'needs_input' || options['--access'] == 'needs_input'
    return stop(intake, result, 'permission_denied') if options['--access'] == 'denied'

    criteria, plan = Verify.load_plan(intake)
    execution, pin = WorkRelayBinding.validated(intake)
    recheck = 'Observe every active criterion at the candidate revision and record a new run.'
    return decision('reverify', 'plan_changed', recheck) unless result['planSha256'] == plan
    return decision('reverify', 'revision_changed', recheck) unless result['revision'] == options['--revision']

    Verify.validate_run_checks!(intake, result, criteria)
    return stop(intake, result, 'incomplete') unless %w[blocked completed].include?(result['state'])
    return decision('reverify', 'binding_changed', recheck) unless result['executionSha256'] == pin
    return assign(intake, result, execution, pin) if result['state'] == 'blocked'

    # A pending destination is not a failed verification. A later explicit
    # confirmation can resolve it without removing a human or permission stop.
    unless WorkRelayDestination.resolve(intake)
      return decision('stop', 'destination_required', 'Confirm the repository and base explicitly with destination.rb.')
    end
    if WorkRelayStatus.handoff(intake, result, execution)['status'] == 'allowed'
      decision('handoff_ready', 'verified', 'Check publication authority separately before handoff.')
    else
      stop(intake, result, 'handoff_blocked')
    end
  end

  def run(args)
    if args == ['--help'] || args == ['-h']
      puts USAGE
      return 0
    end

    options = arguments(args)
    intake = Verify.intake_snapshot(options.fetch('--intake'))
    response = Verify.with_task_lock(intake) { decide(intake, options) }
    puts JSON.generate(response)
    0
  rescue InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue Verify::RecordError => e
    warn "Error: #{e.message}"
    73
  rescue SystemCallError, IOError, EncodingError, JSON::GeneratorError, ArgumentError
    warn 'Error: Cannot safely process the private feedback records.'
    74
  end
end

exit WorkRelayFeedback.run(ARGV) if $PROGRAM_NAME == __FILE__
