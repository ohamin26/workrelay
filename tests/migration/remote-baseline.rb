# frozen_string_literal: true

require_relative '../workrelay/test-pr-handoff'
require_relative '../workrelay/test-verified-merge'
require_relative '../../skills/workrelay/scripts/lib/decision_notice'

module RemoteContractObservation
  def capture(label)
    before = records_snapshot
    refs = git('for-each-ref')
    prior_requests = requests.length
    stdout, stderr, status = yield
    assert(status.exited?, "Unexpected process result for #{label}: #{status}")
    assert(git('for-each-ref') == refs, "Git refs changed during #{label}")
    assert(git('status', '--porcelain', '--untracked-files=all').empty?, "Dirty checkout after #{label}")
    [stdout, stderr].each do |output|
      assert([@root, self.class::PRIVATE].none? { |value| output.include?(value) }, "Private output leaked during #{label}")
    end
    after = records_snapshot
    # Compare existing records byte for byte, including verification evidence.
    added = (after.keys - before.keys).to_h do |name|
      mode, bytes = after.fetch(name)
      [name, { 'mode' => mode, 'record' => name.end_with?('.json') ? JSON.parse(bytes) : nil }]
    end
    {
      'label' => label, 'code' => status.exitstatus, 'stdout' => stdout, 'stderr' => stderr,
      'added' => added, 'removed' => before.keys - after.keys,
      'modified' => (before.keys & after.keys).reject { |name| before.fetch(name) == after.fetch(name) },
      'requests' => requests.drop(prior_requests)
    }
  end

  def records_snapshot
    Dir.children(@records).sort.to_h do |name|
      path = File.join(@records, name)
      [name, [File.stat(path).mode & 0o777, File.binread(path)]]
    end
  end
end

class RemoteHandoffContract < PullRequestHandoffTest
  include RemoteContractObservation

  # Let the existing fixture handle validation, request logging and persistence.
  # Hide GET /pulls results after execution to emulate a stale listing.
  DELAY_LISTING = <<~'MOCK'
    require 'open3'
    require 'rbconfig'

    delegate = File.join(File.dirname(__FILE__), 'gh-fixture')
    root = ENV.fetch('HANDOFF_FIXTURE')
    output, error, status = Open3.capture3(RbConfig.ruby, delegate, *ARGV, stdin_data: $stdin.read)
    endpoint = ARGV.find { |argument| argument.start_with?('repos/') }
    if status.success? && endpoint&.end_with?('/pulls') && !ARGV.include?('POST') &&
       File.exist?(File.join(root, 'hide-pulls'))
      output = "[[], []]\n"
    end
    $stdout.write(output)
    $stderr.write(error)
    exit status.exitstatus
  MOCK

  def direct
    fake_remote
    observed = [handoff('no open PR')]
    fake_remote(pulls: [pr], push_access: false)
    observed << handoff('read-only confirmation')
    observed << handoff('same receipt reused')
    details(observed)
  end

  def delayed_listing
    fake_remote(lostResponse: true)
    File.rename(File.join(@bin, 'gh'), File.join(@bin, 'gh-fixture'))
    File.write(File.join(@bin, 'gh'), "#!#{RbConfig.ruby}\n#{DELAY_LISTING}")
    File.chmod(0o700, File.join(@bin, 'gh'))
    marker = File.join(@root, 'hide-pulls')
    File.write(marker, '')
    observed = [handoff('accepted create with lost response', *publish),
                handoff('explicit publish retried while listing is stale', *publish)]
    File.unlink(marker)
    observed << handoff('existing PR confirmed once listing catches up')
    details(observed).merge('remotePrCount' => json_read(File.join(@root, 'pulls.json')).length)
  end

  def finish(provider)
    fake_remote(pulls: [pr])
    steps = [finish_step('missing supervisor completion', provider, *publish)]
    WorkRelayNotice.update(WorkRelayVerify.intake_snapshot(@intake), state: 'verified', reason: 'verified',
                           provider: provider, restarts: 1, repairs: 1, run: RUN)
    wrong_provider = provider == 'claude' ? 'codex' : 'claude'
    steps << finish_step('completion belongs to other provider', wrong_provider, *publish)
    steps << finish_step('chosen supervisor completion', provider)
    details(steps)
  end

  def details(steps)
    { 'head' => @sha, 'prUrl' => PR_URL, 'steps' => steps }
  end

  def handoff(label, *args)
    capture(label) { cli_handoff(*args) }
  end

  def finish_step(label, provider, *args)
    capture(label) do
      cli('finish.rb', '--intake', @intake, '--provider', provider, '--run', RUN,
          '--checkout', @repo, '--branch', BRANCH, *args)
    end
  end
end

class RemoteMergeContract < VerifiedMergeTest
  include RemoteContractObservation

  def scenario
    steps = [merge_step('missing separate approval'),
             merge_step('approval for a different PR', *approval(url: "https://github.com/#{TARGET}/pull/99"))]
    replace_state { |state| state['unconfirmed'] = true }
    steps << merge_step('submitted but not independently confirmed', *approval)
    steps << merge_step('repeat approval after unconfirmed submission', *approval)

    # The transport acknowledged the PUT but reads lagged. Show the same
    # remote state a completed merge would expose once reads catch up.
    state = json(@remote)
    state['graph'].merge!('state' => 'MERGED', 'mergedAt' => '2026-01-02T03:04:05Z',
                          'mergeCommit' => { 'oid' => MERGE }, 'headRef' => nil)
    state['graph']['baseRef']['target']['oid'] = MERGE
    state.fetch('refs').delete(BRANCH)
    state['refs'][BASE] = MERGE
    state['rest'].merge!('state' => 'closed', 'merged' => true, 'merge_commit_sha' => MERGE)
    write_json(@remote, state)
    steps << merge_step('confirmed remote merge')
    { 'head' => @head, 'prUrl' => PR_URL, 'steps' => steps }
  end

  def merge_step(label, *args)
    capture(label) { script('merge.rb', *parameters, *args) }
  end
end

if $PROGRAM_NAME == __FILE__
  observation = Dir.mktmpdir('workrelay-migration-remote-') do |directory|
    root = File.realpath(directory)
    case ARGV.fetch(0)
    when 'handoff' then RemoteHandoffContract.new(root).direct
    when 'handoff-delayed-listing' then RemoteHandoffContract.new(root).delayed_listing
    when 'finish-codex' then RemoteHandoffContract.new(root).finish('codex')
    when 'finish-claude' then RemoteHandoffContract.new(root).finish('claude')
    when 'merge' then RemoteMergeContract.new(root).scenario
    else abort 'Unknown remote contract scenario'
    end
  end
  puts JSON.generate(observation)
end
