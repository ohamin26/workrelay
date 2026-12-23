# frozen_string_literal: true

require 'json'

module WorkRelayAgent
  COMPLETION_MARKERS = {
    'WORKRELAY_DONE' => :completed,
    'WORKRELAY_NEEDS_INPUT' => :needs_input
  }.freeze

  module_function

  # The supervisor supplies the working directory and the request on stdin.
  # Surrounding machine and managed provider policies remain in force.
  def argv(provider)
    case provider
    when 'codex'
      [
        'codex', '--no-daemon', '-a', 'never', 'exec', '--sandbox', 'workspace-write', '--ephemeral', '--json',
        '--ignore-user-config', '--disable', 'hooks', '--disable', 'apps', '--disable', 'plugins',
        '--disable', 'multi_agent', '--disable', 'multi_agent_v2', '--disable', 'memories',
        '-c', 'mcp_servers={}', '-c', 'web_search="disabled"',
        '-c', 'sandbox_workspace_write.network_access=false', '-c', 'sandbox_workspace_write.writable_roots=[]',
        '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
        '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true', '-'
      ]
    when 'claude'
      [
        'claude', '--print', '--output-format', 'json', '--no-session-persistence',
        '--restricted', '--permission-mode', 'dontAsk',
        '--tools', 'Read,Glob,Grep,Edit,Write', '--allowedTools', 'Edit(*),Write(*)',
        '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
        '--', 'Follow the WorkRelay task instructions supplied on stdin.'
      ]
    else
      raise ArgumentError, 'Unknown supervised agent provider.'
    end
  end

  def outcome(provider, status, output)
    raise ArgumentError, 'Unknown supervised agent provider.' unless %w[codex claude].include?(provider)

    if status.signaled?
      signal = status.termsig
      return :cancelled if signal == Signal.list.fetch('INT')
      return :interrupted if %w[HUP TERM KILL].any? { |name| signal == Signal.list.fetch(name) }

      return :failed
    end
    return :cancelled if provider == 'claude' && status.exitstatus == 130 && output.strip.empty?
    # Claude handles SIGTERM and exits with 143 without returning a result.
    return :interrupted if provider == 'claude' && status.exitstatus == 143 && output.strip.empty?

    provider == 'codex' ? codex_outcome(status, output) : claude_outcome(status, output)
  rescue JSON::ParserError, EncodingError
    :failed
  end

  def marker(value)
    COMPLETION_MARKERS.fetch(value.is_a?(String) ? value.strip : nil, :failed)
  end

  def codex_outcome(status, output)
    return :failed unless status.success?

    message = nil
    completed = false
    output.each_line do |line|
      next if line.strip.empty?

      event = JSON.parse(line)
      return :failed unless event.is_a?(Hash) && event['type'].is_a?(String) && !completed

      case event['type']
      when 'error', 'turn.failed'
        return :failed
      when 'item.completed'
        item = event['item']
        return :failed unless item.is_a?(Hash)

        message = item['text'] if item['type'] == 'agent_message'
      when 'turn.completed'
        completed = true
      end
    end
    completed ? marker(message) : :failed
  end

  def claude_outcome(status, output)
    event = JSON.parse(output)
    return :failed unless event.is_a?(Hash) && event['type'] == 'result'

    denials = event.fetch('permission_denials', [])
    return :failed unless denials.is_a?(Array)
    return :needs_input unless denials.empty?
    return :failed unless status.success? && event['subtype'] == 'success' && event['is_error'].equal?(false)

    marker(event['result'])
  end
end
