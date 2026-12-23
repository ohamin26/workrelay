# frozen_string_literal: true

require_relative 'repair_guidance'
require_relative 'regression_evidence'

# Presentation only. Keep the full request, active plan and private observations
# intact. A failure can point to the criterion already in the same prompt.
module WorkRelayTaskContext
  GUIDANCE = WorkRelayRepairGuidance::FEATURES
  module_function

  def features(selection)
    return [] if selection == 'none'

    names = selection.split(',', -1)
    unless !names.empty? && names.uniq == names && (names - GUIDANCE).empty?
      raise ArgumentError, 'Unknown or repeated repair guidance.'
    end

    names
  end

  def for_turn(operation, data, workspace:, features: GUIDANCE)
    packet = compact(data).reject { |key, _| key == 'regression' }
    return packet unless operation == :repair

    diagnosis = WorkRelayRegressionEvidence.guidance(data['regression'], data.fetch('failures'))
    packet['regression'] = diagnosis if diagnosis
    return packet if features.empty?

    hints = WorkRelayRepairGuidance.build(data, workspace: workspace, features: features)
    hints.empty? ? packet : packet.merge('guidance' => hints)
  end

  def live_result(data, workspace:, features: GUIDANCE)
    return data.slice('action') if data['action'] == 'provisional'

    for_turn(:repair, data, workspace: workspace, features: features)
      .slice('action', 'failures', 'guidance', 'regression', 'recheck')
  end

  def compact(data)
    return data if data.fetch('failures').empty?

    criteria = data.fetch('criteria').to_h { |row| [row.fetch('id'), row] }
    failures = data.fetch('failures').map do |failure|
      criterion = criteria.fetch(failure.fetch('id'))
      failure.reject do |key, value|
        %w[kind required method outcome].include?(key) && criterion.fetch(key).eql?(value)
      end
    end
    data.merge('failures' => failures)
  end
end
