# frozen_string_literal: true

require 'fileutils'
require 'tmpdir'
require_relative '../../skills/workrelay/scripts/lib/task_context'

GUIDANCE = WorkRelayRepairGuidance

def assert(condition, message)
  raise message unless condition
end

def git(repo, *args)
  ok = system({ 'GIT_CONFIG_GLOBAL' => File::NULL, 'GIT_CONFIG_NOSYSTEM' => '1' },
              'git', '-C', repo, *args, out: File::NULL, err: File::NULL)
  assert(ok, "Fixture Git command failed: #{args.first}")
end

Dir.mktmpdir('workrelay-repair-guidance-') do |dir|
  repo = File.join(File.realpath(dir), '작업')
  FileUtils.mkdir_p(File.join(repo, 'config'))
  git(repo, 'init', '-q')
  path = 'config/defaults.json'
  file = File.join(repo, path)
  unicode = File.join(repo, 'config', 'réglage.txt')
  secret = File.join(repo, 'config', 'api-token.txt')
  File.write(file, "{\"mode\":\"original\"}\n")
  File.write(unicode, "keep\n")
  File.write(secret, 'PRIVATE_FILE_VALUE')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=WorkRelay Test', '-c', 'user.email=workrelay@example.invalid',
      'commit', '-q', '-m', 'Fixture')
  # An outside executable marker would be left if the diagnostic called the
  # checkout's fsmonitor hook or clean filter.
  marker = File.join(dir, 'invoked')
  helper = File.join(dir, 'helper')
  File.write(helper, "#!/bin/sh\nprintf 'ran' > \"#{marker}\"\ncat\n")
  File.chmod(0o700, helper)
  git(repo, 'config', 'core.fsmonitor', helper)
  git(repo, 'config', 'filter.example.clean', helper)
  File.write(File.join(repo, '.gitattributes'), '*.json filter=example')

  File.write(file, "{\"mode\":\"different\"}\n")
  File.write(secret, 'DO_NOT_REPORT_PATH')
  File.write(unicode, "also changed\n")
  failures = [
    { 'id' => 'policy', 'status' => 'fail', 'evidence' => "Inspect #{path}. COMMAND_AND_PRIVATE_VALUE." },
    { 'id' => 'cli', 'status' => 'fail', 'evidence' => 'CLI behavior differs.' }
  ]
  input = {
    'criteria' => %w[policy cli scope].map { |id| { 'id' => id } },
    'request' => 'ORIGINAL_PRIVATE_TEXT',
    'notes' => { 'lastRun' => 'verify-1', 'lastCheck' => 'PRIVATE_LOG', 'failures' => [{ 'reason' => 'PRIVATE_LOG' }] },
    'failures' => failures
  }
  original = Marshal.load(Marshal.dump(input))
  all = GUIDANCE.build(input, workspace: repo)
  assert(all.keys.sort == GUIDANCE::FEATURES.sort, 'All three features should produce output')
  assert(all['causes'].map { |cause| cause.values_at('inspectFirst', 'mentionedBy') } == [[path, ['policy']]],
         'Only the grounded candidate and its referencing criteria should be listed')
  GUIDANCE::FEATURES.each do |feature|
    assert(GUIDANCE.build(input, workspace: repo, features: [feature]) == all.slice(feature), 'Features must be independent')
  end
  assert(GUIDANCE.build(input, workspace: repo, features: []) == {}, 'Baseline must be empty')
  baseline = WorkRelayTaskContext.for_turn(:repair, input, workspace: repo, features: WorkRelayTaskContext.features('none'))
  assert(baseline == WorkRelayTaskContext.compact(input), 'Disabled guidance should preserve the previous prompt')
  subset = WorkRelayTaskContext.features('causes,minimal')
  selected = WorkRelayTaskContext.for_turn(:repair, input, workspace: repo, features: subset)
  assert(selected['guidance'] == all.slice(*subset), 'Repair prompt ignored the selected features')
  assert(WorkRelayTaskContext.for_turn(:recover, input, workspace: repo) == baseline, 'Guidance ran during recovery')
  assert(all['diagnostics'] == {
    'failedCriteria' => %w[policy cli], 'lastRun' => 'verify-1', 'priorFailedApproaches' => 1,
    'trackedPaths' => [{ 'path' => path, 'worktree' => 'metadataChanged' }]
  }, 'Diagnostics should report bounded path metadata and approved criterion IDs')
  assert(input == original, 'Original plan, request, notes and evidence must be preserved')
  assert(!File.exist?(marker), 'Diagnostics invoked a configured program')
  assert(File.read(file) == "{\"mode\":\"different\"}\n", 'Diagnostics unexpectedly repaired the checkout')
  assert(%w[api-token réglage PRIVATE COMMAND].none? { |word| all.inspect.include?(word) },
         'Diagnostics copied a private path or raw text')
  puts 'PASS: independent repair guidance preserves records and uses read-only metadata'

  [nil, path + '.bkp', 'another-' + path, 'other/' + path, "\xff".b.force_encoding('UTF-8')].each do |evidence|
    unsupported = input.merge('failures' => [failures.first.merge('evidence' => evidence), failures.last])
    assert(GUIDANCE.build(unsupported, workspace: repo, features: ['causes']).empty?, 'Cause lacked matching evidence')
  end
  [{}, { 'id' => 'other', 'status' => 'fail' }, { 'id' => 'scope', 'status' => 'unverified' }].each do |entry|
    assert(GUIDANCE.build(input.merge('failures' => [entry]), workspace: repo).empty?,
           'Guidance should not act on a non-failing criterion')
  end
  unavailable = GUIDANCE.build(input, workspace: File.join(dir, 'unavailable'))
  assert(!unavailable.key?('causes') && !unavailable['diagnostics'].key?('trackedPaths'),
         'Missing workspace should omit Git observations')
  assert(unavailable['minimal'] == all['minimal'], 'Unavailable Git should preserve minimal repair guidance')
  puts 'PASS: unsupported evidence, unverified criteria and missing Git data do not invent causes'

  git(repo, 'config', '--unset', 'core.fsmonitor')
  git(repo, 'config', '--unset', 'filter.example.clean')
  git(repo, 'add', '--', path)
  staged = GUIDANCE.build(input, workspace: repo, features: ['diagnostics'])
  assert(staged['diagnostics']['trackedPaths'] == [{ 'path' => path, 'indexStatus' => 'M' }],
         'An indexed change should be reported against HEAD')
  puts 'PASS: staged path diagnostics are tied to HEAD'

  # The index reader must omit observations rather than use a partial scan that
  # could make one matching path look like the only candidate.
  bulk = File.join(repo, 'bulk')
  Dir.mkdir(bulk)
  1800.times { |i| File.write(File.join(bulk, "tracked-document-#{i}.txt"), '') }
  git(repo, 'add', '--', 'bulk')
  capped = GUIDANCE.build(input, workspace: repo)
  assert(!capped.key?('causes') && !capped['diagnostics'].key?('trackedPaths'), 'Oversized index should fall back')
  assert(capped['diagnostics']['failedCriteria'] == %w[policy cli], 'Fallback should preserve failed criteria')
  puts 'PASS: oversized Git metadata falls back to verified failure IDs'
