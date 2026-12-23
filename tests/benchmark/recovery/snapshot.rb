# frozen_string_literal: true

require_relative '../../../skills/workrelay/scripts/lib/verification_snapshot'

# The host runs this wrapper inside the benchmark's network-denied sandbox.
# Do not release any result until the host checks both manifests on return.
workspace, node = ARGV
report = WorkRelayVerificationSnapshot.with(workspace) do |copy|
  runner = WorkRelayProcess.new(copy, timeout: 90)
  status, output = runner.call([node, File.join(__dir__, 'check.cjs'), copy], '', snapshot: copy)
  raise 'Independent snapshot check failed' unless status.success?

  JSON.parse(output)
end
puts JSON.generate(report)
