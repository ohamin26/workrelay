# frozen_string_literal: true

require_relative 'test-pr-handoff'

# Real private receipts, local commits and packaged CLIs. No remote is needed
# to decide what the original implementation owner should do next.
class FeedbackTest < PullRequestHandoffTest
  def initialize(root)
    super
    @clock = Time.iso8601(FIRST_OBSERVATION)
  end

  def observe(run, failed: 'profile-1', state: 'blocked', plan: @plan)
    checks = %w[profile-1 input-unchanged].map do |id|
      { 'id' => id, 'status' => id == failed ? 'fail' : 'pass', 'evidence' => PRIVATE }
    end
    json_write(@submission, 'planSha256' => plan, 'revision' => @sha, 'state' => state,
                            'nextAction' => state == 'completed' ? '' : PRIVATE, 'checks' => checks)
    prepare('verify.rb', 'record', '--intake', @intake, '--run', run, '--results', @submission, observed_at: @clock += 1)
  end

  def feedback(run, action, reason, access: 'allowed')
    out, err, status = cli('feedback.rb', '--intake', @intake, '--run', run, '--revision', @sha, '--access', access)
    [PRIVATE, @root, @sha, @plan, 'input-unchanged', 'profile-1'].each do |secret|
      assert(!out.include?(secret) && !err.include?(secret), 'feedback leaked private details')
    end
    assert(requests.empty?, 'feedback contacted GitHub')
    unless action
      assert(!status.success? && out.empty? && !err.empty?, 'invalid feedback was not rejected')
      return
    end
    assert(status.success?, "feedback failed: #{err}")
    result = JSON.parse(out)
    assert(result.values_at('action', 'reason') == [action, reason] && !result.fetch('nextAction').empty?,
           "wrong feedback decision: #{out}")
    result
  end

  def edit_report(text)
    File.write(File.join(@repo, 'report.md'), text)
    git('commit', '-qam', 'Edit the report')
    @sha = git('rev-parse', 'HEAD').strip
  end

  def check_report(run)
    passed = File.read(File.join(@repo, 'report.md')).include?('observations')
    observe(run, failed: passed ? nil : 'profile-1', state: passed ? 'completed' : 'blocked')
  end

  def repaired
    check_report('red')
    feedback(RUN, nil, nil)
    first = feedback('red', 'repair', 'required_failure')
    assert(first.values_at('attempt', 'remaining') == [1, 1], 'wrong first allocation')
    path = File.join(@records, "#{TASK}.repair@1.json")
    packet = json_read(path)
    assert((File.stat(path).mode & 0o777) == 0o600, 'repair packet must be private')
    assert(packet.values_at('run', 'revision', 'planSha256', 'owner') == ['red', @sha, @plan, 'current-agent'],
           'repair was not tied to the failing plan, revision and owner')
    failure = packet.fetch('failures').fetch(0)
    assert(failure['id'] == 'profile-1' && failure['evidence'] == PRIVATE && !failure['outcome'].empty?,
           'missing criterion or observation')
    feedback('red', 'stop', 'already_assigned')
    assert(!File.exist?(File.join(@records, "#{TASK}.repair@2.json")), 'replay spent another attempt')
    edit_report("The report includes observations.\n")
    feedback('red', 'reverify', 'revision_changed')
    check_report('green')
    feedback('green', 'handoff_ready', 'verified')
    assert(!File.exist?(handoff_path('green')), 'feedback created a handoff')
    observe('late-fail')
    feedback('green', nil, nil)
    reject(*publish, run: 'green')
    assert_locally_rejected
  end

  def limits
    observe('first')
    feedback('first', 'repair', 'required_failure')
    edit_report("Still failing.\n")
    observe('repeat')
    feedback('repeat', 'stop', 'repeated_failure')
    observe('different', failed: 'input-unchanged')
    last = feedback('different', 'repair', 'required_failure')
    assert(last.values_at('attempt', 'remaining') == [2, 0], 'wrong remaining budget')
    observe('third')
    feedback('third', 'stop', 'budget_exhausted')
    assert(!File.exist?(File.join(@records, "#{TASK}.repair@3.json")), 'budget exceeded')
    %w[repeat third].each do |run|
      stop = json_read(File.join(@records, "#{TASK}.#{run}.feedback-stop.json"))
      assert(!stop.fetch('nextAction').empty?, 'missing recovery instruction')
    end
    observe('manual-pass', failed: nil, state: 'completed')
    feedback('manual-pass', 'handoff_ready', 'verified')
  end

  def decisions
    feedback(RUN, 'stop', 'needs_input', access: 'needs_input')
    reject(*publish, advice: /feedback/)
    assert_locally_rejected
    status = prepare('status.rb', '--intake', @intake, '--run', RUN)
    assert(status.dig('actions', 'handoff', 'status') == 'blocked', 'human decision did not block handoff')
    observe('question', state: 'needs_input')
    feedback('question', 'stop', 'needs_input')
    observe('permission')
    feedback('permission', 'stop', 'permission_denied', access: 'denied')
    feedback('permission', 'stop', 'permission_denied')
    observe('uncertain')
    feedback('uncertain', 'stop', 'needs_input', access: 'needs_input')
    observe('paused', state: 'interrupted')
    feedback('paused', 'stop', 'incomplete')
    verify('unknown', state: 'blocked', observed_at: @clock += 1)
    feedback('unknown', 'stop', 'incomplete')
    assert(Dir.glob(File.join(@records, '*.repair@*')).empty?, 'a stopped run allocated a repair')
    observe('bound')
    File.open(File.join(@records, "#{TASK}.handoff.lock"), File::RDWR) do |lock|
      assert(lock.flock(File::LOCK_EX | File::LOCK_NB), 'test lock unavailable')
      feedback('bound', nil, nil)
    end
    seal = File.join(@records, "#{TASK}.execution-seal.json")
    File.rename(seal, "#{seal}.tmp")
    feedback('bound', nil, nil)
    feedback('bound', 'stop', 'permission_denied', access: 'denied')
    observe('unbound-question', state: 'needs_input')
    feedback('unbound-question', 'stop', 'needs_input')
    observe('unbound')
    File.rename("#{seal}.tmp", seal)
    feedback('unbound', 'reverify', 'binding_changed')
    assert(Dir.glob(File.join(@records, '*.repair@*')).empty?, 'unbound failure assigned to a later selection')
  end

  def revise
    updated = json_read(@criteria)
    updated.first['method'] = 'Compare content and file modes'
    file = File.join(@root, 'change.json')
    json_write(file, 'previousPlanSha256' => @plan, 'summary' => 'Preserve modes', 'reason' => 'Review',
                     'criteria' => updated)
    flags = ['--intake', @intake, '--change', file]
    proposal = prepare('verify.rb', 'propose', *flags)
    @plan = prepare('verify.rb', 'revise', *flags, '--approve-change', proposal.fetch('proposalSha256'),
                    '--approval-ref', 'review-60').fetch('planSha256')
  end

  def history
    observe('original')
    feedback('original', 'repair', 'required_failure')
    revise
    feedback('original', 'reverify', 'plan_changed')
    observe('amended')
    second = feedback('amended', 'repair', 'required_failure')
    assert(second['attempt'] == 2, 'changing plans reset the task budget')
    observe('spent')
    feedback('spent', 'stop', 'budget_exhausted')
    observe('damaged')
    File.unlink(File.join(@records, "#{TASK}.repair@1.json"))
    feedback('damaged', nil, nil)
  end

  def drift
    feedback(RUN, 'handoff_ready', 'verified')
    revise
    feedback(RUN, 'reverify', 'plan_changed')
    observe('current', failed: nil, state: 'completed')
    feedback('current', 'handoff_ready', 'verified')
    edit_report("Changed again.\n")
    feedback('current', 'reverify', 'revision_changed')
    observe('new-fail')
    file = verify_path('new-fail')
    bad = json_read(file)
    bad['checks'].first['outcome'] = 'Not the approved criterion'
    json_write(file, bad)
    feedback('new-fail', nil, nil)
    assert(Dir.glob(File.join(@records, '*.repair@*')).empty?, 'invalid evidence allowed repair')
  end
end

%i[repaired limits decisions history drift].each do |example|
  Dir.mktmpdir('workrelay-feedback-') do |dir|
    FeedbackTest.new(File.realpath(dir)).public_send(example)
    puts "PASS: feedback #{example}"
  end
end