end

Dir.mktmpdir('workrelay-proven-repair-') do |dir|
  repo = File.realpath(dir)
  path = 'settings.json'
  current = File.join(repo, path)
  prior = '{"mode":"valid"}'
  failed = '{"mode":"stale"}'
  other = File.join(repo, 'other.txt')
  git(repo, 'init', '-q')
  File.write(current, prior)
  File.write(other, 'keep')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=WorkRelay Test', '-c', 'user.email=workrelay@example.invalid', 'commit', '-qm', 'Fixture')
  head = GUIDANCE.git_read(repo, 'rev-parse', 'HEAD').strip
  File.write(current, failed)
  proof = { 'path' => path, 'head' => head, 'candidateSha256' => Digest::SHA256.hexdigest(failed),
            'controlSha256' => Digest::SHA256.hexdigest(prior) }
  observation = { 'criterion' => 'tests', 'baseline' => 'fail', 'candidate' => 'fail', 'control' => 'pass',
                  'repair' => proof }
  input = { 'criteria' => [{ 'id' => 'tests' }], 'regression' => observation, 'action' => 'repair',
            'failures' => [{ 'id' => 'tests', 'status' => 'fail', 'evidence' => "Inspect #{path}." }] }
  live = ->(data = input) { WorkRelayTaskContext.live_result(data, workspace: repo) }
  result = live.call
  assert(result.dig('verifiedRepair', 'reference') == "#{head}:#{path}", 'Confirmed repair lost its tested reference.')
  assert(result.dig('verifiedRepair', 'path') == path, 'Confirmed repair lost its scoped path.')
  assert(result['guidance'].keys == ['diagnostics'], 'The confirmed repair retained redundant guidance.')
  assert(File.read(current) == failed, 'Repair guidance modified the source.')
  [
    observation.merge('control' => 'unknown'),
    observation.merge('repair' => proof.merge('head' => 'f' * 40)),
    observation.merge('repair' => proof.merge('candidateSha256' => 'a' * 64)),
    observation.merge('repair' => proof.merge('controlSha256' => 'a' * 64))
  ].each do |mismatched|
    assert(!live.call(input.merge('regression' => mismatched)).key?('verifiedRepair'), 'Unverified evidence triggered a targeted repair.')
  end
  unrelated = input.merge('failures' => [input.fetch('failures').first.merge('evidence' => 'Different failure')])
  assert(!live.call(unrelated).key?('verifiedRepair'), 'A path outside the current failure received a direction.')
  git(repo, 'add', '--', path)
  assert(!live.call.key?('verifiedRepair'), 'Existing staged edits would have been overwritten.')
  git(repo, 'restore', '--staged', '--', path)
  File.write(File.join(repo, 'untracked.txt'), 'other work')
  assert(!live.call.key?('verifiedRepair'), 'Untracked work was overlooked.')
  File.unlink(File.join(repo, 'untracked.txt'))
  File.write(other, 'unrelated edit')
  assert(!live.call.key?('verifiedRepair'), 'An unrelated worktree edit was overlooked.')
  assert(File.read(current) == failed && File.read(other) == 'unrelated edit', 'Unrelated work was modified.')
  puts 'PASS: targeted guidance requires matching proof and a sole tracked worktree change'
end
