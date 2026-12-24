# frozen_string_literal: true

require_relative '../migration/remote-baseline'

# Keep the original Ruby fixture and observation clock. Use the compiled
# candidate only for the commands under test, with the fixture's mock gh first.
module RemoteCandidateCommands
  def initialize(root)
    super
    @forbidden = File.join(@root, 'forbidden-tools')
    %w[codex claude curl wget ssh].each do |name|
      path = File.join(@bin, name)
      File.write(path, "#!/bin/sh\nprintf '%s\\n' '#{name}' >> \"$WORKRELAY_REMOTE_FORBIDDEN\"\nexit 93\n")
      File.chmod(0o700, path)
    end
    @env['WORKRELAY_REMOTE_FORBIDDEN'] = @forbidden
  end

  def cli(script, *args, observed_at: nil)
    unless %w[handoff.rb finish.rb].include?(script)
      return super(script, *args, observed_at: observed_at)
    end

    node = ENV.fetch('WORKRELAY_REMOTE_NODE')
    runtime = ENV.fetch('WORKRELAY_REMOTE_CANDIDATE')
    result = Open3.capture3(@env, node, runtime, File.basename(script, '.rb'), *args, chdir: @inbox)
    assert(!File.exist?(@forbidden), 'Handoff or finish called a model or an unapproved transport.')
    result
  end

  def test(name, &block)
    # The legacy fixture resets remote data and handoff receipts between
    # independent cases. Reset the new marker at that same boundary only.
    FileUtils.rm_f([
      File.join(@records, "#{self.class::TASK}.publish-attempt.json"),
      File.join(@root, 'linked-receipt.md'),
      File.join(@root, 'hardlink-receipt.md')
    ])
    super(name, &block)
  end
end

PullRequestHandoffTest.prepend(RemoteCandidateCommands)

class CandidatePublicationContract < RemoteHandoffContract
  CREATE = "POST repos/#{TARGET}/pulls"

  def marker_record
    path = File.join(@records, "#{TASK}.publish-attempt.json")
    mode = File.stat(path).mode & 0o777
    assert(mode == 0o600, 'Publication attempt was not private.')
    { 'mode' => mode, 'content' => json_read(path), 'digest' => Digest::SHA256.file(path).hexdigest }
  end

  def permissions
    fake_remote(push_access: false)
    details([handoff('read-only missing PR'), handoff('explicit publication without write access', *publish)])
  end

  def delayed_observation
    fake_remote(lostResponse: true)
    File.rename(File.join(@bin, 'gh'), File.join(@bin, 'gh-fixture'))
    File.write(File.join(@bin, 'gh'), "#!#{RbConfig.ruby}\n#{DELAY_LISTING}")
    File.chmod(0o700, File.join(@bin, 'gh'))
    hide = File.join(@root, 'hide-pulls')
    File.write(hide, '')
    steps = [handoff('creation accepted but response and listing unavailable', *publish)]
    original = marker_record

    # Changed publication text cannot replace an unresolved attempt.
    changed = publish.dup
    changed[2] = 'Changed reviewed title'
    steps << handoff('changed title during stale listing', *changed)
    verify('later-pass', observed_at: SECOND_OBSERVATION)
    steps << capture('new verified run during stale listing') do
      cli_handoff(*changed, run: 'later-pass')
    end
    assert(marker_record == original, 'An unresolved publication attempt changed during retries.')
    assert(posts == 1 && requests.count(CREATE) == 1, 'A retry issued a duplicate POST.')
    assert(!File.exist?(handoff_path) && !File.exist?(handoff_path('later-pass')), 'An unconfirmed attempt produced a receipt.')

    File.unlink(hide)
    steps << capture('current run confirms existing PR after listing recovers') do
      cli_handoff(run: 'later-pass')
    end
    steps << capture('confirmed receipt is reused') { cli_handoff(run: 'later-pass') }
    details(steps).merge('remotePrCount' => json_read(File.join(@root, 'pulls.json')).length,
                         'initialAttempt' => original, 'finalAttempt' => marker_record)
  end

  def interrupted(phase)
    fake_remote
    original = records_snapshot
    refs = git('for-each-ref')
    flags = ['--intake', @intake, '--run', RUN, '--checkout', @repo, '--branch', BRANCH, *publish]
    output, error, finished = Open3.capture3(@env, ENV.fetch('WORKRELAY_REMOTE_NODE'),
                                            ENV.fetch('WORKRELAY_REMOTE_FAULT_DRIVER'), phase, *flags, chdir: @inbox)
    assert(!File.exist?(@forbidden), 'Publication fault path called a model or an unapproved transport.')
    assert(finished.signaled? && finished.termsig == Signal.list.fetch('KILL'), 'Boundary did not terminate the process.')
    assert(git('for-each-ref') == refs, 'Interrupted publication changed Git refs.')
    assert(!File.exist?(handoff_path) && !File.exist?(File.join(@records, "#{TASK}.handoff-pr.json")),
           'An interrupted publication stored a success record.')
    [output, error].each do |text|
      assert(!text.include?(@root) && !text.include?(PRIVATE), 'Private output leaked during interruption.')
    end
    after = records_snapshot
    assert(original.all? { |name, record| after[name] == record }, 'Interruption replaced earlier evidence.')
    original_attempt = marker_record
    calls = requests.dup
    steps = [handoff('read-only after a forced interruption'), handoff('explicit retry after a forced interruption', *publish)]
    details(steps).merge('interruptedRequests' => calls, 'posts' => posts, 'initialAttempt' => original_attempt,
                         'finalAttempt' => marker_record, 'remotePrCount' => json_read(File.join(@root, 'pulls.json')).length)
  end
end

case ARGV.fetch(0)
when 'legacy-handoff'
  Dir.mktmpdir('workrelay-candidate-handoff-') do |directory|
    PullRequestHandoffTest.new(File.realpath(directory)).run
  end
when 'legacy-finish'
  require_relative '../workrelay/test-finish'
else
  observation = Dir.mktmpdir('workrelay-candidate-remote-') do |directory|
    fixture = CandidatePublicationContract.new(File.realpath(directory))
    case ARGV.fetch(0)
    when 'direct' then fixture.direct
    when 'permissions' then fixture.permissions
    when 'delayed-observation' then fixture.delayed_observation
    when 'before-post', 'after-post' then fixture.interrupted(ARGV.fetch(0))
    else abort 'Unknown candidate scenario.'
    end
  end
  puts JSON.generate(observation)
end
