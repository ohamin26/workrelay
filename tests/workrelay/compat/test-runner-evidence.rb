# frozen_string_literal: true

require 'digest'
require 'fileutils'
require 'json'
require 'open3'
require 'rbconfig'
require 'tmpdir'
require 'yaml'
require_relative '../test-support/verification-clock'

# The current skill consumes public CLI artifacts from the original standalone
# producer. Keep this fixture separate from the legacy-free portable test suite.
class RunnerEvidenceCompatibilityTest
  PRODUCER_REVISION = '9e6631f90e9f2d15bdaf795be2c0362c1798d733'
  SKILL = File.expand_path('../../../skills/workrelay', __dir__)
  REPO = 'example-web'
  TASK = 'feature-user-profile'
  TARGET = 'example-org/example-web'
  BASE = 'main'
  REQUEST = 'Verify the original registered checkout.'
  CRITERION = 'current-sha'
  COMMAND = 'cat >/dev/null && pwd -P && git rev-parse --verify HEAD && test -z "$WORKRELAY_FIXTURE_FAIL"'
  PR_URL = "https://github.com/#{TARGET}/pull/42"

  def initialize(root, runner)
    @root = root
    @runner = runner
    @repo = File.join(root, REPO)
    @records = File.join(root, 'private records')
    @config_file = File.join(root, 'orchestration.config.yml')
    @intake = File.join(@records, "#{TASK}.intake.json")
    bin = File.join(root, 'bin')
    Dir.mkdir(bin)
    Dir.mkdir(@records, 0o700)
    File.write(File.join(bin, 'tmux'), "#!/bin/sh\n[ \"$1\" != has-session ]\n")
    FileUtils.cp(File.join(__dir__, 'fake-gh.rb'), File.join(bin, 'gh'))
    File.chmod(0o700, File.join(bin, 'tmux'), File.join(bin, 'gh'))

    @env = {
      'PATH' => "#{bin}#{File::PATH_SEPARATOR}#{ENV.fetch('PATH')}",
      'BASH_ENV' => nil, 'ORCHESTRATOR_PRINT_COMMAND' => nil,
      'ORCHESTRATION_CONFIG' => @config_file, 'WORKRELAY_COMPAT_FIXTURE' => root,
      'WORKRELAY_FIXTURE_FAIL' => nil,
      'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => File::NULL,
      'GIT_ALLOW_PROTOCOL' => '' # Never allow real network access from Git.
    }

    producer_root = File.dirname(File.dirname(runner))
    assert(runner == File.join(producer_root, 'bin', 'orchestrator'), 'use the archived bin/orchestrator executable')
    consumer_root = File.realpath(File.join(SKILL, '..', '..'))
    assert(producer_root != consumer_root, 'supply a separate checkout of the standalone producer')
    producer_sha = run('git', '-C', producer_root, 'rev-parse', 'HEAD').strip
    assert(producer_sha == PRODUCER_REVISION, 'external producer is not the pinned standalone revision')
    run('git', '-C', producer_root, 'diff', '--quiet', 'HEAD', '--',
        'bin/orchestrator', 'orchestration', 'examples/orchestration.config.yml', 'skills/workrelay')

    @config = YAML.safe_load(File.read(File.join(producer_root, 'examples/orchestration.config.yml')))
    @config.fetch('workspace')['root'] = root
    @config['agents'] = { 'default' => 'codex', 'allowAutoStart' => ['codex'] }
    validation_commands(COMMAND)
    %w[worktrees prompts/templates logs docs orchestration].each do |directory|
      FileUtils.mkdir_p(File.join(root, directory))
    end
    File.write(File.join(root, 'prompts/templates/agent-task.md'), "# Task template\n")
    run('git', 'init', '-q', '-b', BASE, @repo)
    git(@repo, 'config', 'user.name', 'Test')
    git(@repo, 'config', 'user.email', 'test@example.invalid')
    git(@repo, 'remote', 'add', 'origin', "https://github.com/#{TARGET}.git")
    git(@repo, 'commit', '-qm', 'baseline', '--allow-empty')
    @base_sha = git(@repo, 'rev-parse', 'HEAD').strip

    run(@runner, 'orchestrate', REPO, TASK, BASE, '--skip-install', '--no-attach', '--no-inject', '--request', REQUEST)
    @session = File.join(root, 'logs', 'sessions', REPO, "codex-#{TASK}.json")
    session = JSON.parse(File.binread(@session))
    @worktree, @branch, prompt, log_dir, summary =
      session.values_at('worktreePath', 'branch', 'promptPath', 'logDir', 'summaryPath')
    assert(File.file?(File.join(@worktree, '.git')) && @worktree != @repo, 'producer did not create a linked Git worktree')
    git(@worktree, 'commit', '-qm', 'task revision', '--allow-empty')
    @sha = git(@worktree, 'rev-parse', 'HEAD').strip
    original_log = File.join(log_dir, 'original-agent.log')
    File.binwrite(original_log, "Existing pane output\r\n")
    @originals = snapshot(prompt, summary, original_log, @session)
  end

  def run(*args, status: 0, stdin: '', env: {})
    out, err, process = Open3.capture3(@env.merge(env), *args, chdir: @root, stdin_data: stdin)
    assert(process.exitstatus == status, "#{args.first} #{args[1]} expected exit #{status}, got #{process.exitstatus}: #{err}#{out}")
    out
  end

  def git(path, *args)
    run('git', '-C', path, *args)
  end

  def assert(condition, message)
    raise message unless condition
  end

  def snapshot(*paths)
    paths.to_h { |path| [path, File.binread(path)] }
  end

  def test(name)
    yield
    puts "PASS: #{name}"
  end

  def write_json(name, data)
    path = File.join(@root, "#{name}.json")
    File.write(path, JSON.generate(data))
    path
  end

  def cli(script, *args, **options)
    run(RbConfig.ruby, File.join(SKILL, 'scripts', script), *args, **options)
  end

  def prepare
    profile = JSON.parse(File.read(File.join(SKILL, 'assets/development.example.json')))
    profile['recordsDir'] = @records
    profile['workspace'] = { 'mode' => 'worktree', 'path' => @worktree }
    profile['verification'] = [{ 'method' => 'Inspect Git', 'outcome' => 'The expected task branch is active.' }]
    cli('intake.rb', '--task', TASK, '--profile', write_json('profile', profile),
        '--chat', '--record', '--target', TARGET, '--base', BASE, stdin: REQUEST)
    route = JSON.parse(cli('route.rb', '--intake', @intake, '--session', @session))
    assert(route['owner'] == 'registered-session' &&
           route.fetch('session').values_at('sessionPath', 'worktreePath', 'branch') == [@session, @worktree, @branch],
           'the current skill did not bind the original registered session')
    criteria = [{ id: CRITERION, kind: 'scope', required: true, method: 'Inspect checkout',
                  outcome: 'The configured check prints the worktree and its Git revision.', runnerCommand: COMMAND }]
    plan = JSON.parse(cli('verify.rb', 'plan', '--intake', @intake, '--criteria', write_json('criteria', criteria)))
    @plan_sha = plan.fetch('planSha256')
  end

  def validation_commands(*commands)
    @config.fetch('repos').fetch(REPO)['validate'] = commands.each_with_index.map do |command, idx|
      { 'name' => "configured-check-#{idx}", 'command' => command }
    end
    File.write(@config_file, @config.to_yaml)
  end

  def capture(id, *options, status: 0)
    run(@runner, 'validate-session', '--intake', @intake, '--criterion', CRITERION, '--evidence-run', id,
        *options, REPO, TASK, status: status)
  end

  def evidence(id, extension)
    File.join(@records, "#{TASK}.#{id}.#{CRITERION}.runner.#{extension}")
  end

  def reject_capture(id, *options, status:)
    capture(id, *options, status: status)
    assert(Dir.glob(File.join(@records, "#{TASK}.#{id}.*.runner.*")).empty?, "#{id} unexpectedly produced evidence")
  end

  def verify(id, run_id, status: 0, failed: false)
    checks = [
      { id: 'profile-1', status: 'pass', source: 'git', evidence: "Observed branch: #{@branch}" },
      { id: CRITERION, status: failed ? 'fail' : 'pass', source: 'runner', evidenceRun: id, evidence: 'Captured configured check.' }
    ]
    result = { planSha256: @plan_sha, revision: @sha, state: failed ? 'blocked' : 'completed',
               nextAction: failed ? 'Inspect the failed check.' : '', checks: checks }
    env, clock = VerificationTestClock.parameters(failed ? '2026-01-01T00:00:00Z' : '2026-01-01T00:00:01Z')
    run(RbConfig.ruby, *clock, File.join(SKILL, 'scripts/verify.rb'), 'record', '--intake', @intake, '--run', run_id,
        '--results', write_json('results', result), status: status, env: env)
  end

  def remote(pr_sha)
    repo = "repos/#{TARGET}"
    owner = TARGET.split('/').first
    repository = { full_name: TARGET }
    ref = ->(name, sha) { { ref: "refs/heads/#{name}", object: { type: 'commit', sha: sha } } }
    pr = { number: 42, html_url: PR_URL, state: 'open', draft: false,
           base: { ref: BASE, repo: repository }, head: { ref: @branch, repo: repository, sha: pr_sha } }
    write_json('github', {
      repo => repository.merge(permissions: { push: true }),
      "#{repo}/git/ref/heads/#{BASE}" => ref.call(BASE, @base_sha),
      "#{repo}/git/ref/heads/#{@branch}" => ref.call(@branch, @sha),
      [*%w[--paginate --slurp --method GET], "#{repo}/pulls", '-f', 'state=all', '-f', "head=#{owner}:#{@branch}",
       '-f', 'per_page=100'].join("\0") => [[pr]],
      "#{repo}/pulls/42" => pr
    })
  end

  def handoff(status: 0)
    JSON.parse(cli('handoff.rb', '--intake', @intake, '--run', 'reviewed',
                   '--checkout', @worktree, '--branch', @branch, status: status))
  end

  def exercise
    test('the current skill routes the existing standalone session') { prepare }
    test('dry-run cannot create runner evidence') { reject_capture('preview', '--dry-run', status: 64) }
    test('a dirty worktree cannot create runner evidence') do
      dirty = File.join(@worktree, 'untracked-fixture')
      File.write(dirty, 'local work')
      reject_capture('dirty', status: 76)
    ensure
      File.unlink(dirty)
    end
    test('a line inside a multiline configured command cannot create evidence') do
      validation_commands("#{COMMAND}\ntrue")
      reject_capture('partial', status: 76)
    ensure
      validation_commands(COMMAND)
    end
    test('a successful selected command cannot certify a failed suite') do
      validation_commands(COMMAND, 'cat >/dev/null', 'false')
      reject_capture('suite-failed', status: 1)
    ensure
      validation_commands(COMMAND)
    end
    test('a selected command failure records its real nonzero exit') do
      @env['WORKRELAY_FIXTURE_FAIL'] = '1'
      capture('nonzero', status: 1)
      assert(JSON.parse(File.binread(evidence('nonzero', 'json'))).fetch('exitCode') == 1, 'runner lost the selected command exit status')
    ensure
      @env['WORKRELAY_FIXTURE_FAIL'] = nil
    end
    test('a failing runner receipt reaches only the existing owner after the log is revalidated') do
      verify('nonzero', 'failed-check', failed: true)
      args = ['feedback.rb', '--intake', @intake, '--revision', @sha, '--run', 'failed-check', '--access', 'allowed']
      path = File.join(@records, "#{TASK}.repair@1.json")
      log_path = evidence('nonzero', 'log')
      raw = File.binread(log_path)
      File.binwrite(log_path, raw + "changed\n")
      cli(*args, status: 64)
      assert(!File.exist?(path), 'changed log allocated a repair')
      File.binwrite(log_path, raw)
      out = cli(*args)
      assert(JSON.parse(out)['action'] == 'repair' && !out.include?(@root) && !out.include?(COMMAND), 'invalid repair response')
      packet = JSON.parse(File.binread(path))
      failure = packet.fetch('failures').fetch(0)
      assert(packet['owner'] == 'registered-session' && !failure.key?('runnerCommand') &&
             failure.values_at('id', 'status', 'evidenceRun', 'runnerReceiptSha256') ==
             [CRITERION, 'fail', 'nonzero', Digest::SHA256.file(evidence('nonzero', 'json')).hexdigest],
             'the repair lost the original owner or failed evidence')
    end
    test('the standalone producer binds real worktree output to its receipt') do
      out = capture('real')
      assert(!out.include?(@root) && !out.include?(COMMAND), 'public runner output includes private data')
      log = File.binread(evidence('real', 'log'))
      receipt = JSON.parse(File.binread(evidence('real', 'json')))
      assert(log == "#{@worktree}\n#{@sha}\n", 'runner did not capture output from the registered checkout')
      assert(receipt.values_at('revision', 'planSha256', 'criterion', 'command', 'exitCode', 'logSha256') ==
             [@sha, @plan_sha, CRITERION, COMMAND, 0, Digest::SHA256.hexdigest(log)], 'receipt does not bind the command and raw log')
    end
    test('the current verifier rejects a changed standalone raw log') do
      log_path = evidence('real', 'log')
      raw = File.binread(log_path)
      File.binwrite(log_path, raw + "changed\n")
      verify('real', 'tampered', status: 64)
      assert(!File.exist?(File.join(@records, "#{TASK}.tampered.verification.json")), 'tampering yielded a verification record')
    ensure
      File.binwrite(log_path, raw)
    end
    test('the current verifier consumes the original standalone receipt and log') do
      logs = Dir.glob(File.join(@root, 'logs', '**', '*')).select { |path| File.file?(path) }
      @originals = snapshot(*logs, evidence('real', 'log'), evidence('real', 'json')).merge(@originals)
      result = JSON.parse(verify('real', 'reviewed'))
      assert(result['state'] == 'completed', 'verified run not completed')
      response = cli('feedback.rb', '--intake', @intake, '--revision', @sha, '--run', 'reviewed', '--access', 'allowed')
      assert(JSON.parse(response)['action'] == 'handoff_ready', 'fresh runner evidence did not qualify for handoff')
      recorded = JSON.parse(File.binread(File.join(@records, "#{TASK}.reviewed.verification.json")))
      observation = recorded.fetch('checks').find { |check| check['id'] == CRITERION }
      assert(observation.fetch('runnerReceiptSha256') == Digest::SHA256.file(evidence('real', 'json')).hexdigest,
             'verification did not retain the exact producer receipt digest')
    end
    test('an open PR at another SHA cannot use the verified runner evidence') do
      remote(@base_sha)
      assert(handoff(status: 1) == { 'status' => 'head_changed' }, 'handoff accepted an unverified PR SHA')
      assert(!File.exist?(File.join(@records, "#{TASK}.reviewed.handoff.json")), 'SHA mismatch left a handoff receipt')
    end
    test('the verified SHA hands off read-only to the matching open PR') do
      remote(@sha)
      assert(handoff == { 'status' => 'handed_off', 'target' => TARGET, 'base' => BASE,
                          'branch' => @branch, 'verifiedHead' => @sha, 'prUrl' => PR_URL },
             'handoff did not identify the verified open PR')
      receipt = JSON.parse(File.binread(File.join(@records, "#{TASK}.reviewed.handoff.json")))
      assert(receipt.values_at('run', 'verifiedHead', 'prUrl') == ['reviewed', @sha, PR_URL], 'handoff receipt lost the verified run or PR')
    end
    test('an unsupported required runner revision cannot strand the existing verified task') do
      criteria = JSON.parse(File.read(File.join(@root, 'criteria.json')))
      criteria.first['method'] = 'Inspect checkout and compare captured hashes'
      change = write_json('change', { previousPlanSha256: @plan_sha, summary: 'Check hashes too',
                                     reason: 'Requested review', criteria: criteria })
      flags = ['--intake', @intake, '--change', change]
      preview = JSON.parse(cli('verify.rb', 'propose', *flags))
      assert(preview.fetch('runnerWarning').include?('archived runner'), 'missing producer compatibility warning')
      cli('verify.rb', 'revise', *flags, '--approve-change', preview.fetch('proposalSha256'),
          '--approval-ref', 'compat-review', status: 64)
      current = JSON.parse(cli('verify.rb', 'current', '--intake', @intake))
      assert(current['planSha256'] == @plan_sha && handoff['status'] == 'handed_off', 'original plan no longer usable')
    end
    test('the original prompt, session, logs and runner receipt retain their bytes') do
      assert(snapshot(*@originals.keys) == @originals, 'the original registered artifacts were overwritten')
    end
  end
end

unless ARGV.size == 1 && File.file?(ARGV.first) && File.executable?(ARGV.first)
  abort 'Usage: ruby tests/workrelay/compat/test-runner-evidence.rb /path/to/standalone-checkout/bin/orchestrator'
end

Dir.mktmpdir('workrelay-external-compat-') do |tmp|
  workspace = File.join(File.realpath(tmp), 'work space')
  Dir.mkdir(workspace, 0o700)
  RunnerEvidenceCompatibilityTest.new(workspace, File.realpath(ARGV.first)).exercise
end
