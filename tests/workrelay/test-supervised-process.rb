# frozen_string_literal: true

require 'rbconfig'
require 'tmpdir'
require_relative '../../skills/workrelay/scripts/lib/supervised_process'

def assert(condition, description)
  raise description unless condition
end

def raises(expected)
  yield
rescue expected => error
  error
else
  raise "Expected #{expected}"
end

ruby = RbConfig.ruby
Dir.mktmpdir('workrelay-process-') do |workspace|
  workspace = File.realpath(workspace)
  runner = WorkRelayProcess.new(workspace, timeout: 5)
  literal = '$(touch command-was-expanded)'
  script = 'warn "private stderr"; puts Dir.pwd, ARGV.fetch(0); print STDIN.read; exit 7'
  status, output = runner.call([ruby, '-e', script, literal], 'private input')
  assert(status.exitstatus == 7, 'Child exit status was not preserved.')
  assert(output == "#{workspace}\n#{literal}\nprivate input", 'Child streams, workspace or argv differ.')
  assert(!File.exist?(File.join(workspace, 'command-was-expanded')), 'An argv element was interpreted as shell.')
  puts 'PASS: executes argv in the workspace, sends private stdin and suppresses stderr'

  # Both directions must make progress while the other pipe exceeds capacity.
  script = 'STDOUT.write("x" * 200_000); print STDIN.read.bytesize'
  status, output = runner.call([ruby, '-e', script], 'a' * 200_000)
  assert(status.success? && output == ('x' * 200_000) + '200000', 'Concurrent pipe traffic was lost.')
  status, output = runner.call([ruby, '-e', 'STDIN.close; print "closed"'], 'a' * 200_000)
  assert(status.success? && output == 'closed', 'Child input close lost remaining stdout.')
  puts 'PASS: drains stdout while writing stdin and tolerates early stdin closure'

  status, = runner.call([ruby, '-e', 'Process.kill("TERM", Process.pid)'], '')
  assert(status.signaled? && status.termsig == Signal.list.fetch('TERM'), 'Signal status was lost.')
  error = raises(WorkRelayProcess::Failed) { runner.call(['private non-existent executable'], '') }
  assert(!error.message.include?('private') && error.cause.nil?, 'Spawn error exposed private data.')
  error = raises(WorkRelayProcess::Failed) do
    runner.call([ruby, '-e', 'loop { STDOUT.write("private" * 16384) }'], '')
  end
  assert(!error.message.include?('private'), 'Output limit error exposed child output.')
  puts 'PASS: preserves signal exits, bounds output and conceals failed child diagnostics'

  deadline_runner = WorkRelayProcess.new(workspace, timeout: 0.3)
  raises(WorkRelayProcess::TimedOut) { deadline_runner.call([ruby, '-e', 'STDOUT.close; sleep 30'], '') }
  puts 'PASS: timeout also applies after the child closes stdout'

  # A provider may leave a helper running even after returning its own exit
  # status. Exercise both inherited and redirected stdout in each exit path.
  cleanup_runner = WorkRelayProcess.new(workspace, timeout: 1)
  markers = %w[normal-inherited normal-redirected signal-inherited signal-redirected]
  markers.each do |marker|
    script = <<~RUBY
      options = ARGV.first.end_with?('redirected') ? { out: File::NULL } : {}
      spawn(RbConfig.ruby, '-e', 'sleep 1.5; File.write(ARGV.fetch(0), "escaped")', ARGV.fetch(0), **options)
      STDOUT.sync = true
      puts 'finished'
      Process.kill('TERM', Process.pid) if ARGV.first.start_with?('signal')
    RUBY
    status, output = cleanup_runner.call([ruby, '-e', script, marker], '')
    expected = marker.start_with?('signal') ? status.termsig == Signal.list.fetch('TERM') : status.success?
    assert(expected && output == "finished\n", 'Cleanup discarded the direct process result.')
  end
  sleep 1.6
  assert(markers.none? { |marker| File.exist?(File.join(workspace, marker)) },
         'The child exited but a descendant kept running.')
  puts 'PASS: normal and signaled exits stop descendants and preserve stdout'

  started = File.join(workspace, 'started')
  side_effect = File.join(workspace, 'escaped')
  script = <<~RUBY
    child = spawn(RbConfig.ruby, '-e', 'sleep 1; File.write(ARGV.fetch(0), "escaped")', ARGV.fetch(1))
    File.write(ARGV.fetch(0), Process.pid.to_s)
    Process.wait(child)
  RUBY
  thread = Thread.new do
    until File.exist?(started)
      sleep 0.01
    end
    runner.cancel!
  end
  begin
    raises(WorkRelayProcess::Cancelled) { runner.call([ruby, '-e', script, started, side_effect], '') }
  ensure
    thread.kill
    thread.join
  end
  assert(runner.cancelled?, 'Cancellation was not latched.')
  raises(Errno::ESRCH) { Process.kill(0, Integer(File.read(started))) }
  sleep 1.1
  assert(!File.exist?(side_effect), 'Cancellation left a descendant running.')
  raises(WorkRelayProcess::Cancelled) { runner.call([ruby, '-e', 'raise "should not start"'], '') }
  puts 'PASS: cancellation reaps the child, terminates its group and prevents another launch'
