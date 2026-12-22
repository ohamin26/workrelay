# frozen_string_literal: true

# The receipt and its digest never change. A later choice is a single
# create-only event bound to the same task, not a new intake or permission.
module WorkRelayDestination
  InvalidInput = WorkRelayVerify::InvalidInput
  KEYS = %w[schemaVersion task intakeSha256 confirmedAt destination].freeze
  module_function

  def filename(intake, content)
    "#{intake.task}.destination@#{Digest::SHA256.hexdigest(content)}.json"
  end

  # Read-only for status. Call under the task lock for authoritative actions.
  def resolve(intake)
    prefix = "#{intake.task}.destination@"
    names = Dir.children(intake.records).select { |name| name.start_with?(prefix) }
    return intake.destination if names.empty?
    if intake.destination || names.size != 1
      raise InvalidInput, 'Conflicting submission destinations. Inspect the original intake and confirmation.'
    end

    name = names.first
    raw = WorkRelayVerify.read_private(File.join(intake.records, name), 'Destination confirmation')
    event = WorkRelayIntake.object(WorkRelayVerify.json(raw, 'Destination confirmation'), KEYS, 'Destination confirmation')
    unless name == filename(intake, raw) && event['schemaVersion'].eql?(1) &&
           event.values_at('task', 'intakeSha256') == [intake.task, intake.sha256] &&
           WorkRelayVerify.recorded_time(event['confirmedAt'])
      raise InvalidInput, 'Destination confirmation does not match the original intake.'
    end

    choice = WorkRelayIntake.object(event['destination'], %w[target base], 'Confirmed destination')
    WorkRelayIntake.destination(choice['target'], choice['base'], 'Confirmed destination')
  end

  def confirm(intake, target, base)
    destination = WorkRelayIntake.destination(target, base, 'Explicit destination')
    WorkRelayVerify.with_task_lock(intake) do
      raise InvalidInput, 'A destination is already selected. Inspect it with show.' if resolve(intake)

      data = { 'schemaVersion' => 1, 'task' => intake.task, 'intakeSha256' => intake.sha256,
               'confirmedAt' => Time.now.utc.iso8601, 'destination' => destination }
      raw = JSON.generate(data) + "\n"
      WorkRelayVerify.save_private(intake.records, filename(intake, raw), raw)
    end
  end
end
