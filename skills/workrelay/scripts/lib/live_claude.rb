# frozen_string_literal: true

require 'json'
require_relative 'supervised_agent'

# One host-owned MCP tool over the Claude Code SDK control stream. The CLI
# stays in restricted mode and connects to the tool without a subprocess.
module WorkRelayLiveClaude
  SERVER = 'workrelay'
  TOOL = 'verify'
  MODEL_TOOL = "mcp__#{SERVER}__#{TOOL}".freeze
  FILE_TOOLS = %w[Read Glob Grep Edit Write].freeze
  INIT_ID = 'workrelay-initialize'
  VERSIONS = %w[2025-11-25 2025-06-18 2025-03-26 2024-11-05].freeze
  module_function

  def argv
    [
      'claude', '--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--no-session-persistence', '--restricted', '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
      '--tools', FILE_TOOLS.join(','), '--allowedTools', "Edit(*),Write(*),#{MODEL_TOOL}",
      '--strict-mcp-config', '--mcp-config', JSON.generate(mcpServers: { SERVER => { type: 'sdk', name: SERVER } })
    ]
  end

  def run(io, workspace, prompt, &verify)
    Session.new(io, workspace, verify).run(prompt)
  end

  class Session
    def initialize(io, workspace, verify)
      @io = io
      @workspace = workspace
      @verify = verify
      @seen_requests = {}
      @seen_calls = {}
      @seen_tool_uses = {}
    end

    def run(prompt)
      @io.send_json('type' => 'control_request', 'request_id' => INIT_ID,
                    'request' => { 'subtype' => 'initialize', 'sdkMcpServers' => [SERVER] })
      loop do
        frame = @io.receive_json
        return :failed unless frame.is_a?(Hash)

        case frame['type']
        when 'control_request'
          return :failed unless respond_to_control(frame)
        when 'control_response'
          return :failed if @prompt_sent || !send_prompt(frame['response'], prompt)
        when 'system'
          if frame['subtype'] == 'init'
            return :failed unless activate(frame)
          end
        when 'result'
          return outcome(frame)
        when 'control_cancel_request', 'error'
          return :failed
        end
      end
    end

    private

    def send_prompt(response, prompt)
      return false unless response.is_a?(Hash) && response.values_at('request_id', 'subtype') == [INIT_ID, 'success']

      @io.send_json('type' => 'user', 'session_id' => '', 'parent_tool_use_id' => nil,
                    'message' => { 'role' => 'user', 'content' => prompt })
      @prompt_sent = true
    end

    def activate(frame)
      return false if @session || !@prompt_sent || !@listed
      return false unless frame['session_id'].is_a?(String) && !frame['session_id'].empty?
      return false unless frame['cwd'] == @workspace && frame['permissionMode'] == 'dontAsk'
      tools = frame['tools']
      expected = FILE_TOOLS + [MODEL_TOOL]
      return false unless tools.is_a?(Array) && tools.length == expected.length && (expected - tools).empty?
      return false unless frame['mcp_servers'].is_a?(Array) && frame['mcp_servers'].length == 1

      server = frame['mcp_servers'].first
      return false unless server.is_a?(Hash) && server.values_at('name', 'status', 'source') == [SERVER, 'connected', 'sdk']

      @session = frame['session_id']
    end

    def outcome(frame)
      return :failed unless @session && frame['session_id'] == @session

      denials = frame['permission_denials']
      return :failed unless denials.is_a?(Array)
      return :needs_input unless denials.empty?
      return :failed unless frame['subtype'] == 'success' && frame['is_error'].equal?(false)

      WorkRelayAgent.marker(frame['result'])
    end

    def respond_to_control(frame)
      id = frame['request_id']
      request = frame['request']
      return false unless id.is_a?(String) && !id.empty? && !@seen_requests.key?(id)
      return false unless request.is_a?(Hash) && request.values_at('subtype', 'server_name') == ['mcp_message', SERVER]

      message = request['message']
      return false unless message.is_a?(Hash) && message['jsonrpc'] == '2.0'

      @seen_requests[id] = true
      value = mcp_result(message)
      return false unless value

      reply = { 'jsonrpc' => '2.0', 'result' => value }
      reply['id'] = message['id'] if message.key?('id')
      @io.send_json('type' => 'control_response',
                    'response' => { 'subtype' => 'success', 'request_id' => id,
                                    'response' => { 'mcp_response' => reply } })
      true
    end

    def mcp_result(message)
      if message['method'] == 'notifications/initialized'
        return {} if @initialized && !message.key?('id')

        return nil
      end
      id = message['id']
      return nil unless (id.is_a?(Integer) || id.is_a?(String)) && !@seen_calls.key?(id)

      @seen_calls[id] = true
      params = message['params']
      case message['method']
      when 'initialize'
        return nil if @initialized || !params.is_a?(Hash) || !VERSIONS.include?(params['protocolVersion'])

        @initialized = true
        { 'protocolVersion' => params['protocolVersion'], 'capabilities' => { 'tools' => {} },
          'serverInfo' => { 'name' => SERVER, 'version' => '1' } }
      when 'tools/list'
        return nil unless @initialized && (params.nil? || params == {})

        @listed = true
        { 'tools' => [{ 'name' => TOOL, 'description' => 'Ask WorkRelay to independently verify the current task. Takes no arguments.',
                        'inputSchema' => { 'type' => 'object', 'properties' => {}, 'additionalProperties' => false } }] }
      when 'tools/call'
        return nil unless @session && params.is_a?(Hash) && (params.keys - %w[name arguments _meta]).empty?
        return nil unless params['name'] == TOOL && params['arguments'] == {}
        return nil unless accept_tool_use(params['_meta'])

        content = @verify.call
        return nil unless content.is_a?(String)

        { 'content' => [{ 'type' => 'text', 'text' => content }] }
      end
    end

    def accept_tool_use(meta)
      return true if meta.nil?
      return false unless meta.is_a?(Hash)
      return true unless meta.key?('claudecode/toolUseId')

      id = meta['claudecode/toolUseId']
      return false unless id.is_a?(String) && !id.empty? && !@seen_tool_uses.key?(id)

      @seen_tool_uses[id] = true
    end
  end
  private_constant :Session
end
