# frozen_string_literal: true

# Called from test-codex-adapter.sh with a registered disposable worktree.
# Use the public CLIs end to end; the command and log are real, no GitHub access.
require 'json'
require 'digest'
require 'open3'
require 'rbconfig'
require 'yaml'

ROOT = File.expand_path('..', __dir__)
worktree, task, tmp = ARGV
config_file = ENV.fetch('ORCHESTRATION_CONFIG')
original_config = File.read(config_file)
config = YAML.safe_load(original_config)
command = 'cat >/dev/null && git rev-parse --verify HEAD && test -z "$WORKRELAY_FIXTURE_FAIL"'
records = File.join(tmp, 'evidence-records')
Dir.mkdir(records, 0o700)

def run(*args, ok: true, stdin: '')
  out, err, status = Open3.capture3(*args, stdin_data: stdin)
  raise "#{File.basename(args.first)} unexpected status #{status.exitstatus}: #{err}" unless status.success? == ok

  out
end

def write_json(dir, name, data)
  path = File.join(dir, "#{name}.json")
  File.write(path, JSON.generate(data))
  path
end

begin
  validation = config.fetch('repos').fetch('example-web').fetch('validate')
  validation.replace([{ 'name' => 'identify-revision', 'command' => command }])
  File.write(config_file, config.to_yaml)
  skill = File.join(ROOT, 'skills/workrelay')
  profile = JSON.parse(File.read(File.join(skill, 'assets/development.example.json')))
  profile['recordsDir'] = records
  profile['workspace'] = { 'mode' => 'worktree', 'path' => worktree }
  profile['verification'] = [{ 'method' => 'Inspect Git', 'outcome' => 'The expected task branch is active.' }]
  intake = File.join(records, "#{task}.intake.json")
  run(RbConfig.ruby, "#{skill}/scripts/intake.rb", '--task', task, '--profile', write_json(tmp, 'profile', profile),
      '--chat', '--record', stdin: 'Verify the checkout.')
  criteria = [{ id: 'current-sha', kind: 'scope', required: true, method: 'Inspect checkout',
                outcome: 'The command prints the checkout revision.', runnerCommand: command }]
  run(RbConfig.ruby, "#{skill}/scripts/route.rb", '--intake', intake)
  verify = [RbConfig.ruby, "#{skill}/scripts/verify.rb"]
  plan = JSON.parse(run(*verify, 'plan', '--intake', intake, '--criteria', write_json(tmp, 'criteria', criteria)))
  runner = [File.join(ROOT, 'bin/orchestrator'), 'validate-session', '--intake', intake, '--criterion', 'current-sha']
  capture = lambda do |id, *opts, ok: true|
    run(*runner, '--evidence-run', id, *opts, 'example-web', task, ok: ok)
  end
  capture.call('preview', '--dry-run', ok: false)
  dirty = File.join(worktree, 'untracked-fixture')
  File.write(dirty, 'local work')
  capture.call('dirty', ok: false)
  File.unlink(dirty)
  ENV.delete('WORKRELAY_FIXTURE_FAIL')
  out = capture.call('real')
  raise 'public output includes private data' if out.include?(tmp) || out.include?(command)
  sha = run('git', '-C', worktree, 'rev-parse', 'HEAD').strip
  stem = File.join(records, "#{task}.real.current-sha.runner")
  log = File.binread("#{stem}.log")
  receipt = JSON.parse(File.binread("#{stem}.json"))
  raise 'receipt does not identify the executed check' unless log == "#{sha}\n" &&
    receipt.values_at('revision', 'planSha256', 'criterion', 'command', 'exitCode', 'logSha256') ==
      [sha, plan.fetch('planSha256'), 'current-sha', command, 0, Digest::SHA256.hexdigest(log)]

  checks = [{ id: 'profile-1', status: 'pass', source: 'git', evidence: "Observed branch: #{run('git', '-C', worktree, 'branch', '--show-current').strip}" },
            { id: 'current-sha', status: 'pass', source: 'runner', evidenceRun: 'real', evidence: 'Captured configured check.' }]
  result = { planSha256: plan.fetch('planSha256'), revision: sha, state: 'completed', nextAction: '', checks: checks }
  recorded = JSON.parse(run(*verify, 'record', '--intake', intake, '--run', 'reviewed', '--results', write_json(tmp, 'results', result)))
  raise 'verified run not completed' unless recorded['state'] == 'completed'

  ENV['WORKRELAY_FIXTURE_FAIL'] = '1'
  capture.call('nonzero', ok: false)
  failed = JSON.parse(File.binread(File.join(records, "#{task}.nonzero.current-sha.runner.json")))
  raise 'the failed exit was not captured' unless failed['exitCode'] == 1
  ENV.delete('WORKRELAY_FIXTURE_FAIL')

  # A line of a single multiline config entry is not a whole configured command.
  validation.first['command'] = [command, 'true'].join("\n")
  File.write(config_file, config.to_yaml)
  capture.call('partial', ok: false)
  validation.first['command'] = command

  # A passing selected command cannot certify a failed suite.
  validation << { 'name' => 'stdin-consumer', 'command' => 'cat >/dev/null' }
  validation << { 'name' => 'other-check', 'command' => 'false' }
  File.write(config_file, config.to_yaml)
  capture.call('suite-failed', ok: false)
  %w[preview dirty partial suite-failed].each do |id|
    raise 'unexpected runner evidence' unless Dir.glob(File.join(records, "#{task}.#{id}.*.runner.*")).empty?
  end
  puts 'PASS: configured runner → captured log → digest-bound verification; dry-run and failed suite cannot certify.'
ensure
  File.write(config_file, original_config)
end
