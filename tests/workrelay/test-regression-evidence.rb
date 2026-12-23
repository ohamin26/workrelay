# frozen_string_literal: true

require_relative '../../skills/workrelay/scripts/lib/task_context'

module RegressionEvidenceTest
  Evidence = WorkRelayRegressionEvidence
  Context = WorkRelayTaskContext
  CHECKS = [{ 'id' => 'tests', 'status' => 'fail', 'evidence' => 'Local regression test failed.' }].freeze
  OBSERVATION = { 'criterion' => 'tests', 'baseline' => 'fail', 'candidate' => 'fail', 'control' => 'pass' }.freeze

  module_function

  def assert(condition, message)
    raise message unless condition
  end

  def rejects(raw, checks)
    Evidence.validate(raw, checks)
    raise 'Invalid evidence was accepted.'
  rescue ArgumentError
    nil
  end

  def validation
    assert(Evidence.validate(nil, CHECKS).nil?, 'Missing evidence changed the contract.')
    assert(Evidence.validate(OBSERVATION, CHECKS) == OBSERVATION, 'Valid evidence changed.')
    rejects(OBSERVATION.merge('command' => 'unexpected'), CHECKS)
    rejects(OBSERVATION.merge('baseline' => 'ERROR'), CHECKS)
    rejects(OBSERVATION.reject { |key, _| key == 'control' }, CHECKS)
    rejects(OBSERVATION.merge('criterion' => '../tests'), CHECKS)
    rejects(OBSERVATION, [])
    rejects(OBSERVATION, CHECKS + CHECKS)
    %w[pass unverified].each { |outcome| rejects(OBSERVATION, [CHECKS.first.merge('status' => outcome)]) }
    puts 'PASS: regression observations require exact keys and a unique failed criterion'
  end

  def classification
    cases = [
      [{}, 'detected_regression'],
      [{ 'baseline' => 'pass' }, 'coverage_or_test_problem'],
      [{ 'control' => 'fail' }, 'coverage_or_test_problem'],
      [{ 'candidate' => 'pass' }, 'inconclusive'],
      [{ 'candidate' => 'unknown' }, 'inconclusive'],
      [{ 'control' => 'unknown' }, 'inconclusive'],
      [{ 'baseline' => 'unknown' }, 'inconclusive']
    ]
    cases.each do |override, classification|
      feedback = Evidence.guidance(OBSERVATION.merge(override), CHECKS)
      assert(feedback.keys.sort == %w[advice classification criterion], 'Raw observations entered the prompt.')
      assert(feedback['classification'] == classification, 'Classification changed observed outcomes.')
    end
    assert(Evidence.guidance(nil, CHECKS).nil?, 'Failure text inferred a diagnosis.')
    advice = Evidence.guidance(OBSERVATION, CHECKS).fetch('advice')
    assert(advice.include?('rerun the existing tests unchanged'), 'Existing regression coverage should be reused.')
    assert(advice.include?('approved requirement'), 'Approved test changes must still be implemented.')
    puts 'PASS: reuse guidance requires a failing baseline and candidate with a passing control'
  end

  def presentation
    data = { 'request' => 'Original task', 'notes' => { 'lastCheck' => 'Private checkpoint' },
             'criteria' => [{ 'id' => 'tests', 'required' => true }], 'failures' => CHECKS,
             'action' => 'repair', 'regression' => OBSERVATION }.freeze
    verdict = Evidence.guidance(OBSERVATION, CHECKS)
    live = Context.live_result(data, workspace: Dir.pwd, features: ['minimal'])
    assert(live.fetch('regression') == verdict, 'Live feedback lost the structured diagnosis.')
    assert(live.keys.sort == %w[action failures guidance regression], 'Private context leaked into live feedback.')
    assert(live['guidance']['minimal'] == WorkRelayRepairGuidance::MINIMAL, 'Existing guidance changed.')
    separate = Context.for_turn(:repair, data, workspace: Dir.pwd, features: [])
    assert(separate['regression'] == verdict, 'Separate repair should carry the same diagnosis.')
    assert(separate['failures'] == CHECKS && separate['criteria'] == data['criteria'], 'Criteria or evidence changed.')
    %i[work recover].each do |op|
      packet = Context.for_turn(op, data, workspace: Dir.pwd)
      assert(!packet.key?('regression'), 'Premature feedback leaked raw validator observations.')
    end
    assert(data['regression'] == OBSERVATION, 'Original observations changed.')
    puts 'PASS: both repair paths share concise guidance while preserving approved checks'
  end
end

RegressionEvidenceTest.validation
RegressionEvidenceTest.classification
RegressionEvidenceTest.presentation
