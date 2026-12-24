# frozen_string_literal: true

require 'digest'
require 'fileutils'
require 'json'
require 'open3'
require 'rbconfig'
require 'tmpdir'
require_relative 'test-support/verification-clock'

# Use the packaged skill, ordinary Git, and real intake/verification/handoff
# records; fake only GitHub. All requests, including GraphQL, are allowlisted.
class VerifiedMergeTest
  SKILL = File.expand_path('../../skills/workrelay', __dir__)
  TARGET = 'example-org/submission'
  BASE = 'main'
  BRANCH = 'feature/report'
  TASK = 'review-report'
  RUN = 'verified'
  PR_URL = "https://github.com/#{TARGET}/pull/42"
  PRIVATE = 'THIS EVIDENCE IS PRIVATE (reviewer@example.invalid)'
  CHECK = 'Validate reviewed report'
  MERGE = 'a' * 40
  FIRST_OBSERVATION = Time.utc(2026, 1, 1)

  GH = <<~'MOCK'
    require 'json'
    require 'open3'
    require 'rbconfig'

    root = ENV.fetch('WORKRELAY_MERGE_FIXTURE')
    fixture = File.join(root, 'github.json')
    state = JSON.parse(File.read(fixture))
    repo = "repos/#{state.fetch('target')}"
    pr = "#{repo}/pulls/42"
    args = ARGV
    command = args.shift
    endpoint = args.find { |arg| arg.start_with?('repos/') || arg == 'graphql' }
    method_index = args.index('--method') || args.index('-X')
    method = method_index ? args[method_index + 1] : 'GET'
    log = File.join(root, 'github.log')
    label = command == 'api' ? "#{method} #{endpoint}" : 'READ required checks'
    File.open(log, 'a') { |io| io.puts(label) }

    def respond(payload)
      puts JSON.generate(payload)
      exit 0
    end

    def deny(code)
      abort "HTTP request denied (HTTP #{code}): #{ENV.fetch('WORKRELAY_PRIVATE_TEST')}"
    end

    def unexpected(log)
      File.open(log, 'a') { |io| io.puts('UNEXPECTED gh request') }
      abort 'The test intentionally does not implement other gh commands.'
    end

    if command == 'pr'
      expected = args.shift(2) == %w[checks 42] && args.include?('--required') &&
                 args.each_cons(2).include?(['--repo', "github.com/#{state.fetch('target')}"]) &&
                 args.each_cons(2).any? { |flag, value| flag == '--json' && value.split(',').sort == %w[bucket name state] }
      unexpected(log) unless expected && args.length == 5
      if state['moveHeadAfterChecks']
        updated = state.fetch('laterHead')
        state['graph']['headRefOid'] = updated
        state['graph']['headRef']['target']['oid'] = updated
        state['refs'][state.fetch('branch')] = updated
        state['rest']['head']['sha'] = updated
        File.write(fixture, JSON.generate(state))
      end
      respond(state.fetch('checks'))
    end

    unexpected(log) unless command == 'api' && args.each_cons(2).include?(%w[--hostname github.com])
    deny(403) if state['denyReads'] && method != 'PUT'
    if endpoint == 'graphql'
      unexpected(log) unless args.each_cons(2).include?(%w[--input -]) && %w[GET POST].include?(method)
      payload = JSON.parse($stdin.read)
      expected = { 'owner' => state.fetch('target').split('/').first,
                   'name' => state.fetch('target').split('/').last, 'number' => 42 }
      query = payload['query']
      unless (payload['variables'] == expected || payload.values_at('owner', 'name', 'number') == expected.values) &&
             query.is_a?(String) && query.lstrip.start_with?('query') && !query.include?('mutation')
        unexpected(log)
      end
      graph = state.fetch('graph')
      reserved = File.file?(state.fetch('attemptPath'))
      if reserved && graph['state'] == 'OPEN'
        if state['retargetAfterReservation']
          graph['baseRefName'] = 'alternate'
          File.write(fixture, JSON.generate(state))
        end
        if state['concurrentVerification'] && !state.key?('concurrentResult')
          _, _, status = Open3.capture3(RbConfig.ruby, *state.fetch('concurrentVerification'))
          state['concurrentResult'] = status.exitstatus
          File.write(fixture, JSON.generate(state))
        end
      end
      if state['moveBaseAfterEligibility'] && graph['state'] == 'OPEN' &&
         File.readlines(log).count { |line| line.chomp.end_with?(' graphql') } > 2
        moved = state.fetch('laterBase')
        graph['baseRefOid'] = moved
        graph['baseRef']['target']['oid'] = moved
        state['refs'][state.fetch('base')] = moved
        File.write(fixture, JSON.generate(state))
      end
      respond('data' => { 'repository' => { 'nameWithOwner' => state.fetch('target'),
                                             'pullRequest' => state.fetch('graph') } })
    end
    if method == 'PUT' && endpoint == "#{pr}/merge"
      unexpected(log) unless args.each_cons(2).include?(%w[--input -])
      body = JSON.parse($stdin.read)
      expected = { 'sha' => state.fetch('verified'), 'merge_method' => 'squash' }
      unexpected(log) unless body == expected
      unexpected(log) if File.readlines(log).count { |line| line.start_with?('PUT ') } != 1
      deny(409) if state['rejectMerge']
      if state['unconfirmed']
        # A response alone is insufficient; an independent read must prove the result.
        respond('merged' => true, 'sha' => state.fetch('mergeSha'))
      end
      merge = state.fetch('mergeSha')
      state['graph'].merge!('state' => 'MERGED', 'mergedAt' => '2026-01-02T03:04:05Z',
                            'mergeCommit' => { 'oid' => merge }, 'headRef' => nil)
      state['graph']['baseRef']['target']['oid'] = merge
      state.fetch('refs').delete(state.fetch('branch'))
      state['refs'][state.fetch('base')] = merge
      state['rest'].merge!('state' => 'closed', 'merged' => true,
                           'merge_commit_sha' => state['conflictingMergeSha'] || merge)
      File.write(fixture, JSON.generate(state))
      deny(503) if state['loseResponse']
      respond('merged' => true, 'sha' => 'f' * 40) # Only independent GET/GraphQL may establish the real SHA.
    end

    unexpected(log) unless method == 'GET'
    case endpoint
    when repo
      respond('full_name' => state.fetch('target'), 'permissions' => { 'push' => true },
              'allow_squash_merge' => true, 'default_branch' => state.fetch('base'))
    when "#{repo}/pulls"
      unexpected(log) unless args.include?('--paginate') && args.include?('--slurp') &&
                             args.each_cons(2).include?(['-f', "head=#{state.fetch('target').split('/').first}:#{state.fetch('branch')}"])
      respond([[state.fetch('rest')]])
    when pr
      respond(state.fetch('rest'))
    when "#{repo}/rules/branches/#{state.fetch('base')}?per_page=100"
      respond(state.fetch('rules'))
    when "#{repo}/rulesets/9"
      respond('id' => 9, 'enforcement' => 'active', 'bypass_actors' => state.fetch('bypass'))
    when "#{repo}/compare/#{state.fetch('refs').fetch(state.fetch('base'))}...#{state.fetch('verified')}?per_page=1"
      respond('status' => state.fetch('compare'),
              'merge_base_commit' => { 'sha' => state.fetch('refs').fetch(state.fetch('base')) })
    when "#{repo}/compare/#{state.fetch('mergeSha')}...#{state.fetch('refs').fetch(state.fetch('base'))}?per_page=1"
      respond('status' => state.fetch('mergedAncestry', 'ahead'), 'merge_base_commit' => { 'sha' => state.fetch('mergeSha') })
    else
      prefix = "#{repo}/git/ref/heads/"
      if endpoint.to_s.start_with?(prefix)
        branch = endpoint.delete_prefix(prefix)
        sha = state.fetch('refs')[branch]
        deny(404) unless sha
        respond('ref' => "refs/heads/#{branch}", 'object' => { 'type' => 'commit', 'sha' => sha })
      end
      unexpected(log)
    end
  MOCK

  def initialize(root, delayed: false)
    @root = root
    @checkout = File.join(root, 'submission checkout')
    @inbox = File.join(root, 'inbox without git')
    @records = File.join(root, 'private records')
    @bin = File.join(root, 'bin')
    @skill = File.join(root, 'copied portable skill')
    @intake = File.join(@records, "#{TASK}.intake.json")
    @handoff = File.join(@records, "#{TASK}.#{RUN}.handoff.json")
    @receipt = File.join(@records, "#{TASK}.#{RUN}.merge.json")
    @attempt = File.join(@records, "#{TASK}.merge-attempt.json")
    @remote = File.join(root, 'github.json')
    @log = File.join(root, 'github.log')
    [@inbox, @records, @bin].each { |path| Dir.mkdir(path, 0o700) }
    FileUtils.cp_r(SKILL, @skill)
    File.write(File.join(@inbox, 'input.md'), "Original review scope.
")
    File.write(File.join(@bin, 'gh'), "#!#{RbConfig.ruby}
#{GH}")
    File.chmod(0o700, File.join(@bin, 'gh'))
    @env = {
      'PATH' => "#{@bin}#{File::PATH_SEPARATOR}#{ENV.fetch('PATH')}",
      'WORKRELAY_MERGE_FIXTURE' => root, 'WORKRELAY_PRIVATE_TEST' => PRIVATE,
      'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => File::NULL,
      'GIT_ALLOW_PROTOCOL' => '' # Prohibit all real Git network access.
    }
    setup_git
    setup_handoff(delayed)
  end

  def assert(condition, message)
    raise message unless condition
  end

  def git(*args, chdir: @checkout)
    stdout, stderr, status = Open3.capture3(@env, 'git', *args, chdir: chdir)
    assert(status.success?, "Git fixture failed: #{stderr}")
    stdout
  end

  def setup_git
    git('init', '-q', '-b', BASE, @checkout, chdir: @root)
    git('config', 'user.name', 'Test')
    git('config', 'user.email', 'local@example.invalid')
    git('remote', 'add', 'origin', "https://github.com/#{TARGET}.git")
    git('commit', '-qm', 'baseline', '--allow-empty')
    @base = git('rev-parse', 'HEAD').strip
    git('switch', '-qc', BRANCH)
    File.write(File.join(@checkout, 'report.md'), "Review observations.
")
    git('add', 'report.md')
    git('commit', '-qm', 'verified')
    @head = git('rev-parse', 'HEAD').strip
    @next_head = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'different HEAD').strip
  end

  def json(path)
    JSON.parse(File.read(path))
  end

  def write_json(path, payload)
    File.open(path, 'w', 0o600) { |file| file.puts JSON.generate(payload) }
    path
  end

  def script(name, *args, observed_at: nil)
    env, clock = VerificationTestClock.parameters(observed_at)
    Open3.capture3(@env.merge(env), RbConfig.ruby, *clock, File.join(@skill, 'scripts', name), *args, chdir: @inbox)
  end

  def prepare(*args, observed_at: nil)
    stdout, stderr, status = script(*args, observed_at: observed_at)
    assert(status.success?, "Fixture #{args.first} failed: #{stderr}")
    JSON.parse(stdout)
  end

  def setup_handoff(delayed)
    profile = write_json(File.join(@root, 'profile.json'), {
      'schemaVersion' => 1, 'id' => 'test-profile', 'version' => '1.0.0', 'sources' => ['file'],
      'workspace' => { 'mode' => 'directory', 'path' => @inbox }, 'recordsDir' => @records,
      'roles' => { 'implementer' => 'author', 'verifier' => 'reviewer' },
      'verification' => [{ 'method' => 'Read report', 'outcome' => 'Report includes observations' }]
    })
    criteria = write_json(File.join(@root, 'criteria.json'), [{
      'id' => 'input-unchanged', 'kind' => 'scope', 'required' => true,
      'method' => 'Compare file bytes', 'outcome' => 'Source file stays unchanged'
    }])
    destination = delayed ? [] : ['--target', TARGET, '--base', BASE]
    prepare('intake.rb', '--profile', profile, '--task', TASK, '--file', 'input.md', '--record', *destination)
    prepare('route.rb', '--intake', @intake)
    @plan = prepare('verify.rb', 'plan', '--intake', @intake, '--criteria', criteria,
                    observed_at: FIRST_OBSERVATION).fetch('planSha256')
    verification(RUN)
    replace_state
    confirm_later if delayed
    result = prepare('handoff.rb', *parameters)
    assert(result.values_at('status', 'verifiedHead', 'prUrl') == ['handed_off', @head, PR_URL],
           'Fixture handoff did not bind the intended PR')
  end

  def confirm_later
    before = File.binread(@intake)
    show = ['destination.rb', 'show', '--intake', @intake]
    confirm = ['destination.rb', 'confirm', '--intake', @intake, '--target', TARGET, '--base', BASE]
    feedback = ['feedback.rb', '--intake', @intake, '--run', RUN, '--revision', @head, '--access', 'allowed']
    assert(prepare(*show)['source'] == 'unselected', 'inferred destination')
    assert(prepare(*feedback)['action'] == 'stop', 'missing destination allowed handoff')
    assert(!script('handoff.rb', *parameters).last.success?, 'handoff without a destination')
    assert(!script(*confirm[0...-2]).last.success?, 'incomplete choice accepted')
    assert(!script(*confirm[0...-1], 'refs/heads/main').last.success?, 'invalid base accepted')
    File.open(File.join(@records, "#{TASK}.handoff.lock"), File::RDWR) do |lock|
      assert(lock.flock(File::LOCK_EX | File::LOCK_NB), 'fixture lock unavailable')
      assert(!script(*confirm).last.success?, 'confirmation bypassed shared lock')
    end
    assert(prepare(*confirm)['publicationAuthority'] == 'not_granted', 'confirmation granted permission')
    assert(!script(*confirm[0...-1], 'other').last.success?, 'replaced a confirmed choice')
    choice = prepare(*show)
    assert(choice.values_at('source', 'destination', 'intakeSha256') ==
           ['confirmation', { 'target' => TARGET, 'base' => BASE }, Digest::SHA256.hexdigest(before)],
           'lost the origin of the confirmed destination')
    assert(File.binread(@intake) == before && json(@intake)['destination'].nil?, 'rewrote original receipt')
    assert(prepare(*feedback)['action'] == 'handoff_ready', 'confirmed destination did not restore local readiness')
    assert(prepare('status.rb', '--intake', @intake, '--run', RUN).dig('actions', 'handoff', 'status') == 'allowed',
           'status ignored confirmation')
    assert(!File.exist?(@log), 'confirmation contacted a remote')
  end

  def delayed_checks
    event = Dir.glob(File.join(@records, "#{TASK}.destination@*.json")).fetch(0)
    assert((File.stat(event).mode & 0o777) == 0o600, 'public destination event')
    assert(requests.all? { |s| s.start_with?('GET ') }, 'existing PR handoff performed a write')
    test('missing, ambiguous or unrelated confirmation cannot hand off or merge') do
      temp = File.join(@root, 'original')
      File.rename(event, temp)
      reject = lambda do
        refuse(*approval)
        assert(!script('handoff.rb', *parameters).last.success?, 'invalid destination reached handoff')
        assert(requests.empty?, 'invalid destination reached GitHub')
      end
      reject.call
      foreign = JSON.generate(json(temp).merge('task' => 'another-task')) + "\n"
      extra = File.join(@records, "#{TASK}.destination@#{Digest::SHA256.hexdigest(foreign)}.json")
      File.open(extra, 'w', 0o600) { |f| f.write(foreign) }
      reject.call
      File.rename(temp, event)
      reject.call
      File.unlink(extra)
      no_mutation
    end
    test('a late choice does not authorize merge or match a retargeted PR') do
      refuse(expected: 'approval_required')
      replace_state { |s| s['graph']['baseRefName'] = 'different' }
      refuse(*approval)
      no_mutation
    end
    test('a late choice supports the same separately approved PR and head') do
      confirmed(*approval)
      one_mutation
    end
  end

  def verification_input(sha: @head, state: 'completed', check_status: state == 'completed' ? 'pass' : 'unverified')
    checks = %w[profile-1 input-unchanged].map { |id| { 'id' => id, 'status' => 'pass', 'evidence' => PRIVATE } }
    checks.first['status'] = check_status
    if check_status == 'unverified'
      checks.first.delete('evidence')
      checks.first['reason'] = PRIVATE
    end
    write_json(File.join(@root, 'observations.json'), {
      'checks' => checks, 'planSha256' => @plan, 'revision' => sha, 'state' => state,
      'nextAction' => state == 'completed' ? '' : PRIVATE
    })
  end

  def verification(run, observed_at: FIRST_OBSERVATION, **kwargs)
    results = verification_input(**kwargs)
    prepare('verify.rb', 'record', '--intake', @intake, '--run', run, '--results', results, observed_at: observed_at)
  end

  def replace_state
    target = ->(oid) { { 'target' => { 'oid' => oid } } }
    identity = { 'full_name' => TARGET }
    state = {
      'target' => TARGET, 'branch' => BRANCH, 'base' => BASE, 'verified' => @head, 'laterHead' => @next_head,
      'mergeSha' => MERGE, 'attemptPath' => @attempt, 'laterBase' => 'b' * 40, 'compare' => 'ahead', 'refs' => { BASE => @base, BRANCH => @head },
      'rest' => {
        'number' => 42, 'html_url' => PR_URL, 'state' => 'open', 'draft' => false, 'merged' => false,
        'base' => { 'ref' => BASE, 'sha' => @base, 'repo' => identity },
        'head' => { 'ref' => BRANCH, 'sha' => @head, 'repo' => identity }
      },
      'graph' => {
        'number' => 42, 'url' => PR_URL, 'state' => 'OPEN', 'baseRefName' => BASE, 'headRefName' => BRANCH,
        'baseRefOid' => @base, 'headRefOid' => @head, 'headRef' => target.call(@head),
        'baseRef' => target.call(@base).merge('branchProtectionRule' => nil),
        'headRepository' => { 'nameWithOwner' => TARGET }, 'isDraft' => false, 'mergeable' => 'MERGEABLE',
        'mergeStateStatus' => 'CLEAN', 'reviewDecision' => nil, 'mergedAt' => nil, 'mergeCommit' => nil,
        'reviewThreads' => { 'pageInfo' => { 'hasNextPage' => false }, 'nodes' => [{ 'isResolved' => true }] }
      },
      'rules' => [
        { 'type' => 'pull_request', 'ruleset_id' => 9, 'parameters' => { 'required_review_thread_resolution' => true } },
        { 'type' => 'required_status_checks', 'ruleset_id' => 9, 'parameters' => {
          'strict_required_status_checks_policy' => true, 'required_status_checks' => [{ 'context' => CHECK, 'integration_id' => 15368 }]
        } }
      ],
      'bypass' => [],
      'checks' => [{ 'name' => CHECK, 'bucket' => 'pass', 'state' => 'SUCCESS' }]
    }
    yield state if block_given?
    write_json(@remote, state)
  end

  def parameters(run = RUN)
    ['--intake', @intake, '--run', run, '--checkout', @checkout, '--branch', BRANCH]
  end

  def approval(url: PR_URL, sha: @head)
    ['--approve-pr', url, '--approve-head', sha]
  end

  def merge(*args, run: RUN)
    stdout, stderr, status = script('merge.rb', *parameters(run), *args)
    assert([@root, PRIVATE].none? { |value| stdout.include?(value) || stderr.include?(value) },
           'Merge output leaked private paths or evidence')
    [stdout.empty? ? nil : JSON.parse(stdout), stderr, status]
  end

  def refuse(*args, expected: nil, run: RUN)
    result, error, status = merge(*args, run: run)
    assert(!status.success?, "Merge unexpectedly succeeded: #{result}")
    assert(!result || result['status'] != 'merged', 'Failure made a merge completion claim')
    if expected
      assert(result && result['status'] == expected, "Expected #{expected}, got #{result.inspect}: #{error}")
    end
  end

  def confirmed(*args, run: RUN)
    result, error, status = merge(*args, run: run)
    assert(status.success?, "Expected independently confirmed merge: #{result.inspect} #{error}")
    assert(result.values_at('status', 'prUrl', 'verifiedHead', 'mergeSha') == ['merged', PR_URL, @head, MERGE],
           "Incorrect confirmed merge: #{result}")
    receipt = File.join(@records, "#{TASK}.#{run}.merge.json")
    assert((File.stat(receipt).mode & 0o777) == 0o600 && json(receipt)['mergeSha'] == MERGE,
           'Confirmed merge must leave the actual merge SHA in a private receipt')
  end

  def requests
    File.readlines(@log, chomp: true)
  end

  def no_mutation
    assert(requests.none? { |entry| entry.start_with?('PUT ') } && !File.exist?(@receipt) && !File.exist?(@attempt),
           'This operation submitted a merge or wrote an attempt/result')
  end

  def one_mutation
    assert(requests.grep(/^PUT /) == ["PUT repos/#{TARGET}/pulls/42/merge"], 'Expected one merge API mutation')
    assert((File.stat(@attempt).mode & 0o777) == 0o600, 'Attempt record is not private')
  end

  def test(name)
    FileUtils.rm_f([@receipt, @attempt])
    File.write(@log, '')
    replace_state
    refs = git('for-each-ref')
    handoff = File.binread(@handoff) if File.file?(@handoff)
    yield
    assert(requests.none? { |call| call.start_with?('UNEXPECTED') }, 'A non-allowlisted remote operation was requested')
    assert(git('for-each-ref') == refs && git('status', '--porcelain').empty?, 'Merge helper modified local git/worktree')
    assert(File.binread(@handoff) == handoff, 'Merge helper rewrote the prior handoff receipt') if handoff
    puts "PASS: #{name}"
  end

  def run
    test('an intake selection cannot be superseded by a later confirmation') do
      assert(prepare('destination.rb', 'show', '--intake', @intake)['source'] == 'intake', 'lost intake selection')
      assert(!script('destination.rb', 'confirm', '--intake', @intake, '--target', TARGET, '--base', 'other').last.success?,
             'superseded an explicit initial selection')
      assert(requests.empty?, 'confirmation reached GitHub')
      no_mutation
    end
    test('an eligible handed-off PR stays open without separate approval') do
      refuse(expected: 'approval_required')
      assert(!requests.empty?, 'Read-only operator view did not inspect remote state')
      no_mutation
    end

    test('a SHA alone cannot submit the merge') do
      refuse('--approve-head', @head)
      assert(requests.empty?, 'Malformed approval reached the remote')
      no_mutation
    end

    test('the approval must name the same PR explicitly') do
      refuse(*approval(url: "https://github.com/#{TARGET}/pull/99"))
      assert(requests.empty?, 'Approval for another PR reached the remote')
      no_mutation
    end

    test('approval for an earlier HEAD cannot merge the verified HEAD') do
      refuse(*approval(sha: @base))
      assert(requests.empty?, 'Approval for another commit reached the remote')
      no_mutation
    end

    test('a matching approval does not replace the selected handoff receipt') do
      saved = @handoff + '.saved'
      File.rename(@handoff, saved)
      begin
        refuse(*approval)
        assert(requests.empty?, 'Missing handoff reached the remote')
        no_mutation
      ensure
        File.rename(saved, @handoff)
      end
    end

    test('previous handoff and exact approval cannot bypass the execution binding') do
      path = File.join(@records, "#{TASK}.execution.json")
      original = File.binread(path)
      begin
        File.binwrite(path, original + "\n")
        refuse(*approval)
        assert(requests.empty?, 'Changed execution binding reached the remote')
        no_mutation
      ensure
        File.binwrite(path, original)
      end
    end

    test('changed local HEAD requires a new verification') do
      git('update-ref', "refs/heads/#{BRANCH}", @next_head, @head)
      begin
        refuse(*approval)
        assert(requests.empty?, 'An unverified local checkout reached the remote')
        no_mutation
      ensure
        git('update-ref', "refs/heads/#{BRANCH}", @head, @next_head)
      end
    end

    test('remote HEAD drift after read-only review invalidates old approval on resume') do
      refuse(expected: 'approval_required')
      replace_state do |state|
        state['graph']['headRefOid'] = @next_head
        state['graph']['headRef']['target']['oid'] = @next_head
        state['refs'][BRANCH] = @next_head
        state['rest']['head']['sha'] = @next_head
      end
      refuse(*approval, expected: 'head_changed')
      no_mutation
    end

    test('a push during required-check lookup does not reuse the first eligible observation') do
      replace_state { |state| state['moveHeadAfterChecks'] = true }
      refuse(*approval)
      no_mutation
    end

    { 'failure' => ['fail', 'FAILURE'], 'pending' => ['pending', 'IN_PROGRESS'],
      'skipped' => ['skipping', 'SKIPPED'] }.each do |label, (bucket, state)|
      test("a #{label} required check blocks an explicit merge approval") do
        replace_state { |remote| remote['checks'] = [{ 'name' => CHECK, 'bucket' => bucket, 'state' => state }] }
        refuse(*approval)
        no_mutation
      end
    end

    test('unrelated green checks do not satisfy a missing required context') do
      replace_state { |state| state['checks'].first['name'] = 'Unrelated green check' }
      refuse(*approval)
      no_mutation
    end

    test('an unresolved review thread blocks the merge even when checks passed') do
      replace_state { |state| state['graph']['reviewThreads']['nodes'].first['isResolved'] = false }
      refuse(*approval)
      no_mutation
    end

    test('an incomplete review-thread page cannot prove all threads resolved') do
      replace_state { |state| state['graph']['reviewThreads']['pageInfo']['hasNextPage'] = true }
      refuse(*approval)
      no_mutation
    end

    test('a required review decision blocks the merge') do
      replace_state { |state| state['graph']['reviewDecision'] = 'CHANGES_REQUESTED' }
      refuse(*approval)
      no_mutation
    end

    test('a draft cannot merge based on earlier open handoff') do
      replace_state { |state| state['graph']['isDraft'] = true }
      refuse(*approval)
      no_mutation
    end

    test('unconfirmed branch protection blocks merge instead of assuming no gates') do
      replace_state { |state| state['rules'] = [] }
      refuse(*approval)
      no_mutation
    end

    test('classic-only protection is unsupported rather than silently bypassed') do
      replace_state do |state|
        state['rules'] = []
        state['graph']['baseRef']['branchProtectionRule'] = { 'id' => 'classic-rule' }
      end
      refuse(*approval)
      no_mutation
    end

    test('overlapping classic and ruleset protection cannot establish no bypass') do
      replace_state { |state| state['graph']['baseRef']['branchProtectionRule'] = { 'id' => 'classic-rule' } }
      refuse(*approval)
      no_mutation
    end

    test('server rules with configured bypass actors cannot permit automated merge') do
      replace_state { |state| state['bypass'] = [{ 'actor_type' => 'RepositoryRole', 'actor_id' => 5 }] }
      refuse(*approval)
      no_mutation
    end

    test('a checkout that no longer contains the reviewed base cannot merge') do
      replace_state { |state| state['compare'] = 'diverged' }
      refuse(*approval)
      no_mutation
    end

    test('a change to the base between eligibility reads prevents the write') do
      replace_state { |state| state['moveBaseAfterEligibility'] = true }
      refuse(*approval)
      no_mutation
    end

    test('retargeting after the attempt is reserved must still prevent the PUT') do
      replace_state { |state| state['retargetAfterReservation'] = true }
      refuse(*approval)
      assert(File.file?(@attempt), 'Fixture did not reach the post-reservation fence')
      assert(requests.grep(/^PUT /).empty? && !File.exist?(@receipt), 'Retargeted PR was submitted or reported merged')
    end

    test('a closed PR without merge is not mistaken for a completed merge') do
      replace_state do |state|
        state['graph']['state'] = 'CLOSED'
        state['rest']['state'] = 'closed'
      end
      refuse(*approval, expected: 'closed')
      no_mutation
    end

    test('exact explicit approval sends one pinned squash and records a separately observed merge SHA') do
      confirmed(*approval)
      one_mutation
      after_put = requests.drop_while { |call| !call.start_with?('PUT ') }.drop(1)
      assert(after_put.include?("GET repos/#{TARGET}/pulls/42"),
             'The merge status and SHA were not independently read after submission')
    end

    test('successful resume rechecks the merged PR rather than repeating its PUT') do
      confirmed(*approval)
      before = requests.length
      receipt_inode = File.stat(@receipt).ino
      confirmed
      confirmed(*approval)
      assert(requests.length > before && File.stat(@receipt).ino == receipt_inode,
             'Resume did not reconcile the remote or replaced the private receipt')
      one_mutation
    end

    test('a lost response can be recovered by independent GitHub confirmation') do
      replace_state { |state| state['loseResponse'] = true }
      confirmed(*approval)
      one_mutation
    end

    test('conflicting remote merge hashes cannot leave a success receipt') do
      replace_state { |state| state['conflictingMergeSha'] = 'b' * 40 }
      refuse(*approval, expected: 'unconfirmed')
      assert(!File.exist?(@receipt), 'Disagreeing remote observations left a success receipt')
      one_mutation
    end

    test('a later commit on the base retains the confirmed ancestor merge') do
      confirmed(*approval)
      live = json(@remote)
      advanced = 'b' * 40
      live['graph']['baseRef']['target']['oid'] = advanced
      live['refs'][BASE] = advanced
      write_json(@remote, live)
      confirmed
      assert(requests.include?("GET repos/#{TARGET}/compare/#{MERGE}...#{advanced}?per_page=1"),
             'Advanced base ancestry was not independently checked')
      one_mutation
    end

    test('an unconfirmed submission never merges again automatically') do
      replace_state { |state| state['unconfirmed'] = true }
      refuse(*approval, expected: 'unconfirmed')
      refuse(*approval, expected: 'unconfirmed')
      refuse(expected: 'unconfirmed')
      assert(!File.exist?(@receipt), 'An unconfirmed operation left a success receipt')
      one_mutation
    end

    test('an existing local merge receipt cannot mask a subsequently unavailable remote') do
      confirmed(*approval)
      stored = File.binread(@receipt)
      replace_state { |state| state['denyReads'] = true }
      refuse
      assert(File.binread(@receipt) == stored, 'Failed remote resume rewrote the prior confirmed receipt')
      one_mutation
    end

    test('a competing verification cannot be recorded while merge holds the task lock') do
      run = 'competing-failure'
      saved = File.join(@records, "#{TASK}.#{run}.verification.json")
      input = verification_input(state: 'blocked')
      replace_state do |state|
        state['concurrentVerification'] = [File.join(@skill, 'scripts', 'verify.rb'), 'record',
                                           '--intake', @intake, '--run', run, '--results', input]
      end
      begin
        confirmed(*approval)
        drift_status = json(@remote).fetch('concurrentResult')
        assert(drift_status.is_a?(Integer) && drift_status != 0 && !File.exist?(saved),
               'Competing verification wrote a newer run during the merge')
        verification(run, state: 'blocked')
        assert(json(saved)['state'] == 'blocked', 'Verification remained blocked after merge released the lock')
      ensure
        FileUtils.rm_f(saved)
      end
      one_mutation
    end

    test('a later failed run supersedes the previously handed-off pass at the same SHA') do
      run = 'failed'
      begin
        verification(run, state: 'blocked', check_status: 'fail', observed_at: FIRST_OBSERVATION + 1)
        refuse(*approval)
        assert(requests.empty?, 'Superseded verification reached the remote')
        no_mutation
      ensure
        FileUtils.rm_f(File.join(@records, "#{TASK}.#{run}.verification.json"))
      end
    end

    test('a tied verification blocks merge even when the selected run has a newer mtime and sorts last') do
      run = 'tied'
      tied = File.join(@records, "#{TASK}.#{run}.verification.json")
      begin
        verification(run)
        older = File.mtime(File.join(@records, "#{TASK}.#{RUN}.verification.json")) - 1
        File.utime(older, older, tied)
        refuse(*approval)
        assert(requests.empty?, 'Tied verification reached the remote')
        no_mutation
      ensure
        FileUtils.rm_f(tied)
      end
    end

    test('the newest passing re-verification can hand off and merge with ordinary separate approval') do
      failed = 'failed'
      latest = 'reverified'
      begin
        verification(failed, state: 'blocked', check_status: 'fail', observed_at: FIRST_OBSERVATION + 1)
        verification(latest, observed_at: FIRST_OBSERVATION + 2)
        handoff = prepare('handoff.rb', *parameters(latest))
        assert(handoff.values_at('status', 'verifiedHead', 'prUrl') == ['handed_off', @head, PR_URL],
               'Re-verification did not hand off the exact existing PR and HEAD')
        refuse(expected: 'approval_required', run: latest)
        no_mutation
        assert(!File.exist?(File.join(@records, "#{TASK}.#{latest}.merge.json")), 'An unapproved merge left a receipt')
        confirmed(*approval, run: latest)
        one_mutation
      ensure
        %W[#{failed}.verification #{latest}.verification #{latest}.handoff #{latest}.merge].each do |kind|
          FileUtils.rm_f(File.join(@records, "#{TASK}.#{kind}.json"))
        end
      end
    end
    test('a new plan invalidates handoff and merge until reverified, without granting merge approval') do
      criteria = json(File.join(@root, 'criteria.json'))
      criteria.first['outcome'] = 'Original text and file permissions stay unchanged'
      change = write_json(File.join(@root, 'change.json'), {
        'previousPlanSha256' => @plan, 'summary' => 'Include permissions', 'reason' => 'User request',
        'criteria' => criteria
      })
      flags = ['--intake', @intake, '--change', change]
      proposal = prepare('verify.rb', 'propose', *flags)
      approved = prepare('verify.rb', 'revise', *flags, '--approve-change', proposal.fetch('proposalSha256'),
                         '--approval-ref', 'review-1')
      @plan = approved.fetch('planSha256')
      status = prepare('status.rb', '--intake', @intake, '--run', RUN)
      assert(status.dig('actions', 'handoff', 'status') == 'blocked', 'superseded plan still eligible')
      assert(!script('handoff.rb', *parameters).last.success?, 'old handoff reused after amendment')
      refuse(*approval)
      assert(requests.empty?, 'stale plan reached GitHub')
      no_mutation

      verification('amended', observed_at: FIRST_OBSERVATION + 1)
      refuse(*approval, run: 'amended')
      assert(requests.empty?, 'new run reused the old handoff')
      handoff = prepare('handoff.rb', *parameters('amended'))
      assert(handoff.values_at('verifiedHead', 'prUrl') == [@head, PR_URL], 'new handoff changed destination')
      refuse(expected: 'approval_required', run: 'amended')
      no_mutation
      verification('later-failure', state: 'blocked', check_status: 'fail', observed_at: FIRST_OBSERVATION + 2)
      File.write(@log, '')
      assert(!script('handoff.rb', *parameters('amended')).last.success?, 'older passing revision still eligible')
      refuse(*approval, run: 'amended')
      assert(requests.empty?, 'outdated run reached GitHub')
      no_mutation
      verification('amended-pass', observed_at: FIRST_OBSERVATION + 3)
      prepare('handoff.rb', *parameters('amended-pass'))
      confirmed(*approval, run: 'amended-pass')
      one_mutation
    end
    puts 'Verified merge tests passed'
  end
end

if $PROGRAM_NAME == __FILE__
  Dir.mktmpdir('workrelay-delayed-') do |directory|
    VerifiedMergeTest.new(File.realpath(directory), delayed: true).delayed_checks
  end

  Dir.mktmpdir('workrelay-verified-merge-') do |directory|
    VerifiedMergeTest.new(File.realpath(directory)).run
  end
end
