# frozen_string_literal: true

require 'digest'
require 'fileutils'
require 'json'
require 'open3'
require 'rbconfig'
require 'tmpdir'
require 'yaml'

# Exercise the copied skill outside a Git checkout, with disposable Git
# worktrees only when explicitly testing integration with a registered session.
class ExecutionRoutingTest
  ROOT = File.expand_path('..', __dir__)
  REPO = 'example-web'
  TASK = 'feature-summary'
  BRANCH = 'feature/summary'
  AGENT = 'opencode'
  REQUEST = 'Private request; preserve this wording exactly.'
  LEGACY_PROMPT = 'Private implementation-only prompt. No integration or publication.'
  LEGACY_SUMMARY = 'Private synthesized progress (not the raw terminal log).'

  def initialize(root)
    @root = root
    @inbox = File.join(root, 'non-Git inbox')
    @records = File.join(root, 'private receipts')
    @skill = File.join(root, 'copied skill')
    @profile = File.join(root, 'profile.json')
    @trap = File.join(root, 'unexpected-tools.log')
    @bin = File.join(root, 'fixture bin')
    @plugin = File.join(root, 'installed pstack')
    @manifest = File.join(@plugin, '.codex-plugin', 'plugin.json')
    @playbook = File.join(@plugin, 'skills', 'tdd', 'SKILL.md')
    [@records, @inbox, @bin, File.dirname(@manifest), File.dirname(@playbook)].each { |path| FileUtils.mkdir_p(path) }
    FileUtils.cp_r(File.join(ROOT, 'skills', 'workrelay'), @skill)
    File.write(File.join(@inbox, 'request.txt'), "#{REQUEST}\n")
    write_json(@manifest, 'name' => 'pstack', 'version' => '0.9.160', 'skills' => './skills/',
                          'hooks' => './hooks/codex-hooks.json')
    File.write(@playbook, "---\nname: tdd\ndescription: Deterministic fixture\n---\nRun regression red then green.\n")
    # A real installed manifest may contain hooks. These fixture tools and
    # hook command would leave an observable trace if route invokes them.
    hook = File.join(@plugin, 'hooks', 'codex-hooks.json')
    FileUtils.mkdir_p(File.dirname(hook))
    write_json(hook, 'hooks' => { 'SessionStart' => [{ 'hooks' => [{ 'type' => 'command', 'command' => "touch #{@trap}" }] }] })
    %w[git omx tmux pstack codex opencode gh curl].each do |name|
      path = File.join(@bin, name)
      File.write(path, "#!/bin/sh\nprintf '%s\\n' #{name} >> \"$ROUTING_TRAP\"\nexit 97\n")
      File.chmod(0o700, path)
    end
    @fixture_env = {
      'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => File::NULL, 'GIT_ALLOW_PROTOCOL' => ''
    }
    @env = @fixture_env.merge('PATH' => "#{@bin}:#{ENV.fetch('PATH')}", 'ROUTING_TRAP' => @trap)
  end

  def assert(condition, message)
    raise message unless condition
  end

  def write_json(path, data)
    File.open(path, 'w', 0o600) { |file| file.puts JSON.generate(data) }
  end

  def read_json(path)
    JSON.parse(File.read(path))
  end

  def call_cli(name, *args, registered: false)
    env = @env.dup
    env['PATH'] = "#{@git_bin}:#{env.fetch('PATH')}" if registered
    Open3.capture3(env, RbConfig.ruby, File.join(@skill, 'scripts', name), *args, chdir: @inbox)
  end

  def intake(task, workspace: @inbox, mode: 'directory', method: nil)
    data = {
      'schemaVersion' => 1, 'id' => 'test-profile', 'version' => '1.0.0', 'sources' => ['file'],
      'workspace' => { 'mode' => mode, 'path' => workspace }, 'recordsDir' => @records,
      'roles' => { 'implementer' => 'writer', 'verifier' => 'reviewer' },
      'verification' => [{ 'method' => 'Check bytes', 'outcome' => 'Original is unchanged' }]
    }
    data['implementationMethod'] = method if method
    write_json(@profile, data)
    out, err, code = call_cli('intake.rb', '--profile', @profile, '--task', task, '--file', 'request.txt', '--record')
    assert(code.success?, "Cannot prepare intake: #{err}")
    assert(JSON.parse(out).fetch('task') == task, 'Intake did not bind the fixture task')
    File.join(@records, "#{task}.intake.json")
  end

  def execution(task)
    File.join(@records, "#{task}.execution.json")
  end

  def binding_sha(path)
    script = File.join(@skill, 'scripts', 'lib', 'execution_binding.rb')
    code = 'puts WorkRelayBinding.validated_sha(WorkRelayVerify.intake_snapshot(ARGV.fetch(0)))'
    Open3.capture3(@env, RbConfig.ruby, '-r', script, '-e', code, path, chdir: @inbox)
  end

  def assert_binding_sha(path, task)
    out, err, status = binding_sha(path)
    assert(status.success?, "Execution binding unavailable: #{err}")
    assert(out.chomp == Digest::SHA256.file(execution(task)).hexdigest, 'Wrong execution binding digest')
  end

  def pstack
    ['--pstack-root', @plugin, '--skill', 'tdd']
  end

  def route(path, *args, registered: false)
    out, err, code = call_cli('route.rb', '--intake', path, *args, registered: registered)
    assert(code.success?, "Expected route success, got #{code.exitstatus}: #{err}")
    JSON.parse(out)
  end

  def refuse(path, *args, registered: false)
    out, err, code = call_cli('route.rb', '--intake', path, *args, registered: registered)
    assert(!code.success?, 'Unexpected route success')
    assert(!err.empty?, 'Missing actionable failure diagnostic')
    assert(!out.include?('"status":"ready"'), 'Failed invocation reported a successful route')
    err
  end

  def test(name)
    yield
    assert(!File.exist?(@trap), "Routing attempted to invoke an unselected tool: #{File.read(@trap) if File.exist?(@trap)}")
    puts "PASS: #{name}"
  end

  def git(*args)
    out, err, code = Open3.capture3(@fixture_env, 'git', *args, chdir: @root)
    assert(code.success?, "Git fixture setup failed: #{err}")
    out
  end

  # Use genuine Git registration, custom configured artifact roots, and the
  # v1 metadata serializer used by start-session.sh (no tmux needed in CI).
  def make_session
    require File.join(ROOT, 'orchestration', 'lib', 'session-registry')
    @legacy = File.join(@root, 'existing legacy workspace')
    @checkout = File.join(@legacy, 'isolated checkouts', REPO, TASK)
    repo = File.join(@legacy, REPO)
    pdir = File.join(@legacy, 'saved instructions', REPO)
    ldir = File.join(@legacy, 'progress', '2025-01-01', REPO)
    sdir = File.join(@legacy, 'progress', 'sessions', REPO)
    @prompt = File.join(pdir, "#{TASK}.md")
    @summary = File.join(ldir, "#{AGENT}-#{TASK}.summary.md")
    @session = File.join(sdir, "#{AGENT}-#{TASK}.json")
    config = File.join(@legacy, 'orchestration.config.yml')
    [pdir, ldir, sdir, File.dirname(@checkout), File.join(@legacy, 'docs'),
     File.join(@legacy, 'orchestration')].each { |path| FileUtils.mkdir_p(path) }
    git('init', '-q', '-b', 'main', repo)
    git('-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
        'commit', '-qm', 'baseline', '--allow-empty')
    git('-C', repo, 'worktree', 'add', '-qb', BRANCH, @checkout, 'main')
    data = YAML.safe_load(File.read(File.join(ROOT, 'examples', 'orchestration.config.yml')))
    data.fetch('workspace').merge!(
      'root' => @legacy, 'worktreesDir' => 'isolated checkouts', 'promptsDir' => 'saved instructions',
      'logsDir' => 'progress', 'sessionsDir' => 'progress/sessions'
    )
    data.fetch('context')['allowedSources'] = ['saved instructions', 'docs', 'progress/**/*.summary.md']
    File.write(config, data.to_yaml)
    File.write(@prompt, "#{LEGACY_PROMPT}\n\n## Automated request / 자동 요청\n\n- Branch: `#{BRANCH}`\n\n### User request / 사용자 요청\n\n#{REQUEST}\n")
    File.write(@summary, LEGACY_SUMMARY)
    OrchestrationSessionRegistry.write(
      path: @session, config_path: config, repo: REPO, task_slug: TASK, agent: AGENT, base_branch: 'main',
      branch: BRANCH, repo_path: repo, worktree_path: @checkout, prompt_path: @prompt,
      context_path: File.join(pdir, "#{TASK}.context.md"), log_dir: ldir, summary_path: @summary,
      install_status: 'skipped by --skip-install', install_command: 'skipped',
      install_log_path: File.join(ldir, "#{AGENT}-#{TASK}.install.log"),
      tmux_session: "ai-#{REPO}-#{AGENT}-#{TASK}"
    )
    actual_git = ENV.fetch('PATH').split(File::PATH_SEPARATOR).map { |dir| File.join(dir, 'git') }
                    .find { |path| File.file?(path) && File.executable?(path) }
    assert(actual_git, 'Live git executable missing for registered worktree test')
    @git_bin = File.join(@root, 'genuine-git')
    Dir.mkdir(@git_bin)
    File.symlink(actual_git, File.join(@git_bin, 'git'))
    @registered_repo = repo
  end

  def local_tests
    test('a profile without a method routes to the current agent without invoking any tools') do
      result = route(intake('native-default'))
      assert(result.values_at('status', 'owner', 'method', 'integrationAuthority') ==
             %w[ready current-agent native none], 'Native route has wrong state, ownership or authority')
      assert(result['workspace'] == @inbox && result['session'].nil? && result['playbook'].nil?,
             'Native route should reuse the existing directory without other runtime dependencies')
    end

    test('an alpha-style intake without a recorded implementation method still routes natively') do
      path = intake('alpha-snapshot')
      alpha = read_json(path)
      alpha.delete('implementationMethod')
      alpha['skillVersion'] = '0.3.0'
      write_json(path, alpha)
      assert(route(path).fetch('method') == 'native', 'Alpha receipt could not resume with native method')
    end

    test('retrying the exact same execution binding does not replace its private record') do
      path = intake('native-idempotent', method: 'native')
      first = route(path)
      record = execution('native-idempotent')
      before = File.stat(record)
      assert((before.mode & 0o777) == 0o600, 'Execution binding is not private')
      seal = File.join(@records, 'native-idempotent.execution-seal.json')
      seal_before = File.stat(seal)
      assert((seal_before.mode & 0o777) == 0o600, 'Execution selection seal is not private')
      assert(route(path) == first && File.stat(record).ino == before.ino && File.stat(seal).ino == seal_before.ino,
             'Retry changed or replaced the binding')
    end

    test('a legacy binding must be explicitly routed before it can authorize completion') do
      path = intake('legacy-execution-binding')
      script = File.join(@skill, 'scripts', 'route.rb')
      code = 'puts JSON.generate(WorkRelayRoute.binding({}, WorkRelayVerify.intake_snapshot(ARGV.fetch(0))))'
      output, err, status = Open3.capture3(@env, RbConfig.ruby, '-r', script, '-e', code, path, chdir: @inbox)
      assert(status.success?, "Could not prepare legacy binding: #{err}")
      record = execution('legacy-execution-binding')
      File.open(record, 'wb', 0o600) { |f| f.write(output) }
      previous = Dir.children(@records).sort
      assert(!binding_sha(path).last.success?, 'A legacy record was silently adopted')
      assert(Dir.children(@records).sort == previous, 'Read-only validation wrote records')
      route(path)
      assert_binding_sha(path, 'legacy-execution-binding')
      assert(File.binread(record) == output, 'Explicit binding adoption changed legacy bytes')
    end

    test('strict validation preserves a deliberate method override') do
      path = intake('sealed-override', method: 'pstack')
      route(path, '--method', 'native')
      assert_binding_sha(path, 'sealed-override')
    end

    test('a sealed binding cannot be reused with a different recorded method') do
      path = intake('changed-sealed-method')
      route(path, '--method', 'pstack', *pstack)
      record = execution('changed-sealed-method')
      selected = read_json(record)
      write_json(record, selected.merge('method' => 'native', 'playbook' => nil))
      assert(!binding_sha(path).last.success?, 'A different route replaced the frozen selection')
      refuse(path)
    end

    test('read-only validation must find the original canonical workspace') do
      workspace = File.join(@root, 'temporary original workspace')
      Dir.mkdir(workspace)
      path = intake('deleted-workspace', workspace: workspace)
      route(path)
      Dir.rmdir(workspace)
      assert(!binding_sha(path).last.success?, 'Missing workspace was accepted')
      File.symlink(@inbox, workspace)
      assert(!binding_sha(path).last.success?, 'An alternate workspace was accepted')
    end

    test('profile-selected pstack resolves the exact skill and keeps the current agent as owner') do
      result = route(intake('plugin-from-profile', method: 'pstack'), *pstack)
      assert(result.values_at('status', 'method', 'owner', 'integrationAuthority') ==
             %w[ready pstack current-agent none], 'Pstack granted power or launched another owner')
      info = result.fetch('playbook')
      assert(info.values_at('path', 'version', 'sha256') == [@playbook, '0.9.160', Digest::SHA256.file(@playbook).hexdigest],
             'Routing did not pin the exact pstack version and skill bytes')
      assert(!JSON.generate(result).include?('Run regression red then green'), 'Raw skill copied into route output')
    end

    test('an explicit choice overrides the profile only before the binding exists') do
      path = intake('method-change', method: 'pstack')
      first = route(path, '--method', 'native')
      raw = File.binread(execution('method-change'))
      assert(first.fetch('method') == 'native', 'First explicit choice did not override profile')
      refuse(path, '--method', 'pstack', *pstack)
      assert(File.binread(execution('method-change')) == raw, 'Conflicting method overwrote previous choice')
    end

    test('an unavailable pstack does not fall back or persist an execution binding') do
      path = intake('missing-plugin', method: 'pstack')
      error = refuse(path, '--pstack-root', File.join(@root, 'missing'), '--skill', 'tdd')
      assert(error.match?(/pstack|playbook|plugin/i), 'Missing selection should identify pstack availability')
      assert(!File.exist?(execution('missing-plugin')), 'Unavailable plugin persisted a misleading binding')
    end

    test('an unapproved pstack entrypoint cannot be selected') do
      path = intake('unsupported-playbook', method: 'pstack')
      refuse(path, '--pstack-root', @plugin, '--skill', 'poteto-mode')
      assert(!File.exist?(execution('unsupported-playbook')), 'Unsupported entrypoint persisted a binding')
    end

    test('changing the chosen pstack skill bytes blocks reuse of the existing binding') do
      path = intake('drifting-playbook', method: 'pstack')
      route(path, *pstack)
      binding = execution('drifting-playbook')
      original_binding = File.binread(binding)
      original_skill = File.binread(@playbook)
      begin
        File.binwrite(@playbook, original_skill + "\nNew instruction.\n")
        refuse(path, *pstack)
        assert(!binding_sha(path).last.success?, 'Read-only validation accepted changed plugin content')
        assert(File.binread(binding) == original_binding, 'Changed plugin content overwrote binding')
      ensure
        File.binwrite(@playbook, original_skill)
      end
    end

    test('pstack-specific flags are forbidden with native execution') do
      path = intake('native-with-plugin')
      refuse(path, '--method', 'native', *pstack)
      assert(!File.exist?(execution('native-with-plugin')), 'Contradictory flags persisted a binding')
    end

    test('a mismatched manifest identity cannot masquerade as pstack') do
      path = intake('wrong-plugin', method: 'pstack')
      raw = File.binread(@manifest)
      begin
        write_json(@manifest, 'name' => 'other-plugin', 'version' => '0.9.160')
        refuse(path, *pstack)
        assert(!File.exist?(execution('wrong-plugin')), 'Different plugin could create pstack binding')
      ensure
        File.binwrite(@manifest, raw)
      end
    end
  end

  def registered_tests
    make_session
    path = intake(TASK, workspace: @checkout, mode: 'worktree', method: 'pstack')

    test('selected pstack uses the existing registered session as its sole implementation owner') do
      result = route(path, *pstack, '--session', @session, registered: true)
      assert(result.values_at('status', 'owner', 'method', 'integrationAuthority') ==
             %w[ready registered-session pstack none], 'Registered route has wrong state, ownership or authority')
      assert(result['workspace'] == @checkout && result.dig('session', 'branch') == BRANCH,
             'Route did not bind the original checked-out branch')
      assert(result.dig('session', 'promptPath') == @prompt &&
             result.dig('session', 'summaryPath') == @summary, 'Route did not reuse original artifacts')
      assert_binding_sha(path, TASK)
      public_text = JSON.generate(result) + File.binread(execution(TASK))
      [REQUEST, LEGACY_PROMPT, LEGACY_SUMMARY].each do |raw|
        assert(!public_text.include?(raw), 'Private request, prompt or summary was copied')
      end
    end

    test('routing again leaves the worktree registration, original prompt and summary untouched') do
      originals = [@prompt, @summary, @session].to_h { |file| [file, [File.stat(file).ino, File.binread(file)]] }
      worktrees = git('-C', @registered_repo, 'worktree', 'list', '--porcelain')
      route(path, *pstack, '--session', @session, registered: true)
      originals.each do |name, (inode, bytes)|
        assert([File.stat(name).ino, File.binread(name)] == [inode, bytes], 'Existing artifact was modified or replaced')
      end
      assert(git('-C', @registered_repo, 'worktree', 'list', '--porcelain') == worktrees,
             'Routing created another worktree or changed the registration')
    end

    test('a bound registered task cannot be retried as a different owner') do
      bytes = File.binread(execution(TASK))
      refuse(path, *pstack)
      assert(File.binread(execution(TASK)) == bytes, 'Refused owner change mutated the binding')
    end

    test('a checked-out branch other than the recorded branch invalidates the registration') do
      git('-C', @checkout, 'switch', '-qc', 'feature/wrong')
      begin
        refuse(path, *pstack, '--session', @session, registered: true)
        assert(!binding_sha(path).last.success?, 'Read-only validation accepted a different session branch')
      ensure
        git('-C', @checkout, 'switch', '-q', BRANCH)
      end
    end

    test('a registered prompt for a different request cannot resume as this task') do
      original = File.binread(@prompt)
      begin
        File.binwrite(@prompt, original.sub(REQUEST, 'Different fixture request.'))
        refuse(path, *pstack, '--session', @session, registered: true)
      ensure
        File.binwrite(@prompt, original)
      end
    end

    test('changing the bound prompt preamble without changing the request still blocks reuse') do
      original = File.binread(@prompt)
      binding = File.binread(execution(TASK))
      changed = original.sub(LEGACY_PROMPT, 'Different implementation instructions.')
      begin
        File.binwrite(@prompt, changed)
        refuse(path, *pstack, '--session', @session, registered: true)
        assert(!binding_sha(path).last.success?, 'Read-only validation accepted changed registered prompt bytes')
        assert(File.binread(@prompt) == changed, 'Refused reuse changed the existing prompt')
        assert(File.binread(execution(TASK)) == binding, 'Refused reuse replaced the original route')
      ensure
        File.binwrite(@prompt, original)
      end
    end

    test('metadata of an unrelated task cannot be attached to the intake') do
      unrelated = intake('unrelated', workspace: @checkout, mode: 'worktree')
      refuse(unrelated, '--session', @session, registered: true)
      assert(!File.exist?(execution('unrelated')), 'Unrelated metadata bound a different task')
    end
  end

  def run
    local_tests
    registered_tests
    puts 'Execution routing tests passed'
  end
end

Dir.mktmpdir('workrelay-routing-') { |root| ExecutionRoutingTest.new(File.realpath(root)).run }
