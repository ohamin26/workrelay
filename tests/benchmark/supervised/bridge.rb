# frozen_string_literal: true

require_relative '../../../skills/workrelay/scripts/lib/supervisor'
require_relative '../../../skills/workrelay/scripts/lib/task_context'

# The host has just observed turn/interrupt and closed the Codex app server.
# Only the controller can dispatch recovery or another implementation turn.
root = File.realpath(ARGV.fetch(0))
STDOUT.sync = true
controller = WorkRelaySupervisor.new(receipt: File.join(root, 'records/sample.intake.json'),
                                     request: File.join(root, 'work/request.txt'), provider: 'codex', access: 'allowed')
features = WorkRelayTaskContext.features(ARGV.fetch(2, 'none'))
replay = ARGV[3] == '--verify-first'
live = ARGV[3] == '--live-verification'
result = controller.run(interrupted: !replay, verify_first: replay, live_verification: live) do |op, data, &check|
  packet = if ARGV[1] == '--managed' && %i[work recover repair].include?(op)
             context = WorkRelayTaskContext.for_turn(op, data, workspace: File.join(root, 'work'), features: features)
             context = WorkRelayTaskContext.prompt_context(context) if live && op != :repair
             context.slice('criteria', 'notes', 'failures', 'guidance', 'regression', 'recheck', 'verifiedRepair')
           else
             data.slice('run', 'failures', 'provisional')
           end
  puts JSON.generate(op: op, data: packet)
  response = JSON.parse(STDIN.readline)
  if check && response == { 'request' => 'verify' }
    feedback = WorkRelayTaskContext.live_result(check.call, workspace: File.join(root, 'work'), features: features)
    puts JSON.generate(op: 'feedback', data: feedback)
    response = JSON.parse(STDIN.readline)
  end
  raise WorkRelayVerify::InvalidInput if check && !response.is_a?(String)

  %i[verify revision].include?(op) ? response : response.to_sym
end
puts JSON.generate(op: 'end', data: result)
