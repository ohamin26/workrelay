# frozen_string_literal: true

require_relative 'test-pr-handoff'
require_relative '../../skills/workrelay/scripts/verify'

class SuperviseCliTest < PullRequestHandoffTest
  AGENT = <<~'RUBY'
    require 'json'

    provider = File.basename($PROGRAM_NAME)
    abort 'wrong provider' unless provider == ENV.fetch('SUPERVISE_FIXTURE_PROVIDER')
    abort 'wrong workspace' unless Dir.pwd == ENV.fetch('SUPERVISE_FIXTURE_WORK')
    abort 'expected noninteractive provider options' unless ARGV.include?('--json') || ARGV.include?('--print')

    prompt = STDIN.read
    stage = prompt[/^Stage: (work|recover|repair)\./, 1]
    payload = JSON.parse(prompt.lines.last)
    abort 'invalid original request' unless payload.fetch('request') == "Document to review.\n"
    abort 'missing checkpoint' unless payload.dig('notes', 'decisions') == ['Preserve partial work']
    abort 'guidance leaked into initial work or recovery' if stage != 'repair' && payload.key?('guidance')
    File.open(ENV.fetch('SUPERVISE_FIXTURE_TRACE'), 'a') { |io| io.puts("#{provider}:#{stage}") }
    case stage
    when 'work'
      File.write('report.md', 'partial')
      Process.kill('TERM', Process.pid)
    when 'recover'
      abort 'lost partial work' unless File.read('report.md') == 'partial'
    when 'repair'
      abort 'missing minimal repair guidance' unless payload.dig('guidance', 'minimal').is_a?(String)
      abort 'missing diagnostic summary' unless payload.dig('guidance', 'diagnostics').is_a?(Hash)
      abort 'wrong failed criteria' unless payload.fetch('failures').map { |row| row.fetch('id') } == ['report']
      failure = payload.fetch('failures').first
      criterion = payload.fetch('criteria').find { |check| check.fetch('id') == 'report' }
      abort 'missing active outcome' unless criterion.fetch('outcome') == 'Report is corrected'
      abort 'lost observation' unless failure.fetch('evidence') == 'Checked locally.'
      abort 'duplicated criterion' if failure.key?('method') || failure.key?('outcome')
      File.write('report.md', 'corrected')
    else
      abort 'unknown stage'
    end

    if provider == 'codex'
      puts JSON.generate(type: 'item.completed', item: { type: 'agent_message', text: 'WORKRELAY_DONE' })
      puts JSON.generate(type: 'turn.completed')
    else
      puts JSON.generate(type: 'result', subtype: 'success', is_error: false, result: 'WORKRELAY_DONE')
    end
  RUBY

  VALIDATOR = <<~'RUBY'
    require 'json'

    abort 'wrong workspace' unless Dir.pwd == ENV.fetch('SUPERVISE_FIXTURE_WORK')
    plan = JSON.parse(STDIN.read)
    abort 'missing candidate revision' unless /\A[0-9a-f]{64}\z/.match?(plan.fetch('revision'))
    abort 'missing plan revision' unless /\A[0-9a-f]{64}\z/.match?(plan.fetch('planSha256'))
    correct = File.read('report.md') == 'corrected'
    File.open(ENV.fetch('SUPERVISE_FIXTURE_TRACE'), 'a') { |io| io.puts('verify') }
    puts JSON.generate(plan.fetch('criteria').map do |criterion|
      id = criterion.fetch('id')
      { id: id, status: id == 'report' && !correct ? 'fail' : 'pass', evidence: 'Checked locally.' }
    end)
  RUBY

  def prepare_verified_task
    @request = File.join(@inbox, 'report.md')
    intake(TASK, workspace: { 'mode' => 'directory', 'path' => @repo })
    prepare('route.rb', '--intake', @intake)
    json_write(@criteria, [
      { 'id' => 'report', 'kind' => 'behavior', 'required' => true,
        'method' => 'Read report', 'outcome' => 'Report is corrected' },
      { 'id' => 'scope', 'kind' => 'scope', 'required' => true,
        'method' => 'Review scope', 'outcome' => 'Only report changed' }
    ])
    prepare('verify.rb', 'plan', '--intake', @intake, '--criteria', @criteria)
    notes = File.join(@root, 'notes.json')
    json_write(notes, 'task' => TASK, 'decisions' => ['Preserve partial work'], 'failures' => [],
                      'remaining' => [], 'additionalRequirements' => [], 'lastCheck' => 'No checks yet',
                      'lastRun' => nil, 'nextAction' => 'Update report')
    prepare('checkpoint.rb', 'save', '--intake', @intake, '--notes', notes)
    @validator = File.join(@root, 'trusted validator')
    @trace = File.join(@root, 'trace')
    executable(@validator, VALIDATOR)
    @env.merge!('SUPERVISE_FIXTURE_WORK' => @repo, 'SUPERVISE_FIXTURE_TRACE' => @trace)
  end

  def executable(path, code)
    File.write(path, "#!#{RbConfig.ruby}\n#{code}")
    File.chmod(0o700, path)
  end

  def supervise_args(provider, validator = @validator)
    ['supervise.rb', 'run', '--intake', @intake, '--request', @request, '--provider', provider,
     '--validator', validator, '--access', 'allowed', '--timeout', '10']
  end

  def supervisor_status
    prepare('supervise.rb', 'status', '--intake', @intake)
  end

  def wait_until_verified
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 10
    loop do
      result = supervisor_status
      return result if %w[verified needs_input cancelled].include?(result['state'])

      raise 'Background supervision did not terminate.' if Process.clock_gettime(Process::CLOCK_MONOTONIC) >= deadline

      sleep 0.05
    end
  end

  def unsupported_checkout
    executable(File.join(@bin, 'codex'), AGENT)
    @env['SUPERVISE_FIXTURE_PROVIDER'] = 'codex'
    File.rename(File.join(@repo, '.git'), File.join(@root, 'saved-git'))
    _, stderr, status = cli(*supervise_args('codex'))
    assert(!File.exist?(@trace), 'Agent started before the checkout preflight.')
    assert(!status.success? && JSON.parse(stderr)['reason'] == 'workspace_invalid', 'Missing checkout not reported.')
  end

  def index_drift
    path = File.join(@repo, 'report.md')
    File.write(path, 'first index')
    git('add', '--', 'report.md')
    File.write(path, 'corrected')
    executable(@validator, "abort unless system('git', 'add', '--', 'report.md')\n" + VALIDATOR)
    _, stderr, status = cli(*supervise_args('codex'), '--verify-first')
    assert(git('show', ':report.md').strip == 'corrected', 'Validator did not change the index.')
    assert(!status.success? && JSON.parse(stderr)['reason'] == 'validation_failed', 'Index drift was accepted.')
    assert(WorkRelayVerify.task_run_ids(WorkRelayVerify.intake_snapshot(@intake)).empty?,
           'Verification record created despite candidate drift.')
  end

  def run_provider(provider, background:)
    executable(File.join(@bin, provider), AGENT)
    @env['SUPERVISE_FIXTURE_PROVIDER'] = provider
    assert(supervisor_status['state'] == 'idle', 'Fresh task is not idle.')
    args = supervise_args(provider)
    %w[unknown minimal,minimal diagnostics, none,causes].each do |invalid|
      _, _, status = cli(*args, '--repair-guidance', invalid)
      assert(status.exitstatus == 64 && !File.exist?(@trace), 'Invalid feature selection launched an agent.')
    end
    args << '--background' if background
    stdout, stderr, status = cli(*args)
    assert(status.success? && stderr.empty?, "Supervision failed or produced an unsolicited notice: #{stderr}")
    state = JSON.parse(stdout)
    assert(state['state'] == (background ? 'launched' : 'verified'), 'Unexpected launch state.')
    evidence = wait_until_verified
    assert(evidence.values_at('state', 'provider', 'restarts', 'repairs', 'notice') ==
      ['verified', provider, 1, 1, nil], "Unexpected final supervisor state: #{evidence.inspect}")
    assert(File.readlines(@trace, chomp: true) == ["#{provider}:work", "#{provider}:recover", 'verify',
                                                "#{provider}:repair", 'verify'], 'Unexpected operation order.')
    intake = WorkRelayVerify.intake_snapshot(@intake)
    run = WorkRelayVerify.read_run(intake, evidence.fetch('run'))
    assert(run['state'] == 'completed', 'Final verification was not recorded.')
    assert(run.fetch('checks').all? { |check| check['status'] == 'pass' }, 'Final check did not pass.')
    failure = json_read(File.join(@records, "#{TASK}.repair@1.json")).fetch('failures').first
    assert(failure.values_at('method', 'outcome', 'evidence') ==
           ['Read report', 'Report is corrected', 'Checked locally.'], 'Stored evidence was compacted.')
    assert(File.read(File.join(@repo, 'report.md')) == 'corrected' && git('rev-parse', 'HEAD').strip == @sha,
           'Corrected report or unchanged Git commit was lost.')

    untrusted = File.join(@repo, 'validator')
    executable(untrusted, VALIDATOR)
    _, _, status = cli(*supervise_args(provider, untrusted))
    assert(status.exitstatus == 64, 'A validator inside the checkout was accepted.')
    File.write(@request, "Changed source\n")
    _, stderr, status = cli(*supervise_args(provider))
    assert(!status.success? && JSON.parse(stderr)['reason'] == 'binding_changed', 'Changed source was accepted.')
    assert(File.readlines(@trace).size == 5, 'Invalid input launched an agent or validator.')
  end
end

Dir.mktmpdir('workrelay-supervise-workspace-') do |tmp|
  SuperviseCliTest.new(File.realpath(tmp)).unsupported_checkout
  puts 'PASS: an unsupported workspace cannot dispatch an agent'
end

Dir.mktmpdir('workrelay-supervise-index-') do |tmp|
  SuperviseCliTest.new(File.realpath(tmp)).index_drift
  puts 'PASS: changing only the Git index invalidates verification'
end

{ 'codex' => false, 'claude' => true }.each do |provider, background|
  Dir.mktmpdir('workrelay-supervise-cli-') do |tmp|
    SuperviseCliTest.new(File.realpath(tmp)).run_provider(provider, background: background)
    puts "PASS: #{provider} #{background ? 'background' : 'foreground'} CLI recovery, repair and verification"
  end
end
