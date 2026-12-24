# frozen_string_literal: true

require_relative '../workrelay/test-pr-handoff'
require_relative '../../skills/workrelay/scripts/handoff'
require_relative '../../skills/workrelay/scripts/lib/supervisor'

class SupervisorCrashFixture < PullRequestHandoffTest
  def prepare_verified_task
    @original = File.join(@inbox, 'report.md')
    intake(TASK)
    prepare('route.rb', '--intake', @intake)
    json_write(@criteria, [
      { 'id' => 'data', 'kind' => 'behavior', 'required' => true,
        'method' => 'Read output', 'outcome' => 'Data matches' },
      { 'id' => 'scope', 'kind' => 'scope', 'required' => true,
        'method' => 'Inspect paths', 'outcome' => 'Scope holds' }
    ])
    prepare('verify.rb', 'plan', '--intake', @intake, '--criteria', @criteria)
    notes = File.join(@root, 'notes.json')
    json_write(notes, 'task' => TASK, 'decisions' => [], 'failures' => [], 'remaining' => [],
                      'additionalRequirements' => [], 'lastCheck' => 'None', 'lastRun' => nil, 'nextAction' => 'Start')
    prepare('checkpoint.rb', 'save', '--intake', @intake, '--notes', notes)
  end

  def observe(boundary, provider, proxy_resume: false)
    actions = File.join(@root, 'actions.log')
    pid = fork do
      interrupt_after(boundary)
      supervisor = WorkRelaySupervisor.new(receipt: @intake, request: @original, provider: provider, access: 'allowed')
      supervisor.run(verify_first: true) do |action, packet|
        File.open(actions, 'a') { |log| log.puts(action) }
        case action
        when :verify then observations(packet.fetch('criteria'))
        when :revision then @sha
        else raise "Unexpected host action before the crash: #{action}"
        end
      end
      abort 'Supervisor exited without reaching the crash boundary.'
    end
    _, status = Process.wait2(pid)
    assert(status.signaled? && status.termsig == Signal.list.fetch('KILL'), "Expected SIGKILL, got #{status}.")

    intake = WorkRelayVerify.intake_snapshot(@intake)
    run = WorkRelayVerify.task_run_ids(intake).fetch(0)
    verification = WorkRelayVerify.read_run(intake, run)
    checkpoint = WorkRelayCheckpoint.read(intake, WorkRelayBinding.path(intake, 'checkpoint'))
    assignment = prior_assignment(intake, run)
    before = records
    resumes = Array.new(2) { resume_checkpoint }
    feedback = resumes.all? { |result| result['exit'] == 0 } ? Array.new(2) { replay_feedback(run) } : []
    assert(before == records, 'Replaying the legacy recovery changed private records.')

    result = {
      'termination' => 'SIGKILL',
      'actions' => File.readlines(actions, chomp: true),
      'verificationCount' => WorkRelayVerify.task_run_ids(intake).size,
      'verification' => verification['state'],
      'requiredFailures' => verification['checks'].select { |check| check['required'] && check['status'] == 'fail' }
                                                  .map { |check| check.fetch('id') },
      'checkpointReferencesVerification' => checkpoint.dig('notes', 'lastRun') == run,
      'repairCount' => Dir.glob(File.join(@records, "#{TASK}.repair@*.json")).size,
      'repairAttempt' => assignment&.fetch('attempt'),
      'checkpointResume' => resumes,
      'feedbackReplay' => feedback,
      'githubCalls' => requests.size
    }
    return result unless proxy_resume

    # An explicit proxy gets one more resume request only if the automatic
    # probe window ended without verified evidence. Keep both command traces.
    verified_after_automation = completed_evidence?(intake)
    proxy = nil
    unless verified_after_automation
      resumed = resume_checkpoint
      proxy = { 'checkpoint' => resumed, 'feedback' => resumed.fetch('exit').zero? ? replay_feedback(run) : nil }
    end
    result.merge('verifiedAfterAutomation' => verified_after_automation,
                 'proxyResume' => proxy, 'verifiedAfterProxy' => completed_evidence?(intake),
                 'githubCalls' => requests.size)
  end

  def completed_evidence?(intake)
    WorkRelayVerify.task_run_ids(intake).any? do |run|
      next false unless WorkRelayVerify.read_run(intake, run).fetch('state') == 'completed'

      selection = nil
      evidence = WorkRelayVerify.completed_run(intake, run) { |execution| selection = execution }
      WorkRelayHandoff.local_prerequisites!(intake, evidence, selection)
      true
    rescue WorkRelayVerify::InvalidInput
      false
    end
  end

  def interrupt_after(boundary)
    case boundary
    when 'verification-recorded'
      WorkRelayVerify.singleton_class.prepend(Module.new do
        def record_run(...)
          super
          Process.kill('KILL', Process.pid)
        end
      end)
    when 'repair-assigned'
      WorkRelayFeedback.singleton_class.prepend(Module.new do
        def assign(...)
          result = super
          Process.kill('KILL', Process.pid) if result['action'] == 'repair'
          result
        end
      end)
    else raise ArgumentError, "Unknown boundary: #{boundary}"
    end
  end

  def observations(criteria)
    { 'revision' => @sha, 'checks' => criteria.map do |criterion|
      id = criterion.fetch('id')
      { 'id' => id, 'status' => id == 'data' ? 'fail' : 'pass', 'evidence' => 'Synthetic fixture observation' }
    end }
  end

  def prior_assignment(intake, run)
    path = WorkRelayBinding.path(intake, 'repair@1')
    return unless File.exist?(path)

    assignment = WorkRelayFeedback.read(path)
    assert(assignment['run'] == run, 'Repair assignment does not reference the failed verification.')
    assignment
  end

  def records
    Dir.glob(File.join(@records, '*.json')).sort.to_h { |file| [File.basename(file), File.binread(file)] }
  end

  def resume_checkpoint
    stdout, stderr, status = cli('checkpoint.rb', 'resume', '--intake', @intake)
    { 'exit' => status.exitstatus, 'stdout' => stdout, 'stderr' => stderr }
  end

  def replay_feedback(run)
    prepare('feedback.rb', '--intake', @intake, '--run', run, '--revision', @sha, '--access', 'allowed')
  end
end

boundary, provider, proxy = ARGV
Dir.mktmpdir('workrelay-migration-crash-') do |directory|
  fixture = SupervisorCrashFixture.new(File.realpath(directory))
  puts JSON.generate(fixture.observe(boundary, provider, proxy_resume: proxy == '--proxy-resume'))
end
