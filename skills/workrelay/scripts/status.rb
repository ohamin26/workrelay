#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'route'
require_relative 'handoff'

module WorkRelayStatus
  InvalidInput = WorkRelayVerify::InvalidInput
  OPTIONS = %w[--intake --run].freeze
  USAGE = <<~TEXT
    Usage: ruby status.rb --intake RECEIPT.json [--run RUN]

    Inspect local WorkRelay records without changing them or running any tools.
    A run is never selected implicitly. Action eligibility is advisory and local:
    status does not grant approval, validate future inputs, or check GitHub.
    not_verified means the selected run does not qualify as completed evidence;
    it is not an exact progress or implementation state.
  TEXT

  module_function

  def arguments(args)
    options = {}
    args.each_slice(2) do |key, value|
      unless OPTIONS.include?(key) && !options.key?(key) && value && !value.empty? && !value.start_with?('--')
        raise InvalidInput, 'Invalid or repeated status option. Use --help for usage.'
      end

      options[key] = value
    end
    raise InvalidInput, 'A private intake receipt is required.' unless options.key?('--intake')

    WorkRelayIntake.slug(options['--run'], 'Run id') if options.key?('--run')
    options
  end

  def present?(path)
    File.lstat(path)
    true
  rescue Errno::ENOENT
    false
  end

  def action(allowed, reason)
    { 'status' => allowed ? 'allowed' : 'blocked', 'reason' => reason }
  end

  def inspect_route(intake)
    execution = present?(WorkRelayBinding.path(intake, 'execution'))
    sealed = present?(WorkRelayBinding.path(intake, 'execution-seal'))
    if sealed
      WorkRelayBinding.validated_sha(intake)
      ['valid', action(true, 'Reuse only the existing sealed selection; routing does not start implementation.')]
    elsif execution
      raw = WorkRelayVerify.read_private(WorkRelayBinding.path(intake, 'execution'), 'Execution binding')
      WorkRelayBinding.validated_selection(intake, raw)
      ['unsealed', action(true, 'Explicitly retry the original selection to revalidate and seal the existing route.')]
    else
      WorkRelayRoute.workspace_path(intake)
      reason = if intake.implementation_method == 'pstack'
                 'Select the trusted installed plugin and supported skill explicitly for pstack routing.'
               else
                 'Select a route in the recorded workspace; no execution binding exists yet.'
               end
      ['missing', action(true, reason)]
    end
  rescue InvalidInput => e
    [execution || sealed ? 'invalid' : 'missing', action(false, e.message)]
  end

  def inspect_plan(intake)
    unless present?(File.join(intake.records, WorkRelayVerify.plan_filename(intake.task)))
      unless WorkRelayVerify.revision_pins(intake).empty?
        return ['invalid', action(false, 'The original plan is missing. Inspect the private revision history.')]
      end
      return ['missing', action(true, 'Provide verification criteria to freeze a new plan.')]
    end

    WorkRelayVerify.load_plan(intake)
    ['valid', action(false, 'A valid plan already exists; frozen plans are never overwritten.')]
  rescue InvalidInput => e
    ['invalid', action(false, e.message)]
  end

  def inspect_run(intake, run)
    return ['not_selected', action(false, 'Select an explicit run with --run.')] unless run

    unless present?(File.join(intake.records, "#{intake.task}.#{run}.verification.json"))
      return ['missing', action(false, 'No verification record exists for the selected run.')]
    end

    execution = nil
    completed = WorkRelayVerify.completed_run(intake, run) { |selected| execution = selected }
    ['verified', handoff(intake, completed, execution)]
  rescue InvalidInput => e
    ['not_verified', action(false, e.message)]
  end

  def record_completion(route_state, plan_state, run_state)
    return action(false, 'A valid frozen plan is required.') unless plan_state == 'valid'
    return action(false, 'A valid sealed execution binding is required.') unless route_state == 'valid'
    return action(false, 'Select an explicit unused run ID with --run.') if run_state == 'not_selected'
    return action(false, 'The selected run already exists; observations are never overwritten.') unless run_state == 'missing'

    action(true, 'The run ID is unused; recording completion still requires valid results and passing required checks.')
  end

  def handoff(intake, completed, execution)
    WorkRelayHandoff.local_prerequisites!(intake, completed, execution)
    action(true, 'Local prerequisites pass; status does not check submitted checkout or branch, GitHub or publication authority.')
  rescue InvalidInput => e
    action(false, e.message)
  end

  def status(intake, run)
    route_state, route_action = inspect_route(intake)
    plan_state, plan_action = inspect_plan(intake)
    run_state, handoff_action = inspect_run(intake, run)
    { 'task' => intake.task, 'run' => run,
      'state' => { 'route' => route_state, 'plan' => plan_state, 'run' => run_state,
                   'destination' => WorkRelayDestination.resolve(intake) ? 'selected' : 'unselected' },
      'actions' => { 'route' => route_action, 'plan' => plan_action,
                     'recordCompletion' => record_completion(route_state, plan_state, run_state),
                     'handoff' => handoff_action } }
  end

  def run(args)
    if args == ['--help'] || args == ['-h']
      puts USAGE
      return 0
    end

    options = arguments(args)
    intake = WorkRelayVerify.intake_snapshot(options.fetch('--intake'))
    puts JSON.generate(status(intake, options['--run']))
    0
  rescue InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue SystemCallError, IOError, EncodingError, JSON::GeneratorError, ArgumentError
    warn 'Error: Cannot safely inspect the private workflow records.'
    74
  end
end

exit WorkRelayStatus.run(ARGV) if $PROGRAM_NAME == __FILE__
