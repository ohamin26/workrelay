# frozen_string_literal: true

require 'stringio'
require_relative 'test-pr-handoff'
require_relative '../../skills/workrelay/scripts/lib/supervisor'

class SupervisorTest < PullRequestHandoffTest
  def prepare_verified_task
    @original = File.join(@inbox, 'report.md')
    intake(TASK)
    prepare('route.rb', '--intake', @intake)
    @checks = [
      { 'id' => 'data', 'kind' => 'behavior', 'required' => true, 'method' => 'Read output', 'outcome' => 'Data matches' },
      { 'id' => 'scope', 'kind' => 'scope', 'required' => true, 'method' => 'Inspect paths', 'outcome' => 'Scope holds' }
    ]
    json_write(@criteria, @checks)
    @plan = prepare('verify.rb', 'plan', '--intake', @intake, '--criteria', @criteria).fetch('planSha256')
    notes = File.join(@root, 'notes.json')
    json_write(notes, 'task' => TASK, 'decisions' => [PRIVATE], 'failures' => [], 'remaining' => [],
                      'additionalRequirements' => [], 'lastCheck' => 'None', 'lastRun' => nil, 'nextAction' => 'Start')
    prepare('checkpoint.rb', 'save', '--intake', @intake, '--notes', notes)
  end

  def supervisor(provider: 'codex', access: 'allowed')
    WorkRelaySupervisor.new(receipt: @intake, request: @original, provider: provider, access: access)
  end

  def observations(criteria, failed = nil)
    { 'revision' => @sha, 'checks' => criteria.map do |criterion|
      id = criterion.fetch('id')
      { 'id' => id, 'status' => id == failed ? 'fail' : 'pass', 'evidence' => PRIVATE }
    end }
  end

  def capture
    old = $stderr
    $stderr = buffer = StringIO.new
    [yield, buffer.string]
  ensure
    $stderr = old
  end

  def recovery(provider)
    actions = []
    instance = supervisor(provider: provider)
    outcome, notifications = capture do
      instance.run do |action, data|
        actions << action
        case action
        when :work then :interrupted
        when :recover
          assert(data['request'] == File.read(@original), 'recovery changed the original request')
          assert(data.dig('notes', 'decisions') == [PRIVATE], 'recovery lost the private checkpoint')
          :completed
        when :verify
          assert(data['planSha256'] == @plan, 'changed plan used for verification')
          observations(data.fetch('criteria'), actions.count(:verify) == 1 ? 'data' : nil)
        when :repair
          assert(data['failures'].map { |fail| fail['id'] } == ['data'], 'repair lacked the observed failure')
          assert(data.dig('notes', 'lastRun'), 'repair has no verification checkpoint')
          :completed
        when :revision then @sha
        end
      end
    end
    assert(actions == %i[work recover verify revision revision repair verify revision], 'unexpected action order')
    assert(outcome.values_at('state', 'provider', 'restarts', 'repairs') == ['verified', provider, 1, 1],
           "unexpected final status for #{provider}")
    assert(notifications.empty?, 'automatic recovery and repair emitted an alert')
    verification = WorkRelayVerify.read_run(instance.intake, outcome.fetch('run'))
    assert(verification.values_at('state', 'revision') == ['completed', @sha], 'verification was not durable')
    packet = json_read(File.join(@records, "#{TASK}.repair@1.json"))
    assert(packet['failures'].map { |fail| fail['id'] } == ['data'], 'wrong persisted repair packet')
    checkpoint = prepare('checkpoint.rb', 'resume', '--intake', @intake)
    assert(checkpoint['status'] == 'recovered', 'checkpoint no longer matches the verified run')
  end

  def repeated_or_exhausted(failures, reason)
    attempts = 0
    instance = supervisor
    result, notice = capture do
      instance.run(verify_first: true) do |action, data|
        case action
        when :verify then observations(data.fetch('criteria'), failures.shift)
        when :revision then @sha
        when :repair
          attempts += 1
          :completed
        else raise "Unexpected action #{action}"
        end
      end
    end
    assert(result.values_at('state', 'reason', 'repairs') == ['needs_input', reason, attempts],
           "wrong stop reason #{result}")
    assert(JSON.parse(notice)['reason'] == reason && !notice.include?(PRIVATE), 'wrong or unsafe notification')
    assert(attempts == (reason == 'repeated_failure' ? 1 : 2), 'too many repairs')
  end

  def interrupted_limit
    actions = []
    result, notice = capture do
      supervisor.run do |action, _data|
        actions << action
        :interrupted
      end
    end
    assert(actions == %i[work recover recover], 'restart limit not enforced')
    assert(result.values_at('state', 'reason', 'restarts') == ['needs_input', 'restart_limit', 2], 'wrong restart stop')
    assert(JSON.parse(notice)['reason'] == 'restart_limit', 'restart stop was not reported')
  end

  def change_plan
    updated = @checks.map(&:dup)
    updated.first['method'] = 'Review the generated output'
    change = File.join(@root, 'change.json')
    json_write(change, 'previousPlanSha256' => @plan, 'summary' => 'Expand review', 'reason' => 'Updated requirement',
                       'criteria' => updated)
    flags = ['--intake', @intake, '--change', change]
    proposal = prepare('verify.rb', 'propose', *flags)
    prepare('verify.rb', 'revise', *flags, '--approve-change', proposal.fetch('proposalSha256'),
            '--approval-ref', 'test-approval')
  end

  def stale(kind)
    instance = supervisor
    if kind == :request
      File.write(@original, "Stale request text\n")
    else
      change_plan
    end
    result, notice = capture { instance.run(interrupted: true) { raise 'stale task was dispatched' } }
    reason = kind == :request ? 'binding_changed' : 'checkpoint_invalid'
    assert(result.values_at('state', 'reason') == ['needs_input', reason], 'invalid task state did not stop safely')
    assert(JSON.parse(notice)['reason'] == reason, 'missing stale state notice')
  end

  def exclusive
    result, notice = capture do
      supervisor.run do |action, _|
        assert(action == :work, 'unexpected host action')
        begin
          supervisor.run { raise 'duplicate supervisor was dispatched' }
          raise 'duplicate supervisor acquired the lock'
        rescue WorkRelayVerify::RecordError
          active = WorkRelayNotice.read(supervisor.intake)
          assert(active['state'] == 'running', 'duplicate process changed active supervisor state')
        end
        :cancelled
      end
    end
    assert(result['state'] == 'cancelled' && notice.empty?, 'cancel should be quiet')
  end

  def changed_candidate
    instance = supervisor
    result, notice = capture do
      instance.run(verify_first: true) do |action, data|
        case action
        when :verify then observations(data.fetch('criteria'))
        when :revision then 'b' * 40
        else raise "Unexpected action #{action}"
        end
      end
    end
    assert(result.values_at('state', 'reason', 'run') == ['needs_input', 'validation_failed', nil],
           'changed candidate was accepted')
    assert(JSON.parse(notice)['reason'] == 'validation_failed', 'candidate drift was not reported')
    assert(WorkRelayVerify.task_run_ids(instance.intake).empty?, 'candidate drift wrote a verification record')
  end

  def pinned_provider
    capture { supervisor(access: 'denied').run { raise 'unauthorized' } }
    original = WorkRelayNotice.read(supervisor.intake)
    2.times do
      begin
        supervisor(provider: 'claude').run { raise 'wrong provider dispatched' }
        raise 'wrong provider accepted'
      rescue WorkRelayVerify::InvalidInput
        assert(WorkRelayNotice.read(supervisor.intake) == original, 'rejected launch changed the pin')
      end
    end
  end

  def access_and_cancel
    %w[denied needs_input].each do |access|
      result, notice = capture { supervisor(access: access).run { raise 'unauthorized action was dispatched' } }
      expected = access == 'denied' ? 'permission_denied' : access
      assert(result.values_at('state', 'reason') == ['needs_input', expected], 'access failure was not retained')
      assert(JSON.parse(notice)['reason'] == expected, 'access failure was not delivered')
    end
    result, notice = capture { supervisor.run { :needs_input } }
    assert(result['state'] == 'needs_input' && JSON.parse(notice)['reason'] == 'needs_input',
           'a new run should report a new decision')
    result, notice = capture { supervisor.run { raise WorkRelayProcess::Cancelled } }
    assert(result['state'] == 'cancelled' && result['notice'].nil? && notice.empty?, 'cancel should clear the notice')
  end

  def live_repair(provider, interrupted)
    instance = supervisor(provider: provider)
    actions = []
    result, error = capture do
      instance.run(live_verification: true, interrupted: interrupted) do |action, data, &verify|
        actions << action
        case action
        when :work, :recover
          reply = verify.call
          assert(reply['action'] == 'repair', 'The active turn received no authorized repair.')
          assert(reply.fetch('criteria') == data.fetch('criteria'), 'Live feedback replaced the frozen criteria.')
          assert(reply.fetch('failures').map { |row| row.values_at('id', 'evidence') } == [['data', PRIVATE]],
                 'Live feedback lost the observed failure.')
          recorded = WorkRelayVerify.task_run_ids(instance.intake).map { |id| WorkRelayVerify.read_run(instance.intake, id) }
          assert(recorded.map { |row| row['state'] } == ['blocked'], 'A repair was sent without recording the failed check.')
          :completed
        when :verify
          assert(data['planSha256'] == @plan && data['criteria'].size == 3, 'A live check skipped approved criteria.')
          observations(data.fetch('criteria'), actions.count(:verify) == 1 ? 'data' : nil)
        when :revision then @sha
        else raise "Unexpected host action #{action}"
        end
      end
    end
    assert(actions == [interrupted ? :recover : :work, :verify, :revision, :revision, :verify, :revision],
           'Live repair required another model turn or skipped final verification.')
    assert(result.values_at('state', 'provider', 'restarts', 'repairs') == ['verified', provider, interrupted ? 1 : 0, 1],
           'The same-turn repair did not complete through the normal supervisor.')
    assert(error.empty?, 'Successful live recovery emitted a stop notice.')
    final = WorkRelayVerify.read_run(instance.intake, result.fetch('run'))
    assert(final.values_at('state', 'revision') == ['completed', @sha], 'Final evidence did not bind the rechecked candidate.')
  end

  def live_pass(mode)
    instance = supervisor
    checks = 0
    outcome, notice = capture do
      instance.run(live_verification: true) do |action, data, &verify|
        case action
        when :work
          unless mode == :skip
            assert(verify.call == { 'action' => 'provisional' }, 'The active turn received a final pass.')
            assert(WorkRelayVerify.task_run_ids(instance.intake).empty?, 'Provisional success wrote final evidence.')
            verify.call if mode == :duplicate
          end
          mode == :cancel ? :cancelled : :completed
        when :verify
          checks += 1
          observed = observations(data.fetch('criteria'))
          observed['revision'] = 'b' * 40 if mode == :after && checks == 2
          observed
        when :revision
          mode == :during ? 'b' * 40 : @sha
        else raise "Unexpected host action #{action}"
        end
      end
    end
    runs = WorkRelayVerify.task_run_ids(instance.intake)
    case mode
    when :skip, :normal
      assert(outcome['state'] == 'verified' && runs.length == 1 && notice.empty?, 'The final verification was lost.')
      assert(checks == (mode == :skip ? 1 : 2), 'The supervisor skipped or duplicated a check.')
    when :cancel
      assert(outcome['state'] == 'cancelled' && runs.empty? && checks == 1 && notice.empty?,
             'Cancellation left usable pass evidence.')
    else
      assert(outcome['state'] == 'needs_input' && runs.empty?, 'A bad live result wrote usable pass evidence.')
      assert(checks == (mode == :after ? 2 : 1), 'A bad live result reached another check.')
    end
  end

  def live_stops(mode)
    instance = supervisor(access: mode == :denied ? 'denied' : 'allowed')
    actions = []
    result, notice = capture do
      instance.run(live_verification: true) do |action, data, &verify|
        actions << action
        case action
        when :work
          assert(verify.call['action'] == 'repair', 'Missing repair response.')
          :completed
        when :verify
          packet = observations(data.fetch('criteria'), 'data')
          packet.fetch('checks').pop if mode == :invalid
          packet
        when :revision then @sha
        else raise "Unexpected host action #{action}"
        end
      end
    end
    reason, expected, attempted =
      case mode
      when :denied then ['permission_denied', [], 0]
      when :invalid then ['validation_failed', %i[work verify], 0]
      else ['repeated_failure', %i[work verify revision revision verify revision], 1]
      end
    assert(result.values_at('state', 'reason', 'repairs') == ['needs_input', reason, attempted],
           "Live verification missed the #{reason} stop.")
    assert(actions == expected && JSON.parse(notice)['reason'] == reason && !notice.include?(PRIVATE),
           'Stopped live verification escaped its action or notice boundary.')
  end

  def live_restart
    instance = supervisor
    actions = []
    checks = 0
    result, notice = capture do
      instance.run(live_verification: true) do |action, data, &verify|
        actions << action
        case action
        when :work
          assert(verify.call['action'] == 'provisional', 'Missing provisional result before interruption.')
          :interrupted
        when :recover
          assert(WorkRelayVerify.task_run_ids(instance.intake).empty?, 'Interruption left pass evidence.')
          :completed
        when :verify
          checks += 1
          packet = observations(data.fetch('criteria'), checks == 2 ? 'data' : nil)
          packet['revision'] = 'b' * 40 if checks > 1
          packet
        when :revision then checks == 1 ? @sha : 'b' * 40
        when :repair
          assert(verify.nil?, 'Fallback repair supplied another live verification callback.')
          assert(data.fetch('failures').map { |row| row.fetch('id') } == ['data'], 'Fallback lost the final failure.')
          :completed
        end
      end
    end
    assert(actions == %i[work verify revision recover verify revision revision repair verify revision],
           'Interrupted work lost recovery or fallback repair.')
    assert(result.values_at('state', 'restarts', 'repairs') == ['verified', 1, 1] && notice.empty?,
           'Restart and fallback repair failed to verify.')
  end
