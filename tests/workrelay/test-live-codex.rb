# frozen_string_literal: true

require_relative '../../skills/workrelay/scripts/lib/live_codex'

module LiveCodexTest
  Adapter = WorkRelayLiveCodex
  WORKSPACE = '/private/tmp/workrelay-live-codex'
  THREAD = 'thread-1'
  TURN = 'turn-1'

  class Conversation
    attr_reader :sent

    def initialize(messages)
      @messages = messages
      @sent = []
    end

    def send_json(message)
      @sent << message
    end

    def receive_json
      @messages.shift || raise('Unexpected read past scripted messages')
    end
  end

  module_function

  def assert(condition, message)
    raise message unless condition
  end

  def setup_events(approval: 'never', provider: 'openai', roots: [WORKSPACE])
    [{ 'id' => 1, 'result' => {} },
     { 'id' => 2, 'result' => { 'config' => { 'mcp_servers' => {
       'example' => { 'enabled' => true, 'command' => 'unused-test-command' },
       'remote' => { 'enabled' => true, 'url' => 'https://example.invalid/private' }
     } } } },
     { 'id' => 3, 'result' => { 'thread' => { 'id' => THREAD, 'cwd' => WORKSPACE, 'ephemeral' => true },
                               'sandbox' => Adapter.sandbox(WORKSPACE), 'approvalPolicy' => approval,
                               'modelProvider' => provider, 'runtimeWorkspaceRoots' => roots } },
     { 'id' => 4, 'result' => { 'turn' => { 'id' => TURN } } }]
  end

  def request(id: 10, call: 'call-1', thread: THREAD, args: {}, tool: Adapter::TOOL)
    { 'id' => id, 'method' => 'item/tool/call',
      'params' => { 'threadId' => thread, 'turnId' => TURN, 'tool' => tool, 'callId' => call,
                    'namespace' => nil, 'arguments' => args } }
  end

  def complete_message(text, thread: THREAD)
    { 'method' => 'item/completed', 'params' => { 'threadId' => thread, 'turnId' => TURN,
                                                 'item' => { 'type' => 'agentMessage', 'text' => text } } }
  end

  def complete_turn(status = 'completed', turn: TURN)
    { 'method' => 'turn/completed', 'params' => { 'threadId' => THREAD, 'turn' => { 'id' => turn, 'status' => status } } }
  end

  def execute(messages, expected, callback_count)
    count = 0
    io = Conversation.new(messages)
    actual = Adapter.run(io, WORKSPACE, 'Make the requested change') do |*args|
      assert(args.empty?, 'The model supplied arguments to the verifier')
      count += 1
      'Independent result'
    end
    assert(actual == expected, "Unexpected outcome #{actual}")
    assert(count == callback_count, "Unexpected callback count #{count}")
    io
  end

  def successful
    io = execute(setup_events + [request, request(id: 11, call: 'call-2'),
                                 complete_message('WORKRELAY_DONE'), complete_turn], :completed, 2)
    config = io.sent[3].dig('params', 'config')
    assert(config['mcp_servers'] == {
      'example' => { 'enabled' => false, 'required' => false, 'command' => '/usr/bin/false', 'args' => [] },
      'remote' => { 'enabled' => false, 'required' => false, 'url' => 'http://127.0.0.1:1' }
    },
           'Enabled MCP configuration was inherited')
    options = io.sent[3].fetch('params')
    assert(options['dynamicTools'].map { |spec| spec['name'] } == [Adapter::TOOL], 'Unexpected dynamic tools')
    assert(io.sent[4].dig('params', 'sandboxPolicy') == Adapter.sandbox(WORKSPACE), 'Turn isolation is missing')
    assert(io.sent[5] == { 'id' => 10, 'result' => { 'success' => true, 'contentItems' => [
      { 'type' => 'inputText', 'text' => 'Independent result' }
    ] } }, 'Verification response did not match the pending request')
  end
end

LiveCodexTest.successful
puts 'PASS: Codex requests and receives independent verification within one turn'

startup = LiveCodexTest.setup_events
early_ok = LiveCodexTest.request(id: 4)
early_io = LiveCodexTest.execute(startup[0...-1] + [early_ok, startup.last,
  LiveCodexTest.complete_message('WORKRELAY_DONE'), LiveCodexTest.complete_turn], :completed, 1)
LiveCodexTest.assert(early_io.sent.last['id'] == early_ok['id'], 'Early call lost its response ID')
early_mismatch = LiveCodexTest.request(thread: 'other')
LiveCodexTest.execute(startup[0...-1] + [early_mismatch, startup.last], :failed, 0)
limit = WorkRelayLiveCodex::EARLY_EVENT_LIMIT
LiveCodexTest.execute(startup[0...-1] + Array.new(limit + 1, early_ok), :failed, 0)
puts 'PASS: early tool requests wait for the active turn ID and have a bounded queue'

[
  [LiveCodexTest.request(thread: 'unrelated'), 0],
  [LiveCodexTest.request(tool: 'unknown'), 0],
  [LiveCodexTest.request(args: { 'command' => 'ignored' }), 0],
  [[LiveCodexTest.request, LiveCodexTest.request(id: 11)], 1],
  [[LiveCodexTest.request, LiveCodexTest.request(call: 'call-2')], 1]
].each do |events, calls|
  LiveCodexTest.execute(LiveCodexTest.setup_events + (events.is_a?(Array) ? events : [events]), :failed, calls)
end
puts 'PASS: unbound, repeated and invalid tool calls fail without invoking verification'

approval = LiveCodexTest.request.merge('method' => 'item/permissions/requestApproval')
LiveCodexTest.execute(LiveCodexTest.setup_events + [approval], :needs_input, 0)
LiveCodexTest.execute(LiveCodexTest.setup_events(approval: 'on-request'), :failed, 0)
LiveCodexTest.execute(LiveCodexTest.setup_events(provider: 'unknown'), :failed, 0)
LiveCodexTest.execute(LiveCodexTest.setup_events(roots: [LiveCodexTest::WORKSPACE, '/unrelated']), :failed, 0)
puts 'PASS: permission requests stop and mismatched provider or approval policy fails before starting a turn'

[
  [LiveCodexTest.complete_message('WORKRELAY_NEEDS_INPUT'), LiveCodexTest.complete_turn, :needs_input],
  [LiveCodexTest.complete_message('WORKRELAY_DONE', thread: 'elsewhere'), LiveCodexTest.complete_turn, :failed],
  [LiveCodexTest.complete_message('WORKRELAY_DONE'), LiveCodexTest.complete_turn(turn: 'elsewhere'), :failed],
  [LiveCodexTest.complete_message('WORKRELAY_DONE'), LiveCodexTest.complete_turn('interrupted'), :interrupted]
].each do |message, completed, outcome|
  LiveCodexTest.execute(LiveCodexTest.setup_events + [message, completed], outcome, 0)
end
LiveCodexTest.execute(LiveCodexTest.setup_events + [LiveCodexTest.complete_message('WORKRELAY_DONE'),
                                                  LiveCodexTest.request, LiveCodexTest.complete_turn], :failed, 1)
puts 'PASS: final completion is bound to the active turn and follows the last tool response'
