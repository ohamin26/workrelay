# frozen_string_literal: true

require 'digest'
require 'fileutils'
require 'json'
require 'open3'
require 'rbconfig'
require 'tmpdir'

# Exercise just the shipped skill and filesystem, without a Git checkout or a toolchain.
class VerificationEvidenceTest
  SKILL = File.expand_path('../../skills/workrelay', __dir__)
  TASK = 'document-review'
  REVISION = 'a' * 40
  METHOD = 'Describe observed behavior from /private/path/to/test-output.txt'
  EVIDENCE = 'Review from private.person@example.test: /private/path/to/report.log'
  REASON = 'Private reviewer has not supplied local results'
  NEXT_ACTION = 'Review with private.person@example.test before trying again'

  def initialize(root)
    @cwd = File.join(root, 'incoming folder')
    @records = File.join(root, 'private local records')
    @skill = File.join(root, 'copied skill')
    commands = File.join(root, 'tool shims')
    @tool_log = File.join(root, 'unexpected external calls')
    [@cwd, @records, commands].each { |path| Dir.mkdir(path, 0o700) }
    FileUtils.cp_r(SKILL, @skill)
    %w[git gh ssh curl wget tmux pstack omx].each do |name|
      shim = File.join(commands, name)
      File.write(shim, "#!/bin/sh\nprintf '%s\\n' \"$0\" >> \"$UNEXPECTED_TOOLS\"\nexit 91\n")
      File.chmod(0o700, shim)
    end
    # macOS system Ruby can invoke uname during RbConfig initialization.
    File.symlink('/usr/bin/uname', File.join(commands, 'uname')) if File.executable?('/usr/bin/uname')
    @env = { 'PATH' => commands, 'UNEXPECTED_TOOLS' => @tool_log }
    @profile = File.join(root, 'profile.json')
    @criteria = File.join(root, 'criteria.json')
    @results = File.join(root, 'results.json')
    @intake = intake(TASK)
    write_json(@criteria, criteria)
  end

  def write_json(path, data)
    File.open(path, 'w', 0o600) { |file| file.puts(JSON.generate(data)) }
  end

  def intake(task, legacy: true)
    write_json(@profile, {
      'schemaVersion' => 1, 'id' => 'review-profile', 'version' => '1.0.0', 'sources' => ['chat'],
      'workspace' => { 'mode' => 'directory', 'path' => @cwd }, 'recordsDir' => @records,
      'roles' => { 'implementer' => 'author', 'verifier' => 'reviewer' },
      'verification' => [{ 'method' => 'Read the report', 'outcome' => 'Each finding cites its paragraph' }]
    })
    # Produce a genuine #3 receipt (the shipped intake command's schema with its original package version).
    version_file = File.join(@skill, 'VERSION')
    current_version = File.binread(version_file)
    begin
      File.write(version_file, "0.1.0\n") if legacy
      success('intake.rb', '--profile', @profile, '--task', task, '--chat', '--record', stdin: "Review privately.\n")
    ensure
      File.binwrite(version_file, current_version)
    end
    receipt = File.join(@records, "#{task}.intake.json")
    if legacy
      # 0.1.0 receipts lacked this schema marker, even if the current writer adds it.
      raw = JSON.parse(File.binread(receipt))
      write_json(receipt, raw) if raw.delete('receiptSchemaVersion')
    end
    receipt
  end

  def criteria
    [
      { 'id' => 'report-output', 'kind' => 'behavior', 'required' => true, 'method' => METHOD,
        'outcome' => 'Report explains each issue' },
      { 'id' => 'unchanged-source', 'kind' => 'scope', 'required' => true, 'method' => 'Compare before and after hashes',
        'outcome' => 'Original stays byte-for-byte unchanged' },
      { 'id' => 'extra-review', 'kind' => 'behavior', 'required' => false, 'method' => 'Ask a second reviewer',
        'outcome' => 'A second reviewer confirms the report' }
    ]
  end

  def assert(condition, message)
    raise message unless condition
  end

  def test(name)
    yield
    assert(!File.exist?(@tool_log), 'verification invoked an external tool')
    puts "PASS: #{name}"
  end

  def cli(script, *args, stdin: '')
    Open3.capture3(@env, RbConfig.ruby, File.join(@skill, 'scripts', script), *args, chdir: @cwd, stdin_data: stdin)
  end

  def success(*args, **kwargs)
    stdout, stderr, status = cli(*args, **kwargs)
    assert(status.success?, "command failed (#{status.exitstatus}): #{stderr}")
    JSON.parse(stdout)
  end

  def rejection(*args)
    stdout, stderr, status = cli(*args)
    assert(!status.success? && stdout.empty? && !stderr.strip.empty?, 'invalid input was not cleanly rejected')
    [EVIDENCE, REASON, NEXT_ACTION, @records].each do |private_value|
      assert(!stderr.include?(private_value), 'error output leaked private data')
    end
  end

  def plan_args(intake_path = @intake)
    ['verify.rb', 'plan', '--intake', intake_path, '--criteria', @criteria]
  end

  def plan_file(task = TASK)
    File.join(@records, "#{task}.verification-plan.json")
  end

  def run_file(run)
    File.join(@records, "#{TASK}.#{run}.verification.json")
  end

  def run_args(run, intake_path = @intake)
    ['verify.rb', 'record', '--intake', intake_path, '--run', run, '--results', @results]
  end

  def results(state: 'completed', behavior: 'pass', scope: 'pass', profile: 'pass')
    {
      'planSha256' => @plan_digest, 'revision' => REVISION, 'state' => state,
      'nextAction' => state == 'completed' ? '' : NEXT_ACTION,
      'checks' => [['profile-1', profile], ['report-output', behavior], ['unchanged-source', scope],
                   ['extra-review', 'unverified']].map do |id, status|
        { 'id' => id, 'status' => status }.merge(status == 'unverified' ? { 'reason' => REASON } : { 'evidence' => EVIDENCE })
      end
    }
  end

  def record(run, data)
    write_json(@results, data)
    success(*run_args(run))
  end

  def reject_run(run, data, intake_path = @intake)
    write_json(@results, data)
    rejection(*run_args(run, intake_path))
    assert(!File.exist?(run_file(run)), 'invalid result left a new receipt')
  end

  def counts(behavior:, scope:, state:)
    { 'state' => state, 'counts' => { 'behavior' => %w[pass fail unverified].zip(behavior).to_h,
                                    'scope' => %w[pass fail unverified].zip(scope).to_h } }
  end

  def runner_files(run)
    stem = File.join(@records, "#{TASK}.#{run}.report-output.runner")
    ["#{stem}.json", "#{stem}.log"]
  end

  def runner_receipt(run, fields = {})
    receipt, log = runner_files(run)
    File.open(log, 'wb', 0o600) { |file| file.write("check output\x00\xFF".b) }
    write_json(receipt, {
      'schemaVersion' => 1, 'task' => TASK, 'intakeSha256' => Digest::SHA256.file(@intake).hexdigest,
      'planSha256' => @plan_digest, 'criterion' => 'report-output', 'run' => run, 'revision' => REVISION,
      'command' => 'printf check', 'exitCode' => 0, 'logSha256' => Digest::SHA256.file(log).hexdigest
    }.merge(fields))
    receipt
  end

  def runner_results(run, state: 'completed', behavior: 'pass')
    data = results(state: state, behavior: behavior)
    data['checks'][1].merge!('source' => 'runner', 'evidenceRun' => run)
    data
  end

  def completed_status(run)
    script = File.join(@skill, 'scripts', 'verify.rb')
    code = 'WorkRelayVerify.completed_run(WorkRelayVerify.intake_snapshot(ARGV.fetch(0)), ARGV.fetch(1))'
    Open3.capture3(@env, RbConfig.ruby, '-r', script, '-e', code, @intake, run, chdir: @cwd).last
  end

  def execution_file
    File.join(@records, "#{TASK}.execution.json")
  end

  def run_runner
    success('route.rb', '--intake', @intake)

    test('runner command freezes the exact command against the existing intake') do
      runner_criterion = criteria.first.merge('runnerCommand' => 'printf check')
      write_json(@criteria, [runner_criterion] + criteria.drop(1))
      plan = success(*plan_args)
      @plan_digest = plan.fetch('planSha256')
      assert(plan.fetch('criteria')[1] == runner_criterion, 'runner command was not frozen')
    end

    test('manual observations cannot complete a check that requires runner evidence') do
      reject_run('manual-completion', results)
      reject_run('missing-runner', runner_results('missing'))
      manual_reference = runner_results('missing', state: 'blocked', behavior: 'fail')
      manual_reference['checks'][1]['source'] = 'human'
      reject_run('manual-with-runner-reference', manual_reference)
      blocked = results(state: 'blocked', behavior: 'unverified')
      assert(record('runner-unverified', blocked).fetch('state') == 'blocked', 'missing evidence could not be recorded')
    end

    test('runner evidence must match intake, plan, criterion, revision, command, and status') do
      {
        'wrong-task' => { 'task' => 'other-task' },
        'wrong-intake' => { 'intakeSha256' => 'd' * 64 },
        'wrong-plan' => { 'planSha256' => 'd' * 64 },
        'wrong-criterion' => { 'criterion' => 'extra-review' },
        'wrong-revision' => { 'revision' => 'b' * 40 },
        'wrong-command' => { 'command' => 'printf other' },
        'wrong-exit-code' => { 'exitCode' => 0.0 },
        'wrong-log-sha' => { 'logSha256' => 'd' * 64 }
      }.each do |run, fields|
        runner_receipt(run, fields)
        reject_run(run, runner_results(run))
      end
      runner_receipt('failed-command', 'exitCode' => 7)
      reject_run('failed-as-pass', runner_results('failed-command'))
      data = runner_results('failed-command', state: 'blocked', behavior: 'fail')
      assert(record('failure-recorded', data) == counts(behavior: [1, 1, 1], scope: [1, 0, 0], state: 'blocked'),
             'a failed command could not be recorded as a failure')
    end

    test('structured sources coexist with runner evidence and remain private') do
      receipt = runner_receipt('runner-success')
      data = runner_results('runner-success')
      data['checks'][0]['source'] = 'browser'
      data['checks'][2]['source'] = 'human'
      denied = data.merge('checks' => data['checks'].map do |row|
        row['source'] == 'runner' ? row.merge('runnerReceiptSha256' => 'd' * 64) : row
      end)
      reject_run('supplied-receipt-digest', denied)
      assert(record('runner-verified', data) == counts(behavior: [2, 0, 1], scope: [1, 0, 0], state: 'completed'),
             'private sources appeared in public output or changed counts')
      run = JSON.parse(File.binread(run_file('runner-verified')))
      assert(run['checks'][1]['runnerReceiptSha256'] == Digest::SHA256.file(receipt).hexdigest,
             'receipt digest was not pinned at record time')
      assert(completed_status('runner-verified').success?, 'completed run did not revalidate valid runner evidence')

      original = File.binread(receipt)
      File.binwrite(receipt, original + "\n")
      assert(!completed_status('runner-verified').success?, 'changed receipt was accepted after record')
      File.binwrite(receipt, original)
      _receipt, log = runner_files('runner-success')
      File.open(log, 'ab') { |file| file.write('changed output') }
      assert(!completed_status('runner-verified').success?, 'changed log was accepted after record')
    end
  end

  def revisions
    change_file = File.join(@cwd, 'change.json')
    options = ['--intake', @intake, '--change', change_file]
    current = ['verify.rb', 'current', '--intake', @intake]
    propose = ['verify.rb', 'propose', *options]
    revise = ['verify.rb', 'revise', *options]
    change = { 'previousPlanSha256' => @plan_digest, 'summary' => 'Require the second review',
               'reason' => REASON, 'criteria' => criteria }
    change['criteria'].last['required'] = true
    write_json(change_file, change)
    original_run = File.binread(run_file('accepted'))
    approval = nil

    test('proposal is read-only and approval must identify the exact change and a user decision') do
      before = Dir.children(@records).sort
      preview = success(*propose)
      assert(preview['previousCriteria'].last['required'] == false && preview['criteria'].last['required'],
             'preview did not show before and after criteria')
      approval = ['--approve-change', preview.fetch('proposalSha256'), '--approval-ref', 'decision-42']
      rejection(*revise)
      rejection(*revise, *approval.take(2))
      rejection(*revise, *approval.take(2), '--approval-ref', ' ')
      rejection(*revise, '--approve-change', '0' * 64, '--approval-ref', 'decision-42')
      [change.merge('reason' => 'Another reason'), change.merge('summary' => 'Changed'),
       change.merge('criteria' => criteria.drop(1)), change.merge('approved' => true),
       change.merge('previousPlanSha256' => '0' * 64)].each do |other|
        write_json(change_file, other)
        rejection(*revise, *approval)
      end
      [change.merge('reason' => ' '), change.merge('criteria' => criteria),
       change.merge('criteria' => [criteria.first])].each do |bad|
        write_json(change_file, bad)
        rejection(*propose)
      end
      write_json(change_file, change)
      File.open(File.join(@records, "#{TASK}.handoff.lock"), File::RDWR) do |lock|
        assert(lock.flock(File::LOCK_EX | File::LOCK_NB), 'lock unavailable')
        rejection(*revise, *approval)
      end
      assert(before == Dir.children(@records).sort && success(*current)['planSha256'] == @plan_digest,
             'a proposal or a rejected change altered history')
    end

    test('approved revisions preserve history and reject old hashes even when the commit stays the same') do
      revised = success(*revise, *approval)
      assert(revised == success(*current) && revised['planVersion'] == 2, 'active plan did not advance')
      assert(revised['criteria'].first['id'] == 'profile-1', 'profile lost')
      rejection(*revise, *approval)
      reject_run('obsolete', results)
      assert(!completed_status('accepted').success?, 'the old plan still allows completion')
      assert(File.binread(run_file('accepted')) == original_run && Digest::SHA256.file(plan_file).hexdigest == @plan_digest,
             'original evidence was changed')
      fresh = results.merge('planSha256' => revised.fetch('planSha256'))
      reject_run('missing-review', fresh)
      fresh['checks'][-1] = { 'id' => 'extra-review', 'status' => 'pass', 'evidence' => EVIDENCE }
      record('rechecked', fresh)
      assert(completed_status('rechecked').success?, 'new run did not qualify')
      file = File.join(@records, "#{TASK}.verification-plan@2.json")
      raw = File.binread(file)
      stored = JSON.parse(raw)
      assert(Digest::SHA256.hexdigest(raw) == revised['planSha256'] && (File.stat(file).mode & 0o777) == 0o600,
             'the revision is not pinned to its private bytes')
      assert(stored['change'] == change && stored['userApproval'] == { 'proposalSha256' => approval[1], 'reference' => approval[3] },
             'revision lost approval or changes')
      write_json(change_file, change.merge('previousPlanSha256' => revised['planSha256'],
                                          'criteria' => criteria, 'summary' => 'Restore optional review'))
      next_hash = success(*propose).fetch('proposalSha256')
      third = success(*revise, '--approve-change', next_hash, '--approval-ref', 'decision-43')
      assert(third['planVersion'] == 3 && third['planSha256'] != @plan_digest, 'reverted criteria recycled the old plan')
      reject_run('recycled', results)
      assert(!completed_status('rechecked').success?, 'superseded run still qualifies')
      ledger = File.join(@records, "#{TASK}.approved-plans.sha256")
      pins = File.binread(ledger)
      assert(pins.lines(chomp: true) == [revised['planSha256'], third['planSha256']], 'wrong approval order')
      File.binwrite(ledger, pins.lines.first)
      rejection(*current)
      File.binwrite(ledger, pins)
      latest = File.join(@records, "#{TASK}.verification-plan@3.json")
      backup = File.join(@cwd, 'revision.backup')
      File.rename(latest, backup)
      rejection(*current)
      File.rename(backup, latest)
      assert(success(*current) == third, 'restoring the original bytes did not recover the approved version')
      File.binwrite(file, raw + "\n")
      rejection(*current)
      File.unlink(file)
      rejection(*current)
      File.symlink(plan_file, file)
      rejection(*current)
      assert(Digest::SHA256.file(plan_file).hexdigest == @plan_digest, 'history traversal changed v1')
    end
  end

  def run
    test('plan pins the exact frozen bytes from a genuine 0.1.0 intake') do
      plan_summary = success(*plan_args)
      @plan_digest = plan_summary.fetch('planSha256')
      assert(@plan_digest == Digest::SHA256.file(plan_file).hexdigest, 'plan digest does not match frozen bytes')
      assert((File.stat(plan_file).mode & 0o777) == 0o600, 'plan is not private')
    end

    test('profile checks become required criteria without dropping their expected outcomes') do
      frozen = JSON.parse(File.binread(plan_file)).fetch('criteria')
      profile = frozen.find { |criterion| criterion['id'] == 'profile-1' }
      assert(profile == { 'id' => 'profile-1', 'kind' => 'behavior', 'required' => true,
                          'method' => 'Read the report', 'outcome' => 'Each finding cites its paragraph' },
             'planning did not preserve and require the profile check')
    end

    test('freezing criteria requires a scope check') do
      missing_scope_intake = intake('missing-scope')
      write_json(@criteria, criteria.reject { |criterion| criterion['kind'] == 'scope' })
      rejection(*plan_args(missing_scope_intake))
      assert(!File.exist?(plan_file('missing-scope')), 'missing-scope planning wrote a receipt')
    end

    test('a scope check cannot be marked optional') do
      optional_scope_intake = intake('optional-scope')
      optional_scope = criteria.find { |criterion| criterion['kind'] == 'scope' }.merge('id' => 'other-scope', 'required' => false)
      write_json(@criteria, criteria + [optional_scope])
      rejection(*plan_args(optional_scope_intake))
      assert(!File.exist?(plan_file('optional-scope')), 'optional scope wrote a receipt')
    end

    test('criteria IDs cannot override an intake profile criterion') do
      duplicate_intake = intake('duplicate-criterion')
      write_json(@criteria, criteria + [criteria.first.merge('id' => 'profile-1')])
      rejection(*plan_args(duplicate_intake))
      assert(!File.exist?(plan_file('duplicate-criterion')), 'duplicate profile criterion wrote a receipt')
    end

    test('planning again cannot change the frozen acceptance criteria') do
      before = File.binread(plan_file)
      write_json(@criteria, criteria.map { |criterion| criterion.merge('outcome' => 'Different outcome') })
      rejection(*plan_args)
      assert(File.binread(plan_file) == before, 'existing plan was changed')
    end

    test('behavior failure and scope failure produce separate counts') do
      failure_in_each_axis = [
        ['scope-failure', results(state: 'blocked', scope: 'fail'), [2, 0, 1], [0, 1, 0]],
        ['behavior-failure', results(state: 'blocked', behavior: 'fail'), [1, 1, 1], [1, 0, 0]]
      ]
      failure_in_each_axis.each do |run, data, behavior, scope|
        assert(record(run, data) == counts(behavior: behavior, scope: scope, state: 'blocked'), 'failed check reported on wrong axis')
      end
    end

    test('completion requires an explicit route but unfinished observations do not') do
      reject_run('before-routing', results)
      assert(!File.exist?(run_file('before-routing')), 'completion without binding wrote a run')
      assert(!File.exist?(execution_file), 'verification selected an execution route implicitly')
      record('unfinished-unbound', results(state: 'interrupted', scope: 'unverified'))
      saved = JSON.parse(File.binread(run_file('unfinished-unbound')))
      assert(!saved.key?('executionSha256'), 'unbound progress pretended to pin execution')
      success('route.rb', '--intake', @intake)
    end

    test('optional missing evidence does not prevent verification completion') do
      assert(record('accepted', results) == counts(behavior: [2, 0, 1], scope: [1, 0, 0], state: 'completed'),
             'all required criteria pass but completion summary is incorrect')
    end

    test('the verifier generates and rechecks its execution pin rather than accepting one from results') do
      pin = Digest::SHA256.file(execution_file).hexdigest
      path = run_file('accepted')
      raw = File.binread(path)
      receipt = JSON.parse(raw)
      assert(receipt.fetch('executionSha256') == pin, 'the run did not pin the exact route bytes')
      assert(completed_status('accepted').success?, 'valid binding did not revalidate')
      reject_run('injected-pin', results.merge('executionSha256' => pin))
      reject_run('injected-order', results.merge('priorRunCount' => 0))
      invalid = [receipt.reject { |key, _| key == 'executionSha256' },
                 receipt.merge('executionSha256' => 'f' * 64)]
      begin
        invalid.each do |candidate|
          write_json(path, candidate)
          assert(!completed_status('accepted').success?, 'legacy or different run execution pin was accepted')
        end
      ensure
        File.binwrite(path, raw)
      end
    end

    test('changing the saved execution record blocks new completions and makes prior runs unusable') do
      raw = File.binread(execution_file)
      begin
        File.binwrite(execution_file, raw + "\n")
        reject_run('changed-execution', results)
        assert(!File.exist?(run_file('changed-execution')), 'verification wrote despite a changed binding')
        assert(!completed_status('accepted').success?, 'completed run used changed route bytes')
      ensure
        File.binwrite(execution_file, raw)
      end
    end

    test('completed is refused when any required behavior or scope check fails or is unverified') do
      [results(behavior: 'fail'), results(scope: 'fail'), results(scope: 'unverified'), results(profile: 'unverified')].each_with_index do |data, index|
        reject_run("false-completion-#{index}", data)
      end
    end

    test('running, interrupted, and input needed are distinct observed states') do
      %w[running interrupted needs_input].each do |state|
        assert(record(state.tr('_', '-'), results(state: state, behavior: 'unverified')).fetch('state') == state,
               'observed state was not preserved')
      end
    end

    test('unfinished observation requires an actionable next step') do
      reject_run('no-next-action', results(state: 'needs_input').merge('nextAction' => ''))
    end

    test('observation coverage must match all and only the frozen criteria once') do
      checks = results.fetch('checks')
      [checks.drop(1), checks + [checks.first], checks + [checks.first.merge('id' => 'not-planned')]].each_with_index do |invalid, index|
        reject_run("bad-coverage-#{index}", results.merge('checks' => invalid))
      end
    end

    test('pass and fail need evidence; unverified needs a reason') do
      checks = results.fetch('checks')
      [
        [checks[0].merge('evidence' => ' ')] + checks.drop(1),
        [checks[0].merge('status' => 'fail').reject { |key, _| key == 'evidence' }] + checks.drop(1),
        checks[0...-1] + [checks.last.reject { |key, _| key == 'reason' }]
      ].each_with_index do |invalid, index|
        reject_run("missing-detail-#{index}", results(state: 'blocked').merge('checks' => invalid))
      end
    end

    test('record rejects the wrong plan digest') do
      reject_run('wrong-plan', results.merge('planSha256' => '0' * 64))
    end

    test('an intake receipt with supported explicit schema version can start a plan') do
      current_intake = intake('current-schema', legacy: false)
      current = JSON.parse(File.binread(current_intake))
      write_json(current_intake, current.merge('receiptSchemaVersion' => 1))
      write_json(@criteria, criteria)
      assert(success(*plan_args(current_intake)).fetch('planSha256') == Digest::SHA256.file(plan_file('current-schema')).hexdigest,
             'current receipt schema failed to start a plan')
    end

    test('an unknown explicit intake receipt schema cannot start a plan') do
      future_intake = intake('future-schema', legacy: false)
      future = JSON.parse(File.binread(future_intake))
      write_json(future_intake, future.merge('receiptSchemaVersion' => 2))
      write_json(@criteria, criteria)
      rejection(*plan_args(future_intake))
      assert(!File.exist?(plan_file('future-schema')), 'unknown intake schema wrote a plan')
    end

    test('a digest from a different intake cannot be used for the same results') do
      other_intake = intake('other-task')
      write_json(@criteria, criteria)
      success(*plan_args(other_intake))
      reject_run('wrong-intake', results, other_intake)
      assert(!File.exist?(File.join(@records, 'other-task.wrong-intake.verification.json')), 'other intake recorded a result')
    end

    test('a change to the original receipt invalidates the frozen plan') do
      original = File.binread(@intake)
      File.binwrite(@intake, original + "\n")
      reject_run('changed-intake', results)
    ensure
      File.binwrite(@intake, original) if original
    end

    test('private receipt preserves evidence and reasons but summary contains only state and counts') do
      summary = record('private-details', results(state: 'interrupted', scope: 'unverified'))
      assert(summary == counts(behavior: [2, 0, 1], scope: [0, 0, 1], state: 'interrupted'), 'safe summary is not the closed public schema')
      receipt = run_file('private-details')
      assert((File.stat(receipt).mode & 0o777) == 0o600, 'run record is not private')
      saved = File.binread(receipt).force_encoding(Encoding::UTF_8)
      [EVIDENCE, REASON, NEXT_ACTION, METHOD, REVISION].each do |private_value|
        assert(saved.include?(private_value), 'private receipt lost a reproducible observation')
      end
    end

    test('private records tie the accepted revision to the intake, plan, and tool versions') do
      receipt = JSON.parse(File.binread(run_file('accepted')))
      assert(receipt.values_at('intakeSha256', 'planSha256', 'revision') ==
             [Digest::SHA256.file(@intake).hexdigest, @plan_digest, REVISION], 'private receipt lost linkage to verified revision')
      versions = ['0.1.0', File.read(File.join(@skill, 'VERSION')).strip]
      plan = JSON.parse(File.binread(plan_file))
      assert([plan, receipt].all? { |data| data.values_at('intakeSkillVersion', 'verifierSkillVersion') == versions },
             'private provenance lost an intake or verifier version')
    end

    test('run IDs cannot write records outside the intake directory') do
      write_json(@results, results)
      dirs = [@records, File.dirname(@records)]
      before = dirs.map { |dir| Dir.children(dir).sort }
      rejection(*run_args('../escape'))
      assert(dirs.map { |dir| Dir.children(dir).sort } == before, 'invalid run wrote unexpected output')
    end

    test('one run ID will not overwrite the recorded revision or follow a receipt symlink') do
      path = run_file('accepted')
      original = File.binread(path)
      write_json(@results, results.merge('revision' => 'b' * 64))
      rejection(*run_args('accepted'))
      assert(File.binread(path) == original, 'existing run was overwritten')
      linked = run_file('linked')
      File.symlink(path, linked)
      rejection(*run_args('linked'))
      assert(File.symlink?(linked) && File.binread(path) == original, 'linked run was overwritten')
    end

    revisions
    puts 'Verification evidence tests passed'
  end
end

Dir.mktmpdir('workrelay-verification-tests-') do |directory|
  VerificationEvidenceTest.new(File.realpath(directory)).run
end

Dir.mktmpdir('workrelay-runner-verification-tests-') do |directory|
  VerificationEvidenceTest.new(File.realpath(directory)).run_runner
end
