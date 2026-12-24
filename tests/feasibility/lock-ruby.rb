# frozen_string_literal: true

require_relative '../../skills/workrelay/scripts/lib/decision_notice'

records, task, kind, hold = ARGV
intake = WorkRelayVerify::Intake.new(task, records)
owner, method = case kind
                when 'handoff' then [WorkRelayVerify, :with_task_lock]
                when 'supervisor' then [WorkRelayNotice, :with_supervisor_lock]
                else abort 'Unknown test lock.'
                end

STDOUT.sync = true
begin
  owner.public_send(method, intake) do
    puts 'locked'
    STDIN.read if hold == 'hold'
  end
rescue WorkRelayVerify::RecordError => e
  warn e.message
  exit 75
end
