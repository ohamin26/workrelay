# frozen_string_literal: true

require_relative '../../../skills/workrelay/scripts/lib/supervisor'
require_relative '../../../skills/workrelay/scripts/lib/task_context'

# The host has just observed turn/interrupt and closed the Codex app server.
# Only the controller can dispatch recovery or another implementation turn.
root = File.realpath(ARGV.fetch(0))
STDOUT.sync = true
controller = WorkRelaySupervisor.new(receipt: File.join(root, 'records/sample.intake.json'),
                                     request: File.join(root, 'work/request.txt'), provider: 'codex', access: 'allowed')
result = controller.run(interrupted: true) do |op, data|
  packet = if ARGV[1] == '--managed' && %i[work recover repair].include?(op)
             WorkRelayTaskContext.compact(data).slice('criteria', 'notes', 'failures')
           else
             data.slice('run', 'failures')
           end
  puts JSON.generate(op: op, data: packet)
  response = JSON.parse(STDIN.readline)
  %i[verify revision].include?(op) ? response : response.to_sym
end
puts JSON.generate(op: 'end', data: result)
