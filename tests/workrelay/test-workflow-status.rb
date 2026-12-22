# frozen_string_literal: true

require 'digest'
require 'fileutils'
require 'json'
require 'open3'
require 'rbconfig'
require 'tmpdir'
require_relative 'test-support/verification-clock'

class WorkflowStatusTest
  ROOT = File.expand_path('../..', __dir__)
  REQUEST = 'Private request: never echo this in status'
  OBSERVATION = 'Private observation: never echo this in status'
  CRITERION = 'Private criterion: never echo this in status'
  ACTIONS = %w[handoff plan recordCompletion route].freeze
  # Catch a lock even if its inode already exists, and reject attempted commands
  # or network activity rather than relying only on a fresh-file comparison.
  READ_ONLY_GUARD = <<~'CODE'
    require 'socket'
    SUBPROCESS_METHODS = %i[system spawn exec fork popen ` capture2 capture2e capture3 popen2 popen2e popen3].freeze
    STATUS_GUARD = TracePoint.new(:call, :c_call) do |event|
      if SUBPROCESS_METHODS.include?(event.method_id) || event.method_id == :flock ||
         [Socket, TCPSocket, UDPSocket, UNIXSocket].any? { |klass| event.self.equal?(klass) }
        abort 'status attempted to invoke a command, use a lock, or open a network socket'
      end
    end
    STATUS_GUARD.enable
  CODE

  def initialize(root)
    @root = root
    @records = File.join(root, 'records')
    @workspace = File.join(root, 'workspace')
    @skill = File.join(root, 'portable-skill')
    @profile = File.join(root, 'profile.json')
    @guard = File.join(root, 'read-only-guard.rb')
    [@records, @workspace].each { |path| Dir.mkdir(path, 0o700) }
    FileUtils.cp_r(File.join(ROOT, 'skills', 'workrelay'), @skill)
    File.write(@guard, READ_ONLY_GUARD)
    File.write(File.join(@workspace, 'request.txt'), REQUEST)
    write_json(@profile, 'schemaVersion' => 1, 'id' => 'status-fixture', 'version' => '1.0.0', 'sources' => ['file'],
                         'workspace' => { 'mode' => 'directory', 'path' => @workspace }, 'recordsDir' => @records,
                         'roles' => { 'implementer' => 'developer', 'verifier' => 'reviewer' },
                         'verification' => [{ 'method' => 'Read output', 'outcome' => CRITERION }],
                         'defaults' => { 'target' => 'hidden/repo', 'base' => 'private-base' })
  end

  def assert(condition, message)
    raise message unless condition
  end

  def write_json(path, data)
    File.open(path, 'w', 0o600) { |file| file.puts JSON.generate(data) }
  end

  def cli(name, *args, observed_at: nil)
    guard = name == 'status' ? ['-r', @guard] : []
    env, clock = VerificationTestClock.parameters(observed_at)
    Open3.capture3(env, RbConfig.ruby, *guard, *clock, File.join(@skill, 'scripts', "#{name}.rb"), *args, chdir: @workspace)
  end

  def fixture(name, *args, observed_at: nil)
    stdout, stderr, exit_status = cli(name, *args, observed_at: observed_at)
    assert(exit_status.success?, "#{name} fixture failed: #{stderr}")
    JSON.parse(stdout)
  end

  def intake(task, destination: true, workspace: nil, base: 'main')
    options = destination ? ['--target', 'example/remote', '--base', base] : []
    if workspace
      profile = JSON.parse(File.binread(@profile))
      write_json(@profile, profile.merge('workspace' => { 'mode' => 'worktree', 'path' => workspace }))
    end
    fixture('intake', '--profile', @profile, '--task', task, '--file', 'request.txt', '--record', *options)
    path(task, 'intake')
  end

  def path(task, kind)
    File.join(@records, "#{task}.#{kind}.json")
  end

  def plan(receipt, observed_at: nil)
    criteria = File.join(@root, 'criteria.json')
    write_json(criteria, [{ 'id' => 'scope', 'kind' => 'scope', 'required' => true,
                           'method' => 'Compare bytes', 'outcome' => 'No changes' }])
    fixture('verify', 'plan', '--intake', receipt, '--criteria', criteria, observed_at: observed_at)
  end

  def record(receipt, frozen_plan, run: 'observed', revision: 'a' * 40, state: 'completed', fail_id: nil, observed_at: nil)
    results = File.join(@root, 'results.json')
    next_action = state == 'completed' ? '' : 'Private next action text'
    write_json(results, 'planSha256' => frozen_plan.fetch('planSha256'), 'revision' => revision, 'state' => state,
                        'nextAction' => next_action, 'checks' => frozen_plan.fetch('criteria').map do |row|
                          id = row.fetch('id')
                          { 'id' => id, 'status' => id == fail_id ? 'fail' : 'pass', 'evidence' => OBSERVATION }
                        end)
    fixture('verify', 'record', '--intake', receipt, '--run', run, '--results', results, observed_at: observed_at)
  end

  def snapshot
    Dir.glob(File.join(@root, '**', '*'), File::FNM_DOTMATCH).sort.to_h do |entry|
      stat = File.lstat(entry)
      digest = Digest::SHA256.file(entry).hexdigest if stat.file?
      [entry, [stat.ino, stat.mode, stat.size, stat.mtime, stat.ctime, digest]]
    end
  end

  def status(receipt, *options)
    before = snapshot
    stdout, stderr, exit_status = cli('status', '--intake', receipt, *options)
    assert(snapshot == before, 'Status created, replaced, or changed a local artifact')
    assert(exit_status.success? && stderr.empty?, "status failed: #{stderr}")
    assert(stdout.bytesize <= 4096, 'Status output is not bounded')
    [REQUEST, OBSERVATION, CRITERION, 'Private next action text', @root, 'example/remote', 'hidden/repo', 'a' * 40].each do |secret|
      assert(!stdout.include?(secret), 'Status echoed private evidence instead of a local summary')
    end
    result = JSON.parse(stdout)
    assert(result.keys.sort == %w[actions run state task], 'Wrong status envelope')
    assert(result.fetch('actions').keys.sort == ACTIONS, 'Wrong action set')
    result.fetch('actions').each_value do |value|
      assert(value.keys.sort == %w[reason status] && %w[allowed blocked].include?(value.fetch('status')) &&
             !value.fetch('reason').empty?, 'Action needs a bounded status and reason')
    end
    result
  end

  def expect(payload, states:, allowed:)
    state = payload.fetch('state').values_at('route', 'plan', 'run', 'destination')
    assert(state == states, "Expected #{states.inspect}, got #{state.inspect}")
    actual = payload.fetch('actions').select { |_name, action| action.fetch('status') == 'allowed' }.keys.sort
    assert(actual == allowed.sort, "Expected allowed #{allowed.inspect}, got #{actual.inspect}: #{payload.fetch('actions')}")
  end

  def prepare(task, destination: true, observed_at: nil)
    receipt = intake(task, destination: destination)
    frozen = plan(receipt, observed_at: observed_at)
    fixture('route', '--intake', receipt)
    [receipt, frozen]
  end

  def git(*args)
    _, stderr, exit_status = Open3.capture3({ 'GIT_CONFIG_GLOBAL' => File::NULL,
                                             'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_ALLOW_PROTOCOL' => '' },
                                           'git', '-C', @workspace, *args)
    assert(exit_status.success?, "Git fixture failed: #{stderr}")
  end

  def check_superseded_run
    initial = Time.utc(2026, 1, 1)
    receipt, frozen = prepare('superseded', observed_at: initial)
    record(receipt, frozen, observed_at: initial)
    record(receipt, frozen, run: 'failed', state: 'blocked', fail_id: 'scope', observed_at: initial + 1)

    result = status(receipt, '--run', 'observed')
    expect(result, states: %w[valid valid verified selected], allowed: %w[route])
    unselected = status(receipt)
    expect(unselected, states: %w[valid valid not_selected selected], allowed: %w[route])
    assert(unselected['run'].nil?, 'Status inferred an unrequested run')
    puts 'PASS: a superseded run stays verified as history but is blocked for handoff; status never picks the newer run'
  end

  def check_registered_route
    task = 'registered'
    repo = 'fixture'
    agent = 'fixture-agent'
    branch = 'feature/registered'
    checkout = File.join(@root, 'checkouts', task)
    prompts = File.join(@root, 'prompts')
    logs = File.join(@root, 'logs')
    sessions = File.join(logs, 'sessions')
    task_logs = File.join(logs, task)
    [File.dirname(checkout), prompts, File.join(sessions, repo), task_logs].each { |directory| FileUtils.mkdir_p(directory) }
    git('init', '-qb', 'main')
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'baseline', '--allow-empty')
    git('worktree', 'add', '-qb', branch, checkout)
    config = File.join(@root, 'fixture-config.json') # JSON is valid YAML.
    write_json(config, 'version' => 1, 'workspace' => { 'root' => @root, 'worktreesDir' => File.dirname(checkout),
                                                        'promptsDir' => prompts, 'logsDir' => logs, 'sessionsDir' => sessions },
                       'repos' => { repo => { 'path' => File.basename(@workspace) } })
    prompt = File.join(prompts, 'request.txt')
    summary = File.join(task_logs, 'summary.txt')
    File.write(prompt, REQUEST)
    File.write(summary, OBSERVATION)
    session = File.join(sessions, repo, "#{agent}-#{task}.json")
    write_json(session, 'version' => 1, 'taskSlug' => task, 'repo' => repo, 'agent' => agent, 'branch' => branch,
                        'tmuxSession' => 'never-contact-this', 'configPath' => config, 'repoPath' => @workspace,
                        'worktreePath' => checkout, 'promptPath' => prompt, 'logDir' => task_logs, 'summaryPath' => summary)
    receipt = intake(task, workspace: checkout, base: branch)
    fixture('route', '--intake', receipt, '--session', session)
    expect(status(receipt), states: %w[valid missing not_selected selected], allowed: %w[route plan])
    record(receipt, plan(receipt))
    result = status(receipt, '--run', 'observed')
    expect(result, states: %w[valid valid verified selected], allowed: %w[route])
    assert(result.dig('actions', 'handoff', 'reason').match?(/branch.*base/i), 'Registered branch clash has no useful reason')
    File.write(prompt, "#{REQUEST}\nChanged original prompt")
    expect(status(receipt, '--run', 'observed'), states: %w[invalid valid not_verified selected], allowed: [])
    puts 'PASS: registered route is revalidated without Git or any other subprocess'
  end

  def check_checkpoints
    a, frozen = prepare('task-a')
    b, = prepare('task-b')
    file = File.join(@root, 'notes.json')
    pa = path('task-a', 'checkpoint')
    pb = path('task-b', 'checkpoint')
    notes = { 'task' => 'task-a', 'decisions' => ['Keep the interface'],
              'failures' => [{ 'approach' => 'Reuse prior run', 'reason' => 'Changed scope' }],
              'remaining' => ['Recheck'], 'additionalRequirements' => ['Keep input unchanged'],
              'lastRun' => nil, 'lastCheck' => 'No checks yet', 'nextAction' => 'Test A' }
    reject = lambda do |*args|
      out, err, result = cli('checkpoint', *args)
      assert(!result.success? && out.empty? && !err.empty? && !err.include?(OBSERVATION), 'unsafe checkpoint accepted')
    end
    save = lambda do |receipt, data|
      write_json(file, data)
      result = fixture('checkpoint', 'save', '--intake', receipt, '--notes', file)
      assert(result == { 'status' => 'saved' }, 'private notes disclosed by save')
    end
    resume = ['resume', '--intake', a]
    reject.call(*resume)
    save.call(a, notes)
    save.call(b, notes.merge('task' => 'task-b', 'lastCheck' => 'B only', 'nextAction' => 'Finish B'))
    reject.call('save', '--intake', a, '--notes', file)
    record(a, frozen, state: 'blocked', fail_id: 'scope')
    reject.call(*resume)
    notes.merge!('lastRun' => 'observed', 'lastCheck' => OBSERVATION, 'nextAction' => 'Fix only A')
    save.call(a, notes)
    before = snapshot
    result = fixture('checkpoint', *resume)
    assert(result == { 'status' => 'recovered', 'publicationAuthority' => 'not_granted' }, 'resume exposed notes or authority')
    assert(snapshot == before && (File.stat(pa).mode & 0o777) == 0o600, 'resume changed records or exposed private data')
    assert(JSON.parse(File.read(pa)).fetch('notes') == notes, 'resume lost the latest decisions or selected B')
    expect(status(a, '--run', 'observed'), states: %w[valid valid not_verified selected], allowed: %w[route])
    write_json(file, notes.merge('failures' => [{ 'approach' => 'Missing reason' }]))
    reject.call('save', '--intake', a, '--notes', file)
    FileUtils.cp(pb, pa)
    reject.call(*resume)
    File.unlink(pa)
    File.symlink(pb, pa)
    reject.call(*resume)
    puts 'PASS: checkpoint recovery isolates tasks, validates the latest check and never authorizes submission'
  end

  def run
    check_checkpoints
    receipt = intake('native')
    expect(status(receipt), states: %w[missing missing not_selected selected], allowed: %w[route plan])
    frozen = plan(receipt)
    expect(status(receipt, '--run', 'observed'), states: %w[missing valid missing selected], allowed: %w[route])
    fixture('route', '--intake', receipt)
    expect(status(receipt, '--run', 'observed'), states: %w[valid valid missing selected], allowed: %w[route recordCompletion])
    seal = path('native', 'execution-seal')
    original_seal = File.binread(seal)
    File.unlink(seal)
    expect(status(receipt, '--run', 'observed'), states: %w[unsealed valid missing selected], allowed: %w[route])
    execution = path('native', 'execution')
    raw_execution = File.binread(execution)
    write_json(execution, JSON.parse(raw_execution).merge('workspace' => @root))
    expect(status(receipt, '--run', 'observed'), states: %w[invalid valid missing selected], allowed: [])
    legacy_backup = path('native', 'execution-backup')
    File.rename(execution, legacy_backup)
    File.symlink(legacy_backup, execution)
    expect(status(receipt, '--run', 'observed'), states: %w[invalid valid missing selected], allowed: [])
    File.unlink(execution)
    File.rename(legacy_backup, execution)
    File.binwrite(execution, raw_execution)
    fixture('route', '--intake', receipt)
    assert(File.binread(seal) == original_seal, 'Explicit reroute did not restore matching seal')
    record(receipt, frozen)
    expect(status(receipt, '--run', 'observed'), states: %w[valid valid verified selected], allowed: %w[route handoff])
    expect(status(receipt), states: %w[valid valid not_selected selected], allowed: %w[route])
    expect(status(receipt, '--run', 'other'), states: %w[valid valid missing selected], allowed: %w[route recordCompletion])
    puts 'PASS: local readiness through explicit completion; never choose a run by inference'

    record(receipt, frozen, run: 'interrupted', state: 'interrupted')
    expect(status(receipt, '--run', 'interrupted'), states: %w[valid valid not_verified selected], allowed: %w[route])
    run_path = path('native', 'observed.verification')
    run_data = JSON.parse(File.binread(run_path))
    write_json(run_path, run_data.merge('executionSha256' => 'b' * 64))
    expect(status(receipt, '--run', 'observed'), states: %w[valid valid not_verified selected], allowed: %w[route])
    write_json(run_path, run_data.reject { |key, _value| key == 'executionSha256' })
    expect(status(receipt, '--run', 'observed'), states: %w[valid valid not_verified selected], allowed: %w[route])
    puts 'PASS: incomplete, drifted, and legacy verification runs do not establish handoff readiness'

    execution_bytes = File.binread(execution)
    File.binwrite(execution, execution_bytes + "\n")
    expect(status(receipt, '--run', 'other'), states: %w[invalid valid missing selected], allowed: [])
    File.binwrite(execution, execution_bytes)
    plan_path = path('native', 'verification-plan')
    original_plan = JSON.parse(File.binread(plan_path))
    write_json(plan_path, original_plan.merge('intakeSha256' => 'c' * 64))
    expect(status(receipt, '--run', 'other'), states: %w[valid invalid missing selected], allowed: %w[route])
    puts 'PASS: binding and plan contents are checked, not just file names'

    other, other_frozen = prepare('no-destination', destination: false)
    record(other, other_frozen)
    result = status(other, '--run', 'observed')
    expect(result, states: %w[valid valid verified unselected], allowed: %w[route])
    assert(result.dig('actions', 'handoff', 'reason').match?(/destination/i), 'Missing destination has no useful reason')
    other, other_frozen = prepare('file-hash')
    record(other, other_frozen, revision: 'c' * 64)
    result = status(other, '--run', 'observed')
    expect(result, states: %w[valid valid verified selected], allowed: %w[route])
    assert(result.dig('actions', 'handoff', 'reason').match?(/40|commit/i), 'File digest blocker has no useful reason')
    puts 'PASS: handoff excludes suggested destinations and 64-character content revisions'

    before = snapshot
    [[], ['--intake', path('absent', 'intake')], ['--intake', receipt, '--run', '../escape'],
     ['--intake', receipt, '--run', 'one', '--run', 'two']].each do |args|
      stdout, stderr, exit_status = cli('status', *args)
      assert(exit_status.exitstatus == 64 && stdout.empty? && !stderr.empty?, 'Invalid status input must be rejected')
    end
    assert(snapshot == before, 'Invalid input caused a write')
    puts 'PASS: invalid invocation is rejected without side effects'

    check_registered_route
    check_superseded_run
  end
end

Dir.mktmpdir('workrelay-status-') { |root| WorkflowStatusTest.new(File.realpath(root)).run }
