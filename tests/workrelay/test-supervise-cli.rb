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

  LIVE_AGENT = <<~'RUBY'
    require 'json'

    def receive
      JSON.parse(STDIN.readline)
    end

    def send_frame(message)
      puts JSON.generate(message)
    end

    def rpc_reply(method, result = {})
      input = receive
      abort "wrong request" unless input['method'] == method
      send_frame(id: input.fetch('id'), result: result)
      input.fetch('params')
    end

    def mcp_request(id, method, params)
      send_frame(type: 'control_request', request_id: id, request: {
        subtype: 'mcp_message', server_name: 'workrelay', message: {
          jsonrpc: '2.0', id: id, method: method, params: params
        }
      })
      response = receive.fetch('response')
      abort 'wrong MCP reply' unless response.values_at('request_id', 'subtype') == [id, 'success']

      response.dig('response', 'mcp_response', 'result')
    end

    STDOUT.sync = true
    abort 'wrong original workspace' unless Dir.pwd == ENV.fetch('SUPERVISE_FIXTURE_WORK')
    approved = File.binread('report.md')
    File.binwrite('report.md', 'stale report')
    if File.basename($PROGRAM_NAME) == 'codex'
      abort 'expected private app server' unless (['app-server', '--stdio'] - ARGV).empty?
      rpc_reply('initialize')
      abort 'expected initialization notification' unless receive.fetch('method') == 'initialized'
      rpc_reply('config/read', config: {})
      sandbox = { type: 'workspaceWrite', writableRoots: [Dir.pwd], networkAccess: false,
                  excludeTmpdirEnvVar: true, excludeSlashTmp: true }
      params = rpc_reply('thread/start', thread: { id: 'thread', cwd: Dir.pwd, ephemeral: true },
                         sandbox: sandbox, approvalPolicy: 'never', modelProvider: 'openai',
                         runtimeWorkspaceRoots: [Dir.pwd])
      abort 'unexpected tool list' unless params.fetch('dynamicTools').map { |tool| tool['name'] } == ['workrelay_verify']
      turn = rpc_reply('turn/start', turn: { id: 'turn' })
      abort 'unsafe sandbox' unless turn['approvalPolicy'] == 'never' && turn['sandboxPolicy'] == JSON.parse(JSON.generate(sandbox))
      send_frame(id: 'check', method: 'item/tool/call', params: {
        threadId: 'thread', turnId: 'turn', callId: 'call', tool: 'workrelay_verify', namespace: nil, arguments: {}
      })
      response = receive
      abort 'wrong tool reply' unless response['id'] == 'check'
      feedback = response.dig('result', 'contentItems', 0, 'text')
    else
      abort 'unexpected Claude privileges' unless (%w[--restricted --strict-mcp-config dontAsk] - ARGV).empty?
      init = receive
      abort 'unexpected SDK servers' unless init.dig('request', 'sdkMcpServers') == ['workrelay']
      mcp_request('mcp-init', 'initialize', protocolVersion: '2025-11-25')
      send_frame(type: 'control_response', response: { subtype: 'success', request_id: init.fetch('request_id') })
      abort 'missing task prompt' unless receive['type'] == 'user'
      tools = mcp_request('list', 'tools/list', {}).fetch('tools')
      abort 'unexpected tool list' unless tools.map { |tool| tool['name'] } == ['verify']
      send_frame(type: 'system', subtype: 'init', cwd: Dir.pwd, session_id: 'session', permissionMode: 'dontAsk',
                 tools: %w[Read Glob Grep Edit Write mcp__workrelay__verify],
                 mcp_servers: [{ name: 'workrelay', status: 'connected', source: 'sdk' }])
      response = mcp_request('check', 'tools/call', name: 'verify', arguments: {})
      feedback = response.dig('content', 0, 'text')
    end

    repair = JSON.parse(feedback)
    abort 'wrong failures' unless repair['action'] == 'repair' && repair.fetch('failures').map { |row| row['id'] } == ['report']
    abort 'missing unchanged-commit guidance' unless repair['recheck'].is_a?(String) && !repair['recheck'].empty?
    if ENV['SUPERVISE_FIXTURE_LEGACY']
      abort 'unexpected diagnosis' if repair.key?('regression')
    else
      diagnosis = repair.fetch('regression')
      abort 'incorrect diagnosis' unless diagnosis.values_at('criterion', 'classification') == ['report', 'detected_regression']
      abort 'existing test should be reused' unless diagnosis.fetch('advice').include?('existing tests unchanged')
    end
    File.binwrite('report.md', approved)
    File.open(ENV.fetch('SUPERVISE_FIXTURE_TRACE'), 'a') { |io| io.puts('in-turn restore') }
    if File.basename($PROGRAM_NAME) == 'codex'
      send_frame(method: 'item/completed', params: {
        threadId: 'thread', turnId: 'turn', item: { type: 'agentMessage', text: 'WORKRELAY_DONE' }
      })
      send_frame(method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } })
    else
      send_frame(type: 'result', session_id: 'session', subtype: 'success', is_error: false,
                 permission_denials: [], result: 'WORKRELAY_DONE')
    end
  RUBY

  LIVE_VALIDATOR = <<~'RUBY'
    require 'json'
    STDERR.reopen(ENV.fetch('SUPERVISE_FIXTURE_TRACE') + '.error', 'a')

    plan = JSON.parse(STDIN.read)
    original = ENV.fetch('SUPERVISE_FIXTURE_WORK')
    head = ENV.fetch('SUPERVISE_FIXTURE_HEAD')
    abort 'wrong candidate HEAD' unless IO.popen(['git', 'rev-parse', 'HEAD'], &:read).strip == head
    snapshot = Dir.pwd != original
    if snapshot
      abort 'snapshot workspace writable' unless (File.stat('report.md').mode & 0o222).zero?
      abort 'wrong snapshot content' unless File.binread('report.md') == 'stale report'
      abort 'independent file required' if File.identical?('report.md', File.join(original, 'report.md'))
      abort 'expected working-tree revision' unless /\A[0-9a-f]{64}\z/.match?(plan.fetch('revision'))
    else
      abort 'final check must use the original commit' unless plan.fetch('revision') == head
      abort 'final candidate differs from the commit' unless File.binread('report.md') == IO.popen(['git', 'show', 'HEAD:report.md'], &:read)
    end
    ids = plan.fetch('criteria').map { |criterion| criterion['id'] }.sort
    abort "unexpected independent criteria: #{ids.inspect}" unless ids == %w[profile-1 report scope]
    File.open(ENV.fetch('SUPERVISE_FIXTURE_TRACE'), 'a') { |io| io.puts(snapshot ? 'snapshot verify' : 'final verify') }
    checks = plan.fetch('criteria').map do |criterion|
      id = criterion.fetch('id')
      { id: id, status: snapshot && id == 'report' ? 'fail' : 'pass', evidence: 'Checked independently.' }
    end
    if snapshot && !ENV['SUPERVISE_FIXTURE_LEGACY']
      id = ENV['SUPERVISE_FIXTURE_INVALID'] ? 'scope' : 'report'
      puts JSON.generate(checks: checks, regression: { criterion: id, baseline: 'fail', candidate: 'fail', control: 'pass' })
    else
      puts JSON.generate(checks)
    end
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

  def live_repair(provider, invalid: false, legacy: false)
    @env['SUPERVISE_FIXTURE_HEAD'] = @sha
    @env['SUPERVISE_FIXTURE_INVALID'] = '1' if invalid
    @env['SUPERVISE_FIXTURE_LEGACY'] = '1' if legacy
    executable(File.join(@bin, provider), LIVE_AGENT)
    executable(@validator, LIVE_VALIDATOR)
    stdout, stderr, status = cli(*supervise_args(provider), '--live-verification')
    trace = File.exist?(@trace) ? File.readlines(@trace, chomp: true) : []
    result = JSON.parse(stdout)
    intake = WorkRelayVerify.intake_snapshot(@intake)
    run_ids = WorkRelayVerify.task_run_ids(intake)
    if invalid
      assert(!status.success? && result.values_at('state', 'reason') == %w[needs_input validation_failed],
             "Mismatched regression evidence reached the model: #{stdout} #{stderr}")
      assert(trace == ['snapshot verify'] && run_ids.empty?, 'Invalid evidence caused repair or final verification.')
      return
    end

    diagnostic = File.exist?(@trace + '.error') ? File.read(@trace + '.error') : ''
    assert(status.success? && stderr.empty?, "Live supervision failed: #{stdout} #{stderr} #{trace.inspect} #{diagnostic}")
    assert(result.values_at('state', 'provider', 'restarts', 'repairs') == ['verified', provider, 0, 1], 'Unexpected final state.')
    assert(trace == ['snapshot verify', 'in-turn restore', 'final verify'], 'The final check did not follow the repair.')
    assert(result['reverifiedCommit'] == @sha, 'Missing fresh verification of the original clean commit.')
    assert(run_ids.size == 2 && run_ids.include?(result.fetch('run')), 'Missing independent post-repair run.')
    final = WorkRelayVerify.read_run(intake, result.fetch('run'))
    failed = WorkRelayVerify.read_run(intake, (run_ids - [result.fetch('run')]).fetch(0))
    assert(final.values_at('state', 'revision') == ['completed', @sha], 'The previous commit was not verified again.')
    assert(failed['state'] == 'blocked' && failed.fetch('revision').length == 64, 'The failed candidate was not recorded.')
    assert(git('rev-parse', 'HEAD').strip == @sha && git('status', '--porcelain').empty?,
           'Repair left new changes or a commit.')
  end
end

Dir.mktmpdir('workrelay-supervise-workspace-') do |tmp|
  SuperviseCliTest.new(File.realpath(tmp)).unsupported_checkout
  puts 'PASS: an unsupported workspace cannot dispatch an agent'
end

%w[codex claude].each do |provider|
  Dir.mktmpdir('workrelay-supervise-live-') do |tmp|
    SuperviseCliTest.new(File.realpath(tmp)).live_repair(provider)
    puts "PASS: #{provider} uses a live snapshot and rechecks the unchanged commit"
  end
end

Dir.mktmpdir('workrelay-supervise-live-invalid-') do |tmp|
  SuperviseCliTest.new(File.realpath(tmp)).live_repair('codex', invalid: true)
  puts 'PASS: mismatched independent regression evidence blocks same-turn repair'
end

Dir.mktmpdir('workrelay-supervise-live-legacy-') do |tmp|
  SuperviseCliTest.new(File.realpath(tmp)).live_repair('codex', legacy: true)
  puts 'PASS: live snapshot verification accepts the original validator array format'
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
