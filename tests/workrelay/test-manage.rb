# frozen_string_literal: true

require_relative 'test-pr-handoff'

class ManageTaskTest < PullRequestHandoffTest
  def prepare_verified_task
    @request = File.join(@inbox, 'report.md')
    @intake = File.join(@records, "#{TASK}.intake.json")
    @notes = File.join(@root, 'notes.json')
    @change = File.join(@root, 'change.json')
    @scope = { 'id' => 'scope', 'kind' => 'scope', 'required' => true,
               'method' => 'Inspect changed paths', 'outcome' => 'Only report changed' }
    json_write(@criteria, [@scope])
    json_write(@profile, 'schemaVersion' => 1, 'id' => 'management', 'version' => '1.0', 'sources' => ['file'],
                         'workspace' => { 'mode' => 'directory', 'path' => @repo }, 'recordsDir' => @records,
                         'roles' => { 'implementer' => 'native', 'verifier' => 'native' },
                         'verification' => [{ 'method' => 'Review report', 'outcome' => 'Report exists' }])
    @summary = { 'task' => TASK, 'decisions' => ['Keep partial work.'], 'failures' => [], 'remaining' => [],
                 'additionalRequirements' => [], 'lastCheck' => 'No runs yet', 'lastRun' => nil,
                 'nextAction' => 'Update the report.' }
    json_write(@notes, @summary)
  end

  def manage(*args)
    prepare('manage.rb', *args)
  end

  def deny(*args)
    out, err, result = cli('manage.rb', *args)
    assert(!result.success? && out.empty? && err.start_with?('Error:'), 'Management request was not blocked.')
  end

  def initial_flags
    ['prepare', '--profile', @profile, '--task', TASK, '--file', @request, '--target', TARGET, '--base', BASE,
     '--criteria', @criteria, '--record']
  end

  def context
    ['--intake', @intake, '--request', @request]
  end

  def check_preparation
    deny(*initial_flags[0...-1])
    assert(!File.exist?(@intake), 'Prepare without record created a receipt.')
    json_write(@criteria, [])
    deny(*initial_flags)
    assert(!File.exist?(@intake), 'Invalid criteria created a receipt.')
    json_write(@criteria, [@scope])
    result = manage(*initial_flags)
    assert(result.values_at('status', 'intake') == ['prepared', @intake], 'Preparation did not return its receipt.')
    assert(result.fetch('plan') == prepare('verify.rb', 'current', '--intake', @intake), 'Plan differs from verifier.')
    route = prepare('route.rb', '--intake', @intake)
    assert(route.values_at('method', 'owner', 'integrationAuthority') == %w[native current-agent none],
           'Preparation changed execution authority.')
    assert(manage(*initial_flags) == result, 'Retry changed or replaced prepared records.')
    json_write(@criteria, [@scope.merge('outcome' => 'Different scope')])
    deny(*initial_flags)
    assert(prepare('verify.rb', 'current', '--intake', @intake) == result['plan'], 'Existing plan was replaced.')
  end

  def check_existing_route
    prepare('intake.rb', '--profile', @profile, '--task', TASK, '--file', @request,
            '--target', TARGET, '--base', BASE, '--record')
    prepare('route.rb', '--intake', @intake)
    plan = File.join(@records, "#{TASK}.verification-plan.json")
    selection = File.join(@records, "#{TASK}.execution.json")
    File.rename(selection, File.join(@root, 'saved.json'))
    deny(*initial_flags)
    assert(!File.exist?(plan), 'Created a plan despite an orphaned route seal.')
    json_write(selection, { 'owner' => 'other' })
    deny(*initial_flags)
    assert(!File.exist?(plan), 'Created a plan despite a conflicting route.')
  end

  def check_change
    original = manage(*initial_flags).fetch('plan')
    assert(manage('save', *context, '--notes', @notes)['status'] == 'saved', 'Initial checkpoint was not saved.')
    assert(manage('recover', *context)['notes'] == @summary, 'Recovery did not return the original notes.')
    proposal = { 'previousPlanSha256' => original.fetch('planSha256'), 'summary' => 'Update report scope',
                 'reason' => 'Approved request change', 'criteria' => [@scope.merge('outcome' => 'Report corrected')] }
    json_write(@change, proposal)
    preview = prepare('verify.rb', 'propose', '--intake', @intake, '--change', @change)
    flags = context + ['--change', @change, '--approval-ref', 'approved-once', '--notes', @notes]
    approved = ['--approve-change', preview.fetch('proposalSha256')]
    deny('change', *flags, '--approve-change', '0' * 64)
    assert(manage('recover', *context)['plan'] == original, 'Wrong approval changed the plan.')
    json_write(@notes, @summary.merge('task' => 'wrong-task'))
    deny('change', *flags, *approved)
    assert(manage('recover', *context)['plan'] == original, 'Invalid notes left a revised plan.')
    File.write(@request, 'different request')
    deny('recover', *context)
    deny('change', *flags, *approved)
    File.write(@request, "Document to review.\n")
    json_write(@notes, @summary.merge('nextAction' => 'Apply approved change.'))
    revised = manage('change', *flags, *approved).fetch('plan')
    result = manage('recover', *context)
    assert(revised['planVersion'] == 2 && result['plan'] == revised, 'Recovery did not use the approved plan.')
    assert(result.dig('notes', 'nextAction') == 'Apply approved change.', 'Checkpoint notes were not refreshed.')
    deny('change', *flags, *approved)
    seal = File.join(@records, "#{TASK}.execution-seal.json")
    File.write(seal, '{}')
    deny('recover', *context)
    deny('save', *context, '--notes', @notes)
  end
end

{ check_preparation: 'uses original intake, verification and route rules',
  check_existing_route: 'does not freeze a plan on a conflicting or missing owner',
  check_change: 'requires approval and recovers private notes for the current plan and request' }.each do |test, label|
  Dir.mktmpdir('workrelay-manage-') do |tmp|
    ManageTaskTest.new(File.realpath(tmp)).public_send(test)
    puts "PASS: management #{label}"
  end
end