end

Dir.mktmpdir('workrelay-conversation-') do |workspace|
  runner = WorkRelayProcess.new(workspace, timeout: 4)
  script = <<~'RUBY'
    require 'json'
    STDOUT.sync = true
    puts JSON.generate('ready' => 'x' * 200_000)
    puts JSON.generate('size' => JSON.parse(STDIN.gets).fetch('message').bytesize, 'pid' => Process.pid)
    response = JSON.parse(STDIN.gets)
    puts JSON.generate('verified' => response.fetch('verified'))
    sleep 30
  RUBY
  pid, answer = runner.converse([ruby, '-e', script]) do |channel|
    channel.send_json('message' => 'y' * 200_000)
    assert(channel.receive_json == { 'ready' => 'x' * 200_000 }, 'Stdout stalled while sending JSON.')
    reply = channel.receive_json
    assert(reply.fetch('size') == 200_000, 'Input was truncated.')
    status, result = runner.call([ruby, '-e', 'print "result"'], '')
    assert(status.success?, 'Independent nested child failed.')
    channel.send_json('verified' => result)
    [reply.fetch('pid'), channel.receive_json]
  end
  assert(answer == { 'verified' => 'result' }, 'The same child did not receive the result.')
  raises(Errno::ESRCH) { Process.kill(0, pid) }
  puts 'PASS: exchanges bounded JSON while an independent nested command runs and reaps the child'

  ["[]\n", "{bad}\n", %({"task":{"id":1,"id":2}}\n), '{"partial":true}', "\xff\n".b].each do |value|
    error = raises(WorkRelayProcess::Failed) do
      source = 'STDOUT.binmode; STDOUT.write(' + value.dump + ')'
      runner.converse([ruby, '-e', source]) { |channel| channel.receive_json }
    end
    assert(error.cause.nil?, 'JSON parser error exposed child output.')
  end
  error = raises(WorkRelayProcess::Failed) do
    runner.converse([ruby, '-e', 'loop { STDOUT.write("private" * 16384) }']) { |channel| channel.receive_json }
  end
  assert(error.message == 'Child process output exceeded the limit.', 'The conversation output limit did not apply.')
  %w[TERM HUP KILL INT].each do |signal|
    expected = signal == 'INT' ? WorkRelayProcess::Cancelled : WorkRelayProcess::Interrupted
    raises(expected) do
      runner.converse([ruby, '-e', 'Process.kill(ARGV.fetch(0), Process.pid)', signal]) { |channel| channel.receive_json }
    end
  end
  puts 'PASS: rejects malformed, oversized and non-object messages and classifies interrupted providers'

  deadline_runner = WorkRelayProcess.new(workspace, timeout: 0.5)
  deadline_marker = File.join(workspace, 'late-validator')
  raises(WorkRelayProcess::TimedOut) do
    deadline_runner.converse([ruby, '-e', 'sleep 30']) do
      sleep 0.3
      deadline_runner.call([ruby, '-e', 'sleep 0.28; File.write(ARGV.fetch(0), "late")', deadline_marker], '')
    end
  end
  assert(!File.exist?(deadline_marker), 'The nested validator ran past the conversation deadline.')

  started = File.join(workspace, 'interaction')
  marker = File.join(workspace, 'descendant')
  script = <<~'RUBY'
    spawn(RbConfig.ruby, '-e', 'sleep 1; File.write(ARGV.fetch(0), "escaped")', ARGV.fetch(1))
    File.write(ARGV.fetch(0), Process.pid.to_s)
    sleep 30
  RUBY
  thread = Thread.new do
    until File.exist?(started)
      sleep 0.01
    end
    runner.cancel!
  end
  begin
    raises(WorkRelayProcess::Cancelled) do
      runner.converse([ruby, '-e', script, started, marker]) { |channel| channel.receive_json }
    end
  ensure
    thread.kill
    thread.join
  end
  raises(Errno::ESRCH) { Process.kill(0, Integer(File.read(started))) }
  sleep 1.1
  assert(!File.exist?(marker), 'Interactive cancellation left a descendant running.')
  puts 'PASS: shares the deadline across nested validation and stops descendants on cancellation'
end
