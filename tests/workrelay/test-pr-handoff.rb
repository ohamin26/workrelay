# frozen_string_literal: true

require 'fileutils'
require 'json'
require 'open3'
require 'rbconfig'
require 'tmpdir'
require 'yaml'
require_relative 'test-support/verification-clock'

# Run the distributed skill from an issue-less non-Git inbox, using real local
# Git and the intake/verification CLIs. Only the GitHub API is simulated.
class PullRequestHandoffTest
  SKILL = File.expand_path('../../skills/workrelay', __dir__)
  TARGET = 'example-org/submission'
  BASE = 'docs/reviewed'
  BRANCH = 'feature/report'
  TASK = 'review-report'
  RUN = 'full-review'
  PR_URL = "https://github.com/#{TARGET}/pull/42"
  PRIVATE = '/private/report logs/reviewer@example.invalid.txt'
  BODY = "Reviewed public PR body.\n"
  TITLE = 'Deliver reviewed report'
  FIRST_OBSERVATION = '2026-12-08T00:00:00Z'
  SECOND_OBSERVATION = '2026-12-08T00:00:01Z'
  THIRD_OBSERVATION = '2026-12-08T00:00:02Z'

  GH = <<~'MOCK'
    require 'json'
    fixture = ENV.fetch('HANDOFF_FIXTURE')
    config = JSON.parse(File.read(File.join(fixture, 'remote.json')))
    prs_path = File.join(fixture, 'pulls.json')
    pulls = JSON.parse(File.read(prs_path))
    args = ARGV
    endpoint = args.find { |arg| arg.start_with?('repos/') }
    method = (args[args.index('--method') + 1] if args.include?('--method')) || 'GET'
    File.open(File.join(fixture, 'requests.log'), 'a') { |log| log.puts("#{method} #{endpoint}") }

    def response(payload)
      puts JSON.generate(payload)
      exit 0
    end

    def deny(message)
      warn message
      exit 1
    end

    abort 'Unexpected gh command' unless args.shift == 'api' && args.each_cons(2).include?(%w[--hostname github.com])
    deny('gh: Not authorized (HTTP 403)') if config['apiDenied']
    repo = "repos/#{config.fetch('target')}"
    drift = config['localDrift']
    if method == 'GET' && drift && endpoint == "#{repo}/#{drift.fetch('endpoint')}"
      path = drift.fetch('path')
      if drift.key?('runChange')
        run = JSON.parse(File.binread(path))
        run['nextAction'] = drift.fetch('runChange')
        File.binwrite(path, JSON.generate(run) + "\n")
      else
        File.open(path, 'ab') { |file| file.write("\n") }
      end
    end
    if method == 'GET'
      case endpoint
      when repo
        response(config.fetch('repository'))
      when "#{repo}/pulls"
        abort 'Missing complete pagination' unless args.include?('--paginate') && args.include?('--slurp')
        wanted = args.each_cons(2).select { |flag, _| flag == '-f' }.map(&:last)
        query = wanted.map { |opt| opt.split('=', 2) }.to_h
        abort 'Expected exact head in all-state lookup' unless query['state'] == 'all' && query['head'].start_with?("#{config['target'].split('/').first}:")
        head = query.fetch('head').split(':', 2).last
        matches = pulls.select do |pr|
          pr.dig('head', 'ref') == head && (!query['base'] || pr.dig('base', 'ref') == query['base'])
        end
        response([[], matches])
      when "#{repo}/pulls/42"
        pr = config.fetch('finalPRDetail') { pulls.find { |item| item['number'] == 42 } }
        pr ? response(pr) : deny('gh: Not Found (HTTP 404)')
      else
        prefix = "#{repo}/git/ref/heads/"
        if endpoint.to_s.start_with?(prefix)
          branch = endpoint.delete_prefix(prefix)
          sha = config.fetch('refs')[branch]
          deny('gh: Not Found (HTTP 404)') unless sha
          response('ref' => "refs/heads/#{branch}", 'object' => { 'type' => 'commit', 'sha' => sha })
        end
      end
    elsif method == 'POST' && endpoint == "#{repo}/pulls"
      abort 'Expected JSON request' unless args.each_cons(2).include?(%w[--input -])
      body = JSON.parse($stdin.read)
      abort 'Unexpected title/body' unless body.values_at('title', 'body') == [config['title'], config['body']]
      abort 'Duplicate remote PR mutation' unless pulls.empty?
      pr = config.fetch('prTemplate')
      abort 'Wrong base/head sent' unless body.values_at('base', 'head') == [pr.dig('base', 'ref'), pr.dig('head', 'ref')]
      pulls.push(pr)
      File.write(prs_path, JSON.generate(pulls))
      deny('gh: transport disconnected after creation') if config['lostResponse']
      response(pr)
    end
    abort "Unexpected fixture endpoint: #{method} #{endpoint}"
  MOCK

  def initialize(root)
    @root = root
    @inbox = File.join(root, 'inbox no git')
    @repo = File.join(root, 'submission checkout')
    @records = File.join(root, 'private records')
    @bin = File.join(root, 'bin')
    @skill = File.join(root, 'copied skill')
    @profile = File.join(root, 'profile.json')
    @criteria = File.join(root, 'criteria.json')
    @submission = File.join(root, 'reviewed.md')
    @intake = File.join(@records, "#{TASK}.intake.json")
    @body = File.join(root, 'public-draft.md')
    [@inbox, @records, @bin].each { |path| Dir.mkdir(path, 0o700) }
    FileUtils.cp_r(SKILL, @skill)
    File.write(File.join(@inbox, 'report.md'), "Document to review.\n")
    File.write(@body, BODY)
    File.write(File.join(@bin, 'gh'), "#!#{RbConfig.ruby}\n#{GH}")
    File.chmod(0o700, File.join(@bin, 'gh'))
    @env = {
      'PATH' => "#{@bin}#{File::PATH_SEPARATOR}#{ENV.fetch('PATH')}",
      'HANDOFF_FIXTURE' => root,
      'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => File::NULL,
      'GIT_ALLOW_PROTOCOL' => '' # No accidental real network access by Git.
    }
    git_init
    prepare_verified_task
  end

  def git_init
    capture_git('init', '-q', '-b', 'main', @repo, chdir: @root)
    git('config', 'user.name', 'Test')
    git('config', 'user.email', 'test@example.invalid')
    git('remote', 'add', 'origin', "https://github.com/#{TARGET}.git")
    git('commit', '-qm', 'baseline', '--allow-empty')
    @base_sha = git('rev-parse', 'HEAD').strip
    git('switch', '-qc', BRANCH)
    File.write(File.join(@repo, 'report.md'), "A private file was reviewed.\n")
    git('add', 'report.md')
    git('commit', '-qm', 'verified')
    @sha = git('rev-parse', 'HEAD').strip
  end

  def capture_git(*args, chdir:)
    output, stderr, status = Open3.capture3(@env, 'git', *args, chdir: chdir)
    assert(status.success?, "Git fixture failed: #{stderr}")
    output
  end

  def git(*args)
    capture_git(*args, chdir: @repo)
  end

  def assert(condition, message)
    raise message unless condition
  end

  def json_write(path, payload)
    File.open(path, 'w', 0o600) { |file| file.puts JSON.generate(payload) }
  end

  def json_read(path)
    JSON.parse(File.read(path))
  end

  def cli(script, *args, observed_at: nil)
    clock_env, clock_args = VerificationTestClock.parameters(observed_at)
    Open3.capture3(@env.merge(clock_env), RbConfig.ruby, *clock_args,
                   File.join(@skill, 'scripts', script), *args, chdir: @inbox)
  end

  def prepare(*args, **kwargs)
    stdout, stderr, status = cli(*args, **kwargs)
    assert(status.success?, "Cannot prepare fixture (#{args.first}): #{stderr}")
    JSON.parse(stdout)
  end

  def prepare_verified_task
    intake(TASK)
    prepare('route.rb', '--intake', @intake)
    json_write(@criteria, [{
      'id' => 'input-unchanged', 'kind' => 'scope', 'required' => true,
      'method' => 'Compare file bytes', 'outcome' => 'Source file stays unchanged'
    }])
    @plan = prepare('verify.rb', 'plan', '--intake', @intake, '--criteria', @criteria).fetch('planSha256')
    verify(RUN)
  end

  def intake(task, selected: true, workspace: { 'mode' => 'directory', 'path' => @inbox })
    json_write(@profile, {
      'schemaVersion' => 1, 'id' => 'test-profile', 'version' => '1.0.0', 'sources' => ['file'],
      'workspace' => workspace, 'recordsDir' => @records,
      'roles' => { 'implementer' => 'author', 'verifier' => 'reviewer' },
      'defaults' => { 'target' => TARGET, 'base' => BASE },
      'verification' => [{ 'method' => 'Read report', 'outcome' => 'Report discusses observed results' }]
    })
    args = ['intake.rb', '--profile', @profile, '--task', task, '--file', 'report.md', '--record']
    args += ['--target', TARGET, '--base', BASE] if selected
    prepare(*args)
    File.join(@records, "#{task}.intake.json")
  end

  def verify(run, revision: @sha, state: 'completed', intake: @intake, plan: @plan,
             observed_at: FIRST_OBSERVATION, check_status: state == 'completed' ? 'pass' : 'unverified')
    checks = %w[profile-1 input-unchanged].map { |id| { 'id' => id, 'status' => 'pass', 'evidence' => PRIVATE } }
    checks.first['status'] = check_status
    if check_status == 'unverified'
      checks.first.delete('evidence')
      checks.first['reason'] = PRIVATE
    end
    json_write(@submission, {
      'planSha256' => plan, 'revision' => revision, 'state' => state,
      'nextAction' => state == 'completed' ? '' : PRIVATE, 'checks' => checks
    })
    prepare('verify.rb', 'record', '--intake', intake, '--run', run, '--results', @submission, observed_at: observed_at)
  end

  def with_verification(run, **kwargs)
    verify(run, **kwargs)
    begin
      yield
    ensure
      File.unlink(verify_path(run))
    end
  end

  def with_legacy_verification(run)
    path = verify_path(run)
    original = File.binread(path)
    begin
      json_write(path, JSON.parse(original).reject { |field, _| field == 'priorRunCount' })
      yield
    ensure
      File.binwrite(path, original)
    end
  end

  def verify_path(run)
    File.join(@records, "#{TASK}.#{run}.verification.json")
  end

  def handoff_path(run = RUN)
    File.join(@records, "#{TASK}.#{run}.handoff.json")
  end

  def pin_path
    File.join(@records, "#{TASK}.handoff-pin.json")
  end

  def pr
    {
      'number' => 42, 'html_url' => PR_URL, 'state' => 'open', 'draft' => false,
      'base' => { 'ref' => BASE, 'repo' => { 'full_name' => TARGET } },
      'head' => { 'ref' => BRANCH, 'repo' => { 'full_name' => TARGET }, 'sha' => @sha }
    }
  end

  def fake_remote(pulls: [], push_access: true, refs: { BASE => @base_sha, BRANCH => @sha }, **opts)
    @remote = {
      'target' => TARGET, 'repository' => { 'full_name' => TARGET, 'permissions' => { 'push' => push_access } },
      'refs' => refs, 'title' => TITLE, 'body' => BODY, 'prTemplate' => pr
    }.merge(opts.transform_keys(&:to_s))
    json_write(File.join(@root, 'remote.json'), @remote)
    json_write(File.join(@root, 'pulls.json'), pulls)
  end

  def requests
    File.readlines(File.join(@root, 'requests.log'), chomp: true)
  rescue Errno::ENOENT
    []
  end

  def posts
    requests.count { |request| request.start_with?('POST ') }
  end

  def cli_handoff(*args, run: RUN, branch: BRANCH, intake: @intake, checkout: @repo)
    stdout, stderr, status = cli('handoff.rb', '--intake', intake, '--run', run, '--checkout', checkout,
                                 '--branch', branch, *args)
    [stdout, stderr].each do |channel|
      [PRIVATE, @root, @records, @inbox].each do |private_value|
        assert(!channel.include?(private_value), 'handoff output leaked private data')
      end
    end
    [stdout, stderr, status]
  end

  def success(*args, expected_sha: @sha, **opts)
    stdout, stderr, status = cli_handoff(*args, **opts)
    assert(status.success?, "handoff unexpectedly failed: stdout #{stdout}; stderr #{stderr}")
    assert(JSON.parse(stdout) == {
      'status' => 'handed_off', 'target' => TARGET, 'base' => BASE, 'branch' => BRANCH,
      'verifiedHead' => expected_sha, 'prUrl' => PR_URL
    }, "unexpected handoff output: #{stdout}")
  end

  def reject(*args, expected: nil, advice: nil, **opts)
    stdout, stderr, status = cli_handoff(*args, **opts)
    assert(!status.success?, "unexpected successful handoff: #{stdout} #{stderr}")
    result = JSON.parse(stdout) unless stdout.empty?
    assert(result.nil? || result['status'] != 'handed_off', 'failure made completion claim')
    assert(result == { 'status' => expected }, "expected #{expected} rather than #{stdout}") if expected
    assert(advice.match?(stderr), 'handoff did not provide actionable advice') if advice
  end

  def publish(body = @body)
    ['--publish', '--title', TITLE, '--body-file', body]
  end

  def test(name)
    FileUtils.rm_f(Dir.glob(File.join(@records, "#{TASK}.*handoff*.json")) + [File.join(@root, 'requests.log')])
    fake_remote
    refs = git('for-each-ref')
    yield
    assert(git('for-each-ref') == refs, 'handoff mutated Git refs')
    assert(requests.all? { |call| call.start_with?('GET ') || call == "POST repos/#{TARGET}/pulls" },
           'handoff called an API outside read/PR create')
    puts "PASS: #{name}"
  end

  def assert_incomplete
    assert(posts.zero? && !File.exist?(handoff_path), 'incomplete handoff performed a mutation or left a success receipt')
  end

  def assert_locally_rejected
    assert(requests.empty?, 'locally rejected handoff reached GitHub')
    assert(Dir.glob(File.join(@records, "#{TASK}.*handoff*.json")).empty?,
           'locally rejected handoff left a success receipt, PR identity, or pin')
  end

  def registered_handoff
    task = 'registered-review'
    branch = 'feature/registered-report'
    checkout = File.join(@root, 'worktrees', task)
    git('worktree', 'add', '-qb', branch, checkout, @sha)
    config = File.join(@root, 'orchestration.yml')
    File.write(config, {
      'version' => 1, 'workspace' => {
        'root' => @root, 'worktreesDir' => 'worktrees', 'promptsDir' => File.basename(@inbox),
        'logsDir' => 'logs', 'sessionsDir' => 'logs/sessions'
      }, 'repos' => { 'review' => { 'path' => File.basename(@repo) } }
    }.to_yaml)
    log_dir = File.join(@root, 'logs', task)
    session = File.join(@root, 'logs', 'sessions', 'review', "codex-#{task}.json")
    FileUtils.mkdir_p([log_dir, File.dirname(session)])
    summary = File.join(log_dir, 'summary.md')
    File.write(summary, "Reviewed.\n")
    json_write(session, {
      'version' => 1, 'taskSlug' => task, 'repo' => 'review', 'agent' => 'codex',
      'branch' => branch, 'tmuxSession' => "review-#{task}", 'configPath' => config,
      'repoPath' => @repo, 'worktreePath' => checkout, 'promptPath' => File.join(@inbox, 'report.md'),
      'logDir' => log_dir, 'summaryPath' => summary
    })
    receipt = intake(task, workspace: { 'mode' => 'worktree', 'path' => checkout })
    prepare('route.rb', '--intake', receipt, '--session', session)
    plan = prepare('verify.rb', 'plan', '--intake', receipt, '--criteria', @criteria).fetch('planSha256')
    verify(RUN, intake: receipt, plan: plan)

    test('registered handoff refuses a substituted checkout or branch before GitHub') do
      diagnostic = /worktree and branch from the selected registered execution session/
      reject(*publish, intake: receipt, advice: diagnostic)
      reject(*publish, intake: receipt, checkout: checkout, advice: diagnostic)
      reject(*publish, intake: receipt, branch: branch, advice: diagnostic)
      assert(requests.empty?, 'registered session mismatch reached GitHub')
      assert(Dir.glob(File.join(@records, "#{task}*.handoff*.json")).empty?, 'registered session mismatch left a handoff record')
    end

    test('registered handoff still confirms an open PR from the selected checkout and branch') do
      pull = pr
      pull['head']['ref'] = branch
      fake_remote(pulls: [pull], refs: { BASE => @base_sha, branch => @sha })
      stdout, stderr, status = cli_handoff(intake: receipt, checkout: checkout, branch: branch)
      assert(status.success? && JSON.parse(stdout).values_at('status', 'branch') == ['handed_off', branch],
             "expected the selected registered handoff to succeed: #{stderr}")
      assert(!requests.empty? && posts.zero?, 'registered handoff did not inspect the open PR read-only')
    end
  end

  def run
    test('a pushed branch without an open PR is incomplete by default') do
      reject(expected: 'no_pr', advice: /--publish/)
      assert(!requests.empty?, 'no observable read of branch/PR was performed')
      assert_incomplete
    end

    test('an absent remote branch remains incomplete even with explicit publish') do
      fake_remote(refs: { BASE => @base_sha })
      reject(*publish)
      assert_incomplete
    end

    test('execution binding drift during remote inspection prevents publishing or pinning') do
      binding = File.join(@records, "#{TASK}.execution.json")
      original = File.binread(binding)
      fake_remote(localDrift: { 'endpoint' => 'pulls', 'path' => binding })
      begin
        reject(*publish)
        assert(File.binread(binding) != original, 'remote inspection did not trigger binding drift')
        assert(requests.include?("GET repos/#{TARGET}/pulls"), 'handoff did not reach remote inspection')
        assert(!File.exist?(pin_path), 'changed execution binding wrote a handoff pin')
        assert_incomplete
      ensure
        File.binwrite(binding, original)
      end
    end

    test('a changed but still valid run cannot record success after the final PR read') do
      path = verify_path(RUN)
      original = File.binread(path)
      changed_note = 'Different local verification observation'
      fake_remote(pulls: [pr], localDrift: { 'endpoint' => 'pulls/42', 'path' => path, 'runChange' => changed_note })
      begin
        reject
        assert(json_read(path)['nextAction'] == changed_note, 'final PR read did not change the selected run')
        assert(requests.include?("GET repos/#{TARGET}/pulls/42"), 'handoff did not reach final remote validation')
        assert(!File.exist?(pin_path), 'changed verification run wrote a handoff pin')
        assert_incomplete
      ensure
        File.binwrite(path, original)
      end
    end

    test('intake drift after PR creation suppresses success without retrying publication') do
      original = File.binread(@intake)
      fake_remote(localDrift: { 'endpoint' => 'pulls/42', 'path' => @intake })
      begin
        reject(*publish)
        assert(File.binread(@intake) != original, 'post-creation inspection did not trigger intake drift')
        assert(posts == 1, 'post-creation drift did not leave a single remote attempt')
        assert(File.exist?(pin_path) && !File.exist?(handoff_path) &&
               !File.exist?(File.join(@records, "#{TASK}.handoff-pr.json")), 'post-creation drift stored a success record')
      ensure
        File.binwrite(@intake, original)
      end
    end

    test('issue-less input creates one remotely confirmed PR and a private receipt') do
      success(*publish)
      assert(posts == 1 && json_read(File.join(@root, 'pulls.json')).length == 1, 'wrong number of PR mutations')
      assert((File.stat(handoff_path).mode & 0o777) == 0o600, 'handoff receipt is not private')
    end

    test('repeat handoff uses the same open PR and does not replace the receipt') do
      success(*publish)
      before = File.stat(handoff_path)
      success
      success(*publish)
      assert(posts == 1 && File.stat(handoff_path).ino == before.ino, 'recovery created another PR or replaced the receipt')
    end

    test('a saved handoff stops reporting success when its PR later closes') do
      success(*publish)
      original_receipt = File.binread(handoff_path)
      fake_remote(pulls: [pr.merge('state' => 'closed', 'merged' => false)])
      reject
      assert(posts == 1 && File.binread(handoff_path) == original_receipt,
             'closed PR was replaced or the historical receipt was rewritten')
    end

    test('a saved handoff is not replaced when GitHub returns no matching PR') do
      success(*publish)
      original_receipt = File.binread(handoff_path)
      fake_remote
      reject(*publish)
      assert(posts == 1 && File.binread(handoff_path) == original_receipt,
             'missing PR was replaced or its historical receipt was rewritten')
    end

    test('a later verification run does not replace a saved PR that disappears') do
      success(*publish)
      with_verification('another-run', observed_at: SECOND_OBSERVATION) do
        fake_remote
        before = requests.length
        reject(*publish, run: 'another-run')
        assert(requests.drop(before).include?("GET repos/#{TARGET}/pulls"), 'later run did not look for the missing PR')
        assert(posts == 1 && !File.exist?(handoff_path('another-run')), 'later run replaced missing PR')
      end
    end

    test('a later verified commit can reuse the same remote PR') do
      next_sha = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'newly verified').strip
      success(*publish)
      with_verification('reverified', revision: next_sha, observed_at: SECOND_OBSERVATION) do
        updated = pr
        updated['head']['sha'] = next_sha
        fake_remote(pulls: [updated], refs: { BASE => @base_sha, BRANCH => next_sha })
        git('update-ref', "refs/heads/#{BRANCH}", next_sha, @sha)
        begin
          success(run: 'reverified', expected_sha: next_sha)
          assert(posts == 1, 'verified update did not reuse the existing PR')
        ensure
          git('update-ref', "refs/heads/#{BRANCH}", @sha, next_sha)
        end
      end
    end

    test('read-only credentials can confirm a matching open PR') do
      fake_remote(pulls: [pr], push_access: false)
      success
      assert(posts.zero?, 'read-only confirmation attempted publication')
    end

    test('an accepted create with a lost response is reconciled without a second POST') do
      fake_remote(lostResponse: true)
      success(*publish)
      success
      assert(posts == 1, 'lost response caused another mutation')
    end

    test('remote denial never completes or publishes') do
      fake_remote(apiDenied: true)
      reject(*publish, expected: 'blocked', advice: /authoriz|permission|access/i)
      assert_incomplete
    end

    test('missing or non-true write permission prevents publication') do
      [{}, { 'push' => false }, { 'push' => 'true' }].each do |permissions|
        fake_remote(repository: { 'full_name' => TARGET, 'permissions' => permissions })
        reject(*publish)
      end
      assert_incomplete
    end

    test('a closed or merged PR is not an open handoff and is not replaced') do
      [false, true].each do |merged|
        fake_remote(pulls: [pr.merge('state' => 'closed', 'merged' => merged)])
        reject(*publish)
      end
      assert_incomplete
    end

    test('draft PR is not an open handoff and is not replaced') do
      fake_remote(pulls: [pr.merge('draft' => true)])
      reject(*publish)
      assert_incomplete
    end

    test('wrong remote base does not yield success or a replacement PR') do
      different = pr.merge('base' => { 'ref' => 'main', 'repo' => { 'full_name' => TARGET } })
      fake_remote(pulls: [different])
      reject(*publish)
      assert_incomplete
    end

    test('a listed PR that closes before final detail is not handed off') do
      fake_remote(pulls: [pr], finalPRDetail: pr.merge('state' => 'closed', 'merged' => false))
      reject(*publish, expected: 'closed')
      head_read = requests.index("GET repos/#{TARGET}/git/ref/heads/#{BRANCH}")
      detail_read = requests.index("GET repos/#{TARGET}/pulls/42")
      assert(head_read && detail_read && detail_read > head_read, 'PR detail did not follow remote head read')
      assert_incomplete
    end

    test('a listed PR retargeted before final detail is not handed off') do
      different = pr.merge('base' => { 'ref' => 'main', 'repo' => { 'full_name' => TARGET } })
      fake_remote(pulls: [pr], finalPRDetail: different)
      reject(*publish, expected: 'blocked')
      head_read = requests.index("GET repos/#{TARGET}/git/ref/heads/#{BRANCH}")
      detail_read = requests.index("GET repos/#{TARGET}/pulls/42")
      assert(head_read && detail_read && detail_read > head_read, 'PR detail did not follow remote head read')
      assert_incomplete
    end

    test('mismatched remote branch SHA cannot use stale verification') do
      fake_remote(pulls: [pr], refs: { BASE => @base_sha, BRANCH => @base_sha })
      reject(*publish, expected: 'head_changed', advice: /verif|head|commit/i)
      assert_incomplete
    end

    test('mismatched PR HEAD cannot use stale verification') do
      stale = pr
      stale['head']['sha'] = @base_sha
      fake_remote(pulls: [stale])
      reject(*publish)
      assert_incomplete
    end

    test('GitHub PR from a different source repository is not handed off') do
      fork = pr
      fork['head']['repo']['full_name'] = 'somebody-else/submission'
      fake_remote(pulls: [fork])
      reject
      assert_incomplete
    end

    test('a URL on the wrong repository is not accepted as a handoff') do
      fake_remote(pulls: [pr.merge('html_url' => 'https://github.com/other-org/submission/pull/42')])
      reject
      assert_incomplete
    end

    test('a checkout with uncommitted files is not handed off') do
      fake_remote(pulls: [pr])
      untracked = File.join(@repo, 'unexpected-file')
      File.write(untracked, 'Unverified material')
      begin
        reject
        assert_incomplete
      ensure
        File.unlink(untracked)
      end
    end

    test('wrong origin does not attempt publication') do
      git('remote', 'set-url', '--push', 'origin', 'https://github.com/other-org/submission.git')
      begin
        reject(*publish)
        assert_incomplete
      ensure
        git('config', '--unset', 'remote.origin.pushurl')
      end
    end

    test('blocked, stale, and non-commit verification cannot hand off') do
      with_verification('blocked', state: 'blocked', observed_at: SECOND_OBSERVATION) do
        reject(*publish, run: 'blocked', advice: /completed verification run/)
      end
      with_verification('wrong-revision', revision: @base_sha, observed_at: SECOND_OBSERVATION) do
        reject(*publish, run: 'wrong-revision', expected: 'head_changed')
      end
      with_verification('content-sha', revision: 'a' * 64, observed_at: SECOND_OBSERVATION) do
        reject(*publish, run: 'content-sha', advice: /GitHub commit/)
      end
      assert_incomplete
    end

    test('a held task lock prevents handoff from contacting GitHub') do
      File.open(File.join(@records, "#{TASK}.handoff.lock"), File::RDWR) do |lock|
        assert(lock.flock(File::LOCK_EX | File::LOCK_NB), 'fixture could not acquire the task lock')
        reject(*publish, advice: /lock|in progress/i)
        assert_locally_rejected
      end
    end

    test('a later failed check at the same commit prevents publication with the old passing run') do
      with_verification('new-failure', state: 'blocked', check_status: 'fail', observed_at: SECOND_OBSERVATION) do
        reject(*publish, advice: /verif|run/i)
        assert_locally_rejected
      end
    end

    test('a later failed check at the same commit prevents confirming an open PR with the old passing run') do
      fake_remote(pulls: [pr])
      with_verification('new-failure', state: 'blocked', check_status: 'fail', observed_at: SECOND_OBSERVATION) do
        reject(advice: /verif|run/i)
        assert_locally_rejected
      end
    end

    test('verification runs recorded at the same instant cannot authorize handoff') do
      with_verification('tied-pass', observed_at: FIRST_OBSERVATION) do
        [RUN, 'tied-pass'].each { |run| reject(*publish, run: run, advice: /verif|run/i) }
        assert_locally_rejected
      end
    end

    test('an unorderable verification record for the task prevents handoff') do
      with_verification('unknown-order', observed_at: SECOND_OBSERVATION) do
        path = verify_path('unknown-order')
        json_write(path, json_read(path).merge('observedAt' => 'unknown'))
        with_verification('latest', observed_at: THIRD_OBSERVATION) do
          reject(*publish, run: 'latest', advice: /verif|run/i)
          assert_locally_rejected
        end
      end
    end

    test('an impossible calendar date on an older record prevents handoff') do
      with_verification('impossible-date', observed_at: SECOND_OBSERVATION) do
        path = verify_path('impossible-date')
        # Ruby's ISO 8601 parser normalizes this to March 2, 2025.
        json_write(path, json_read(path).merge('observedAt' => '2025-02-30T00:00:00Z'))
        with_verification('latest', observed_at: THIRD_OBSERVATION) do
          reject(*publish, run: 'latest', advice: /verif|run/i)
          assert_locally_rejected
        end
      end
    end

    test('an impossible calendar date on the selected record prevents handoff') do
      with_verification('invalid-selection', observed_at: SECOND_OBSERVATION) do
        path = verify_path('invalid-selection')
        json_write(path, json_read(path).merge('observedAt' => '2027-02-30T00:00:00Z'))
        reject(*publish, run: 'invalid-selection', advice: /verif|run/i)
        assert_locally_rejected
      end
    end

    test('a new passing run at the same commit restores handoff after a failed check') do
      with_verification('new-failure', state: 'blocked', check_status: 'fail', observed_at: SECOND_OBSERVATION) do
        with_verification('new-pass', observed_at: THIRD_OBSERVATION) do
          success(*publish, run: 'new-pass')
          assert(posts == 1 && File.exist?(handoff_path('new-pass')) && !File.exist?(handoff_path),
                 'recovery failed to publish and record only the new verification')
        end
      end
    end

    test('a failed check recorded after the clock rolls back prevents handoff until a fresh pass') do
      rollback_time = '2026-12-07T23:59:59Z'
      with_verification('rollback-failure', state: 'blocked', check_status: 'fail', observed_at: rollback_time) do
        assert(json_read(verify_path('rollback-failure'))['observedAt'] == rollback_time,
               'the recorder changed the actual time of the failed verification')
        reject(*publish, advice: /verif|run/i)
        assert_locally_rejected

        with_verification('post-rollback-pass', observed_at: SECOND_OBSERVATION) do
          success(*publish, run: 'post-rollback-pass')
        end
      end
    end

    test('all-legacy verification records are ordered by their valid timestamps') do
      fake_remote(pulls: [pr])
      with_legacy_verification(RUN) do
        with_verification('legacy-latest', observed_at: SECOND_OBSERVATION) do
          with_legacy_verification('legacy-latest') do
            reject(run: RUN, advice: /verif|run/i)
            assert_locally_rejected
            success(run: 'legacy-latest')
          end
        end
      end
    end

    test('a counted failure supersedes a legacy pass even after clock rollback; a fresh pass recovers') do
      fake_remote(pulls: [pr])
      with_legacy_verification(RUN) do
        with_verification('rollback-legacy', state: 'blocked', check_status: 'fail', observed_at: '2025-01-01T00:00:00Z') do
          reject(run: RUN, advice: /verif|run/i)
          assert_locally_rejected
          with_verification('reverified-legacy', observed_at: SECOND_OBSERVATION) do
            success(run: 'reverified-legacy')
          end
        end
      end
    end

    test('a later failed verification for another task cannot invalidate handoff') do
      # Linux permits arbitrary bytes in unrelated filenames; they are not task evidence.
      File.write(File.join(@records.b, "unrelated-\xff.verification.json".b), 'not a run') if RUBY_PLATFORM.include?('linux')
      other = intake("#{TASK}-other")
      prepare('route.rb', '--intake', other)
      plan = prepare('verify.rb', 'plan', '--intake', other, '--criteria', @criteria).fetch('planSha256')
      verify(RUN, intake: other, plan: plan, state: 'blocked', check_status: 'fail', observed_at: SECOND_OBSERVATION)
      fake_remote(pulls: [pr])
      success
    end

    test('missing or changed execution bindings never reach GitHub, even with publication requested') do
      path = File.join(@records, "#{TASK}.execution.json")
      original = File.binread(path)
      saved = "#{path}.saved"
      File.rename(path, saved)
      begin
        reject
        reject(*publish)
        File.open(path, 'wb', 0o600) { |file| file.write(original + "\n") }
        reject
        reject(*publish)
        assert(requests.empty?, 'missing or changed binding reached GitHub')
        assert(!File.exist?(pin_path), 'missing or changed binding wrote a handoff pin')
        assert_incomplete
      ensure
        File.rename(saved, path)
      end
    end

    test('legacy and mismatched run execution pins never reach GitHub') do
      path = verify_path(RUN)
      raw = File.binread(path)
      original = JSON.parse(raw)
      begin
        [original.reject { |key, _| key == 'executionSha256' },
         original.merge('executionSha256' => 'f' * 64)].each do |candidate|
          json_write(path, candidate)
          reject(*publish)
        end
        assert(requests.empty?, 'unbound verification reached GitHub')
        assert(!File.exist?(pin_path), 'unbound verification wrote a handoff pin')
        assert_incomplete
      ensure
        File.binwrite(path, raw)
      end
    end

    test('changing or removing checks from saved observations blocks handoff') do
      original = json_read(verify_path(RUN))
      changed = Marshal.load(Marshal.dump(original))
      changed.fetch('checks').find { |item| item['id'] == 'input-unchanged' }['required'] = false
      omitted = Marshal.load(Marshal.dump(original))
      omitted.fetch('checks').reject! { |item| item['id'] == 'input-unchanged' }
      begin
        [changed, omitted, original.merge('intakeSha256' => 'b' * 64)].each do |content|
          json_write(verify_path(RUN), content)
          reject(*publish)
        end
        assert(requests.empty?, 'different verification criteria reached the remote')
        assert_incomplete
      ensure
        json_write(verify_path(RUN), original)
      end
    end

    test('profile destination suggestions cannot grant selection or publish') do
      draft = intake('suggested-only', selected: false)
      plan = prepare('verify.rb', 'plan', '--intake', draft, '--criteria', @criteria).fetch('planSha256')
      prepare('route.rb', '--intake', draft)
      verify(RUN, intake: draft, plan: plan)
      reject(*publish, intake: draft)
      assert(requests.empty?, 'a destination suggestion triggered remote access')
      assert_incomplete
    end

    test('a late destination must still match after PR lookup and before publication') do
      task = 'late-choice'
      draft = intake(task, selected: false)
      plan = prepare('verify.rb', 'plan', '--intake', draft, '--criteria', @criteria).fetch('planSha256')
      prepare('route.rb', '--intake', draft)
      verify(RUN, intake: draft, plan: plan)
      prepare('destination.rb', 'confirm', '--intake', draft, '--target', TARGET, '--base', BASE)
      event = Dir.glob(File.join(@records, "#{task}.destination@*.json")).fetch(0)
      fake_remote(localDrift: { 'endpoint' => 'pulls', 'path' => event })
      reject(*publish, intake: draft)
      assert(requests.include?("GET repos/#{TARGET}/pulls") && posts.zero?, 'drift did not prevent PR creation')
      assert(!File.exist?(File.join(@records, "#{task}.handoff-pin.json")), 'drift left a pin')
    end

    test('the PR body cannot be a private receipt, including through aliases') do
      alias_path = File.join(@root, 'linked-receipt.md')
      File.symlink(verify_path(RUN), alias_path)
      hardlink = File.join(@root, 'hardlink-receipt.md')
      File.link(verify_path(RUN), hardlink)
      [verify_path(RUN), alias_path, hardlink].each { |path| reject(*publish(path)) }
      assert_incomplete
    end

    # A second local branch at the same SHA is not an alternate destination for
    # this task. Keep the second branch outside the test to assert unchanged refs.
    alt = 'feature/other-report'
    git('branch', alt, @sha)
    test('a task already handed off cannot open another PR under a new branch') do
      fake_remote(refs: { BASE => @base_sha, BRANCH => @sha, alt => @sha })
      success(*publish)
      git('switch', '-q', alt)
      begin
        reject(*publish, branch: alt)
        assert(posts == 1, 'the same task opened a second PR')
      ensure
        git('switch', '-q', BRANCH)
      end
    end
    registered_handoff
    test('a superseded pass cannot create a PR, but a new passing run can submit the same commit') do
      criteria = json_read(@criteria)
      criteria.first['method'] = 'Compare report hashes before and after review'
      change = File.join(@root, 'change.json')
      json_write(change, 'previousPlanSha256' => @plan, 'summary' => 'Use hashes for preservation',
                         'reason' => 'Requested during review', 'criteria' => criteria)
      flags = ['--intake', @intake, '--change', change]
      proposal = prepare('verify.rb', 'propose', *flags)
      revised = prepare('verify.rb', 'revise', *flags, '--approve-change', proposal.fetch('proposalSha256'),
                        '--approval-ref', 'review-2')
      # Missing either half must not turn the historical pass back into a current one.
      %w[verification-plan@2.json approved-plans.sha256].each do |suffix|
        file = File.join(@records, "#{TASK}.#{suffix}")
        backup = File.join(@root, "backup.#{suffix}")
        File.rename(file, backup)
        begin
          reject(*publish)
          assert_locally_rejected
        ensure
          File.rename(backup, file)
        end
      end
      reject(*publish)
      assert_locally_rejected
      verify('current-plan', plan: revised.fetch('planSha256'), observed_at: SECOND_OBSERVATION)
      success(*publish, run: 'current-plan')
      receipt = json_read(handoff_path('current-plan'))
      assert(posts == 1 && receipt['planSha256'] == revised['planSha256'], 'handoff lost the approved version')
    end
    puts 'Portable PR handoff tests passed'
  end
end

if $PROGRAM_NAME == __FILE__
  Dir.mktmpdir('workrelay-pr-handoff-test-') do |directory|
    PullRequestHandoffTest.new(File.realpath(directory)).run
  end
end
