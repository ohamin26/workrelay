# frozen_string_literal: true

require 'open3'
require 'rbconfig'
require_relative '../../skills/workrelay/scripts/lib/decision_notice'

def assert(condition, description)
  raise description unless condition
end

Dir.mktmpdir('workrelay-notice-') do |tmp|
  records = File.realpath(tmp)
  scripts = File.expand_path('../../skills/workrelay/scripts', __dir__)
  request = File.join(records, 'request.txt')
  File.write(request, "Private request marker\n")
  profile = File.join(records, 'profile.json')
  File.write(profile, JSON.generate(
    'schemaVersion' => 1, 'id' => 'test', 'version' => '1', 'sources' => ['file'],
    'workspace' => { 'mode' => 'current', 'path' => '.' }, 'recordsDir' => '.',
    'roles' => { 'implementer' => 'test', 'verifier' => 'test' },
    'verification' => [{ 'method' => 'Inspect output', 'outcome' => 'Correct output' }]
  ))
  _, err, status = Open3.capture3(RbConfig.ruby, File.join(scripts, 'intake.rb'), '--profile', profile,
                                 '--task', 'notice-test', '--file', request, '--record', chdir: records)
  assert(status.success?, err)
  receipt = File.join(records, 'notice-test.intake.json')
  intake = WorkRelayVerify.intake_snapshot(receipt)
  assert(WorkRelayNotice.read(intake).nil?, 'status exists before a task is started')

  # A new process performs each update, as it would after a supervisor restart.
  update = lambda do |state, reason, run: nil, provider: 'codex'|
    script = <<~RUBY
      intake = WorkRelayVerify.intake_snapshot(ARGV.fetch(0))
      options = JSON.parse(ARGV.fetch(1)).transform_keys(&:to_sym)
      puts JSON.generate(WorkRelayNotice.update(intake, **options))
    RUBY
    out, stderr, exit_status = Open3.capture3(
      RbConfig.ruby, '-r', File.join(scripts, 'lib/decision_notice.rb'), '-e', script,
      receipt, JSON.generate(state: state, reason: reason, provider: provider, run: run, restarts: 1, repairs: 0)
    )
    assert(exit_status.success?, stderr)
    [JSON.parse(out), stderr]
  end
  %w[running verifying restarting repairing verified cancelled].each do |state|
    saved, output = update.call(state, nil)
    assert(saved['state'] == state && saved['notice'].nil?, 'wrong saved progress state')
    assert(output.empty?, 'routine progress emitted an alert')
  end

  saved, first = update.call('needs_input', 'checkpoint_invalid', run: 'ver-1')
  notice = JSON.parse(first)
  assert(notice['reason'] == 'checkpoint_invalid' && !notice.fetch('nextAction').empty?,
         'notification lacks a decision reason or action')
  assert(notice == saved['notice'] && saved == WorkRelayNotice.read(intake), 'notice was not persisted')
  assert(!first.include?(records) && !first.include?('ver-1') && !first.include?(intake.sha256),
         'notification includes a path, run or intake fingerprint')
  assert(update.call('needs_input', 'checkpoint_invalid', run: 'ver-2').last.empty?,
         'pending decision emitted a duplicate after process exit')
  repeat = update.call('needs_input', 'secret-looking input', provider: 'claude')
  assert(JSON.parse(repeat.last)['reason'] == 'review_required' && !repeat.join.include?('secret-looking'),
         'unknown diagnostics leaked')
  assert(update.call('running', nil, provider: 'claude').last.empty?, 'resolution emitted an alert')
  assert(!update.call('needs_input', 'checkpoint_invalid').last.empty?, 'new decision was not delivered')
  path = WorkRelayNotice.path(intake)
  assert((File.stat(path).mode & 0o777) == 0o600, 'status is not private')
  puts 'PASS: routine updates are quiet and pending decisions are private and deduplicated across processes'

  original = File.binread(path)
  File.unlink(path)
  File.symlink(request, path)
  begin
    WorkRelayNotice.update(intake, state: 'running', reason: nil, provider: 'claude', restarts: 0, repairs: 0)
    raise 'symlink target was accepted'
  rescue WorkRelayVerify::InvalidInput
    assert(File.read(request) == "Private request marker\n", 'symlink target was modified')
  end
  File.unlink(path)
  File.write(path, original, perm: 0o600)
  linked = File.join(records, 'status-link')
  File.link(path, linked)
  begin
    WorkRelayNotice.read(intake)
    raise 'multiply linked status was accepted'
  rescue WorkRelayVerify::InvalidInput
    assert(File.binread(linked) == original, 'linked status was modified')
  end
  File.unlink(linked)
  File.write(path, original.sub(intake.sha256, '0' * 64), perm: 0o600)
  begin
    WorkRelayNotice.read(intake)
    raise 'mismatched intake was accepted'
  rescue WorkRelayVerify::InvalidInput
    puts 'PASS: status rejects links and a mismatched intake'
  end
end
