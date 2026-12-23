# frozen_string_literal: true

require 'rbconfig'
require_relative '../../skills/workrelay/scripts/lib/supervised_agent'

class SupervisedAgentTest
  DONE = 'WORKRELAY_DONE'
  NEEDS_INPUT = 'WORKRELAY_NEEDS_INPUT'

  def assert_equal(expected, actual)
    raise "Expected #{expected.inspect}, received #{actual.inspect}" unless expected == actual
  end

  def assert_raises(error)
    yield
    raise "Expected #{error}"
  rescue error
    nil
  end

  def status(code)
    @statuses ||= {}
    @statuses[code] ||= child("exit #{code}")
  end

  def child(script)
    pid = Process.spawn(RbConfig.ruby, '-e', script, out: File::NULL, err: File::NULL)
    Process.wait2(pid).last
  end

  def codex(*messages)
    events = [{ type: 'thread.started' }, { type: 'turn.started' }]
    messages.each do |message|
      events << { type: 'item.completed', item: { type: 'agent_message', text: message } }
    end
    events << { type: 'turn.completed', usage: { input_tokens: 101, cached_input_tokens: 52, output_tokens: 23 } }
    events.map { |event| JSON.generate(event) }.join("\n")
  end

  def claude(**fields)
    JSON.generate({ type: 'result', subtype: 'success', is_error: false,
                    result: DONE, permission_denials: [] }.merge(fields))
  end

  def test_explicit_argv_keeps_provider_controls_and_does_not_interpolate_request
    codex = WorkRelayAgent.argv('codex')
    assert_equal %w[codex --no-daemon -a never exec --sandbox workspace-write --ephemeral --json], codex.take(9)
    assert_equal '-', codex.last
    assert_equal true, codex.include?('sandbox_workspace_write.network_access=false')
    assert_equal true, codex.include?('--ignore-user-config')
    assert_equal false, codex.include?('--trust')
    claude = WorkRelayAgent.argv('claude')
    assert_equal 'claude', claude.first
    assert_equal true, claude.include?('--restricted')
    assert_equal true, claude.include?('dontAsk')
    assert_equal 'Read,Glob,Grep,Edit,Write', claude[claude.index('--tools') + 1]
    assert_equal '--', claude[-2]
    assert_equal false, claude.include?('--dangerously-skip-permissions')
    assert_raises(ArgumentError) { WorkRelayAgent.argv('other') }
  end

  def test_codex_requires_completion_event_and_exact_final_marker
    assert_equal :completed, WorkRelayAgent.outcome('codex', status(0), codex('Working', DONE))
    assert_equal :needs_input, WorkRelayAgent.outcome('codex', status(0), codex(DONE, NEEDS_INPUT))
    assert_equal :failed, WorkRelayAgent.outcome('codex', status(0), codex(DONE, 'Partial'))
    assert_equal :failed, WorkRelayAgent.outcome('codex', status(0), codex(DONE).lines[0...-1].join)
    assert_equal :failed, WorkRelayAgent.outcome('codex', status(0), codex(DONE) + "\n{}")
    assert_equal :failed, WorkRelayAgent.outcome('codex', status(0), codex("quoted #{DONE}"))
    assert_equal :failed, WorkRelayAgent.outcome('codex', status(1), codex(DONE))
  end

  def test_codex_errors_and_malformed_results_cannot_complete
    failure = JSON.generate(type: 'error', message: 'A restricted operation was denied.')
    assert_equal :failed, WorkRelayAgent.outcome('codex', status(0), "#{failure}\n#{codex(DONE)}")
    terminal = JSON.generate(type: 'turn.failed', error: { message: 'Turn failed' })
    assert_equal :failed, WorkRelayAgent.outcome('codex', status(0), "#{terminal}\n#{codex(DONE)}")
    assert_equal :failed, WorkRelayAgent.outcome('codex', status(0), "invalid JSON\n#{codex(DONE)}")
  end

  def test_claude_honors_markers_permission_denials_and_cli_errors
    assert_equal :completed, WorkRelayAgent.outcome('claude', status(0), claude)
    assert_equal :needs_input, WorkRelayAgent.outcome('claude', status(0), claude(result: NEEDS_INPUT))
    denied = claude(permission_denials: [{ tool_name: 'Edit', tool_use_id: 'toolu_denied' }])
    assert_equal :needs_input, WorkRelayAgent.outcome('claude', status(1), denied)
    assert_equal :failed, WorkRelayAgent.outcome('claude', status(0), claude(is_error: true))
    assert_equal :failed, WorkRelayAgent.outcome('claude', status(0), claude(subtype: 'error_max_turns'))
    assert_equal :failed, WorkRelayAgent.outcome('claude', status(0), claude(permission_denials: false))
    assert_equal :failed, WorkRelayAgent.outcome('claude', status(1), claude)
    assert_equal :failed, WorkRelayAgent.outcome('claude', status(0), '[]')
  end

  def test_distinguishes_interruptions_cancellations_and_unknown_failures
    %w[codex claude].each do |provider|
      interrupted = child("Process.kill('TERM', Process.pid); sleep 5")
      assert_equal :interrupted, WorkRelayAgent.outcome(provider, interrupted, '')
      cancelled = child("Signal.trap('INT', 'DEFAULT'); Process.kill('INT', Process.pid); sleep 5")
      assert_equal :cancelled, WorkRelayAgent.outcome(provider, cancelled, '')
      assert_equal :failed, WorkRelayAgent.outcome(provider, status(2), '')
    end
    assert_equal :interrupted, WorkRelayAgent.outcome('claude', status(143), '')
    assert_equal :cancelled, WorkRelayAgent.outcome('claude', status(130), '')
    assert_equal :failed, WorkRelayAgent.outcome('claude', status(143), claude)
    assert_equal :failed, WorkRelayAgent.outcome('codex', status(143), '')
  end
end

suite = SupervisedAgentTest.new
SupervisedAgentTest.public_instance_methods(false).grep(/\Atest_/).sort.each do |name|
  suite.public_send(name)
  puts "PASS: #{name.to_s.delete_prefix('test_').tr('_', ' ')}"
end
