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
    repair = { 'path' => 'settings.json', 'head' => 'a' * 40,
               'candidateSha256' => 'b' * 64, 'controlSha256' => 'c' * 64 }
    assert(Evidence.validate(OBSERVATION.merge('repair' => repair), CHECKS)['repair'] == repair, 'Proof was lost.')
    rejects(OBSERVATION.merge('repair' => repair.merge('path' => '../settings.json')), CHECKS)
    rejects(OBSERVATION.merge('repair' => repair.merge('path' => 'secret.txt')), CHECKS)
    rejects(OBSERVATION.merge('repair' => repair.merge('head' => 'HEAD')), CHECKS)
    rejects(OBSERVATION.merge('repair' => repair.merge('controlSha256' => 'b' * 64)), CHECKS)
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

  def prompt
    criteria = [{ 'outcome' => 'Required result', 'id' => 'tests', 'required' => true }]
    original = 'Original request remains authoritative'
    notes = { 'decisions' => ['Preserve this adjustment'], 'remaining' => ['Rerun these checks'],
              'failures' => [{ 'approach' => 'Tried reuse', 'reason' => 'Different signature' }],
              'lastCheck' => 'See the latest private verification record.',
              'nextAction' => 'Use the recorded decision and active verification plan.',
              'lastRun' => 'record-1', 'additionalRequirements' => ['Support ordinary requests'] }
    packet = { 'notes' => notes, 'failures' => [], 'criteria' => criteria, 'request' => original }
    codex = Context.prompt(:recover, packet, workspace: Dir.pwd, live_tool: 'workrelay_verify')
    claude = Context.prompt(:recover, packet.to_a.reverse.to_h, workspace: Dir.pwd, live_tool: 'mcp__workrelay__verify')
    assert(codex == claude.sub('mcp__workrelay__verify', 'workrelay_verify'), 'Providers received different recovery packets.')
    assert(codex.scan('WORKRELAY_DONE').length == 1 && codex.scan('WORKRELAY_NEEDS_INPUT').length == 1,
           'Completion instructions are ambiguous.')
    data = JSON.parse(codex.lines.last)
    assert(data.keys == %w[request criteria stage notes], 'Stable prompt prefix was reordered or bloated.')
    assert(data['request'] == original && data['criteria'] == criteria, 'Approved requirements changed.')
    assert(data['notes'] == notes.reject { |key, _| %w[lastCheck nextAction].include?(key) }, 'Recovery evidence was lost.')
    assert(packet['notes'] == notes, 'Prompt compaction changed stored notes.')
    puts 'PASS: stable provider prompts keep requirements and recovery evidence with one completion instruction'
  end
end

RegressionEvidenceTest.validation
RegressionEvidenceTest.classification
RegressionEvidenceTest.presentation
RegressionEvidenceTest.prompt
