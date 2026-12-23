# frozen_string_literal: true

require_relative 'test-pr-handoff'
require_relative '../../skills/workrelay/scripts/lib/decision_notice'

class FinishTest < PullRequestHandoffTest
  def cli_handoff(*args, run: RUN, branch: BRANCH, intake: @intake, checkout: @repo, provider: @provider)
    output = cli('finish.rb', '--intake', intake, '--provider', provider, '--run', run,
                 '--checkout', checkout, '--branch', branch, *args)
    output.first(2).each do |channel|
      [PRIVATE, @root, @records, @inbox].each do |private_value|
        assert(!channel.include?(private_value), 'finish output leaked private data')
      end
    end
    output
  end

  def set_status(state: 'verified', reason: 'verified', run: RUN)
    WorkRelayNotice.update(WorkRelayVerify.intake_snapshot(@intake), state: state, reason: reason,
                           provider: @provider, restarts: 1, repairs: 1, run: run)
  end

  def run(provider)
    @provider = provider
    test("#{provider} requires a completed supervisor run before contacting GitHub") do
      reject(*publish)
      assert_locally_rejected
      set_status(state: 'running', reason: nil, run: nil)
      reject(*publish)
      assert_locally_rejected
      set_status
      reject(*publish, run: 'unselected')
      reject(*publish, provider: provider == 'claude' ? 'codex' : 'claude')
      reject(*publish, '--provider', provider)
      assert_locally_rejected
    end

    test("#{provider} rejects a busy supervisor and an invalid status record") do
      path = File.join(@records, "#{TASK}.supervisor.lock")
      File.open(path, File::RDWR | File::CREAT, 0o600) do |lock|
        assert(lock.flock(File::LOCK_EX), 'cannot lock fixture supervisor')
        reject(*publish, advice: /[Ss]upervisor busy/)
      end
      assert_locally_rejected
      status = File.join(@records, "#{TASK}.supervisor-status.json")
      original = File.binread(status)
      replaced = JSON.parse(original).merge('intakeSha256' => '0' * 64)
      json_write(status, replaced)
      reject(*publish)
      assert_locally_rejected
    ensure
      File.binwrite(status, original) if original
    end

    test("#{provider} cannot use an older verified candidate after a newer failure") do
      with_verification('new-failure', state: 'blocked', check_status: 'fail', observed_at: SECOND_OBSERVATION) do
        reject(*publish, advice: /later or tied verification/)
        assert_locally_rejected
      end
      # A valid-looking supervisor record for the blocked candidate is also insufficient.
      with_verification('new-failure', state: 'blocked', check_status: 'fail', observed_at: SECOND_OBSERVATION) do
        set_status(run: 'new-failure')
        reject(*publish, run: 'new-failure', advice: /completed verification run/)
        assert_locally_rejected
      ensure
        set_status
      end
    end

    test("#{provider} preserves read-only defaults and requires reviewed PR text") do
      reject(expected: 'no_pr')
      assert(!requests.empty?, 'read-only finish did not reach the mock remote')
      reject('--publish', '--title', TITLE, advice: /reviewed body/)
      reject('--title', TITLE, '--body-file', @body, advice: /--publish/)
      body = File.join(@records, 'private-draft.md')
      File.write(body, BODY)
      reject(*publish(body), advice: /outside the private records/)
      assert_incomplete
    end

    test("#{provider} preserves remote publication permission checks") do
      fake_remote(push_access: false)
      reject(*publish)
      assert_incomplete
    end

    test("#{provider} rejects missing verification observations and a recorded feedback stop") do
      path = verify_path(RUN)
      original = File.binread(path)
      changed = JSON.parse(original)
      changed.fetch('checks').pop
      json_write(path, changed)
      reject(*publish, advice: /covering every criterion/)
      assert_locally_rejected
      File.binwrite(path, original)

      stop = File.join(@records, WorkRelayVerify.feedback_stop_filename(WorkRelayVerify.intake_snapshot(@intake), RUN))
      json_write(stop, {})
      reject(*publish, advice: /Resolve the feedback stop/)
      assert_locally_rejected
    ensure
      File.binwrite(path, original) if original
      File.unlink(stop) if stop && File.exist?(stop)
    end

    test("#{provider} recovers a lost create response and reuses the matching PR") do
      fake_remote(lostResponse: true)
      success(*publish)
      success
      success(*publish)
      assert(posts == 1, 'retry duplicated the PR request')
      assert(json_read(handoff_path).fetch('verifiedHead') == @sha, 'receipt lost the verified commit')
    end
  end
end

%w[codex claude].each do |provider|
  Dir.mktmpdir("workrelay-finish-#{provider}-") do |directory|
    FinishTest.new(File.realpath(directory)).run(provider)
  end
end
