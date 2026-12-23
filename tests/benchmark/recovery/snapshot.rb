# frozen_string_literal: true

require_relative '../../../skills/workrelay/scripts/lib/verification_snapshot'
require_relative '../../../skills/workrelay/scripts/lib/validator_isolation'

# Only the validator needs the trusted benchmark code and original npm fixture.
# No result is returned until both the original and the copy have been rechecked.
workspace, node = ARGV
node = File.realpath(node)
if ARGV[2] == '--preflight'
  require_relative '../../../skills/workrelay/scripts/supervise'
  process = WorkRelayProcess.new(workspace, timeout: 90)
  # Embedded host supplies a known-compatible Node validator. Use the same
  # capability gate as the CLI and refuse to mislabel an unsupported C trial.
  ready = WorkRelayLiveMode.available?('codex', node, workspace, process: process, automatic: true)
  abort 'The benchmark needs a supported isolated live host' unless ready
  exit
end
resources = [File.expand_path('..', __dir__),
             File.expand_path('../lib/node_modules/npm/node_modules/semver', File.dirname(node))]
now = -> { Process.clock_gettime(Process::CLOCK_MONOTONIC, :float_millisecond) }
start = now.call
ready = finished = nil
report = WorkRelayVerificationSnapshot.with(workspace) do |copy|
  ready = now.call
  runner = WorkRelayProcess.new(copy, timeout: 90)
  args = [node, File.join(__dir__, 'check.cjs'), copy]
  status, output = WorkRelayValidatorIsolation.run(runner, args, '', snapshot: copy, resources: resources)
  raise 'Independent snapshot check failed' unless status.success?

  finished = now.call
  JSON.parse(output)
end
report.fetch('phases').merge!('snapshotPrepareMs' => ready - start, 'isolatedMs' => finished - ready,
                              'snapshotAfterMs' => now.call - finished)
report['isolated'] = true
puts JSON.generate(report)