end

{
  'Codex recovery and repair' => [:recovery, 'codex'],
  'Claude recovery and repair' => [:recovery, 'claude'],
  'repeated verification failure' => [:repeated_or_exhausted, %w[data data], 'repeated_failure'],
  'repair budget exhausted' => [:repeated_or_exhausted, %w[data scope profile-1], 'budget_exhausted'],
  'restart budget exhausted' => [:interrupted_limit],
  'stale request' => [:stale, :request],
  'stale checkpoint after plan change' => [:stale, :plan],
  'candidate changed after validation' => [:changed_candidate],
  'exclusive supervisor' => [:exclusive],
  'rejected provider stays rejected' => [:pinned_provider],
  'access decisions and cancellation' => [:access_and_cancel],
  'Codex repairs within the first active turn and then revalidates' => [:live_repair, 'codex', false],
  'Claude repairs within recovery and then revalidates' => [:live_repair, 'claude', true],
  'a provisional pass only becomes durable after the final check' => [:live_pass, :normal],
  'work without a live verification request still gets a final check' => [:live_pass, :skip],
  'revision drift during a live check stops before evidence is written' => [:live_pass, :during],
  'revision drift after a provisional pass blocks completion' => [:live_pass, :after],
  'a second request during one turn cannot start another check' => [:live_pass, :duplicate],
  'cancellation after provisional verification leaves no pass evidence' => [:live_pass, :cancel],
  'denied access stops before opening a live turn' => [:live_stops, :denied],
  'invalid live evidence stops before any repair' => [:live_stops, :invalid],
  'same-turn repair consumes the existing repeated failure budget' => [:live_stops, :repeated],
  'interruption discards provisional evidence and retains ordinary fallback repair' => [:live_restart]
}.each do |label, (test, *args)|
  Dir.mktmpdir('workrelay-supervisor-') do |tmp|
    SupervisorTest.new(File.realpath(tmp)).public_send(test, *args)
    puts "PASS: #{label}"
  end
end
