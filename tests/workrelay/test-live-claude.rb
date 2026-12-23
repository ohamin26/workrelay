# frozen_string_literal: true

require_relative '../../skills/workrelay/scripts/lib/live_claude'

module LiveClaudeTest
  Adapter = WorkRelayLiveClaude
  def self.assert(condition, message)
    raise message unless condition
  end

  class Stream
    attr_reader :sent

    def initialize(frames)
      @frames = frames.dup
      @sent = []
    end

    def send_json(frame)
      @sent << frame
    end

    def receive_json
      @frames.shift || raise('Missing controller output')
    end
  end

  def self.control(id, method, params = nil, rpc_id: id)
    message = { 'jsonrpc' => '2.0', 'method' => method }
    message['id'] = rpc_id if rpc_id
    message['params'] = params if params
    { 'type' => 'control_request', 'request_id' => id,
      'request' => { 'subtype' => 'mcp_message', 'server_name' => 'workrelay', 'message' => message } }
  end

  def self.ready
    [
      control('init', 'initialize', { 'protocolVersion' => '2025-11-25' }),
      { 'type' => 'control_response', 'response' => { 'subtype' => 'success', 'request_id' => 'workrelay-initialize' } },
      control('notification', 'notifications/initialized', rpc_id: nil),
      control('list', 'tools/list'),
      { 'type' => 'system', 'subtype' => 'init', 'cwd' => '/fixture', 'session_id' => 'current-session',
        'permissionMode' => 'dontAsk', 'tools' => %w[Edit Glob Grep Read Write mcp__workrelay__verify],
        'mcp_servers' => [{ 'name' => 'workrelay', 'status' => 'connected', 'source' => 'sdk' }] }
    ]
  end

  def self.verify(id, args = {})
    control(id, 'tools/call', { 'name' => 'verify', 'arguments' => args,
                                '_meta' => { 'progressToken' => id, 'claudecode/toolUseId' => "toolu_#{id}" } })
  end

  def self.result(marker, denials: [])
    { 'type' => 'result', 'session_id' => 'current-session', 'subtype' => 'success',
      'is_error' => false, 'permission_denials' => denials, 'result' => marker }
  end

  def self.run
    argv = Adapter.argv
    configs = JSON.parse(argv.fetch(argv.index('--mcp-config') + 1))
    assert(configs == { 'mcpServers' => { 'workrelay' => { 'type' => 'sdk', 'name' => 'workrelay' } } },
           'Restricted config added a process or an external server.')
    assert(%w[--restricted --strict-mcp-config --no-session-persistence].all? { |flag| argv.include?(flag) },
           'Restricted session flags changed.')

    stream = Stream.new(ready + [verify('fail'), verify('pass'), result('WORKRELAY_DONE')])
    feedback = ['{"status":"repair","failures":["test"]}', '{"status":"provisional_pass"}']
    calls = 0
    outcome = Adapter.run(stream, '/fixture', 'Task input') do
      verdict = feedback.fetch(calls)
      calls += 1
      verdict
    end
    assert(outcome == :completed && calls == 2, 'Valid in-turn verification did not complete.')
    prompts = stream.sent.select { |frame| frame['type'] == 'user' }
    assert(prompts.map { |frame| frame.dig('message', 'content') } == ['Task input'], 'Tool response became a user prompt.')
    responses = stream.sent.last(2).map do |frame|
      frame.dig('response', 'response', 'mcp_response', 'result', 'content', 0, 'text')
    end
    assert(responses == feedback, 'Host output was not returned through matching tools.')
    puts 'PASS: restricted Claude returns two verdicts as tool responses within a single turn'

    bad_frames = [
      ready + [verify('arguments', { 'path' => 'unapproved' })],
      ready + [control('wrong-tool', 'tools/call', { 'name' => 'other', 'arguments' => {} })],
      ready + [verify('bad-server').tap { |f| f['request']['server_name'] = 'other' }],
      ready + [{ 'type' => 'control_request', 'request_id' => 'hook', 'request' => { 'subtype' => 'hook_callback' } }],
      ready.take(4) + [verify('early')],
      ready.take(4) + [ready.last.merge('tools' => ready.last['tools'] + ['Bash'])],
      ready.take(4) + [ready.last.merge('permissionMode' => 'bypassPermissions')],
      ready + [result('WORKRELAY_DONE').merge('session_id' => 'wrong-session')]
    ]
    bad_frames.each do |frames|
      status = Adapter.run(Stream.new(frames), '/fixture', 'Task input') { raise 'Unauthorized call yielded.' }
      assert(status == :failed, 'Unexpected frame did not fail closed.')
    end
    repeated_tool = verify('different')
    repeated_tool['request']['message']['params']['_meta']['claudecode/toolUseId'] = 'toolu_once'
    [verify('once'), repeated_tool].each do |repeated|
      duplicate_count = 0
      status = Adapter.run(Stream.new(ready + [verify('once'), repeated]), '/fixture', 'Task input') do
        duplicate_count += 1
        'fixture'
      end
      assert(status == :failed && duplicate_count == 1, 'Duplicate request invoked the verifier.')
    end
    puts 'PASS: unauthorized, premature and duplicate Claude tool requests fail closed'

    denied = Stream.new(ready + [result('WORKRELAY_DONE', denials: [{ 'tool_name' => 'Edit' }])])
    assert(Adapter.run(denied, '/fixture', 'Task input') == :needs_input, 'A denial returned success.')
    needs_input = Stream.new(ready + [result('WORKRELAY_NEEDS_INPUT')])
    assert(Adapter.run(needs_input, '/fixture', 'Task input') == :needs_input, 'Needs-input marker was lost.')
    false_completion = Stream.new(ready + [result('text WORKRELAY_DONE')])
    assert(Adapter.run(false_completion, '/fixture', 'Task input') == :failed, 'Non-exact marker was accepted.')
    puts 'PASS: Claude completions validate the session, result status and exact marker'
  end
end

LiveClaudeTest.run
