# frozen_string_literal: true

require_relative 'repair_guidance'

# Structured observations from the independent validator. These provide
# repair guidance only and never establish a verification outcome.
module WorkRelayRegressionEvidence
  RUNS = %w[baseline candidate control].freeze
  KEYS = (%w[criterion] + RUNS).freeze
  OUTCOMES = %w[pass fail unknown].freeze
  REPAIR_KEYS = %w[path head candidateSha256 controlSha256].freeze
  ADVICE = {
    'detected_regression' => 'The existing test caught the defect and passed after only the cause was restored. ' \
                             'Fix the cause and rerun the existing tests unchanged. Add coverage only for an ' \
                             'approved requirement or a demonstrated gap.',
    'coverage_or_test_problem' => 'Check the existing test and its coverage. Change the test only to fix a ' \
                                   'demonstrated test issue or meet an approved requirement.',
    'inconclusive' => 'Confirm the cause using the existing tests first. Add or change a test only if required ' \
                       'by the approved criteria or if the existing tests leave a demonstrated gap.'
  }.freeze
  module_function

  # Baseline is the pristine package. Control runs the same test with only
  # the known cause restored. Use unknown when a run could not be verified.
  def validate(raw, checks)
    return nil if raw.nil?

    unless raw.is_a?(Hash) && (raw.keys - KEYS - ['repair']).empty? &&
           KEYS.all? { |key| raw.key?(key) } &&
           valid_criterion?(raw['criterion'], checks) &&
           RUNS.all? { |run| OUTCOMES.include?(raw[run]) } &&
           (!raw.key?('repair') || valid_repair?(raw['repair']))
      raise ArgumentError, 'Invalid regression observations.'
    end

    raw.slice(*KEYS, 'repair')
  end

  def valid_repair?(repair)
    return false unless repair.is_a?(Hash) && repair.keys.sort == REPAIR_KEYS.sort

    path, head, candidate, control = repair.values_at(*REPAIR_KEYS)
    WorkRelayRepairGuidance.shareable_path?(path) &&
      hex?(head, 40) && hex?(candidate, 64) && hex?(control, 64) && candidate != control
  end

  def hex?(value, length)
    value.is_a?(String) && value.ascii_only? && value.length == length && /\A[0-9a-f]+\z/.match?(value)
  end

  def valid_criterion?(id, checks)
    return false unless WorkRelayRepairGuidance.id?(id) && checks.is_a?(Array)

    matching = checks.select { |check| check.is_a?(Hash) && check['id'] == id }
    matching.length == 1 && matching.first['status'] == 'fail'
  end

  def guidance(raw, checks, confirmed: false)
    observation = validate(raw, checks)
    return nil unless observation

    baseline, candidate, control = observation.values_at(*RUNS)
    classification = if baseline == 'fail' && candidate == 'fail' && control == 'pass'
                       'detected_regression'
                     elsif baseline == 'pass' || control == 'fail'
                       'coverage_or_test_problem'
                     else
                       'inconclusive'
                     end
    advice = if confirmed && classification == 'detected_regression'
               'Reuse the existing tests. Add coverage only for an approved requirement or a demonstrated gap.'
             else
               ADVICE.fetch(classification)
             end
    { 'criterion' => observation.fetch('criterion'), 'classification' => classification, 'advice' => advice }
  end
end
