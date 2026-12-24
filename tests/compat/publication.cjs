'use strict';

// Run only in the archived Ruby producer's checkout. Use its real handoff
// command and mock GitHub to check the older client cannot replay a POST.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const [archive, runtime] = process.argv.slice(2);
if (!archive || !runtime) throw Error('Expected the archived checkout and current Node runtime.');
const helper = String.raw`
class MixedHandoff < RemoteHandoffContract
  def cli(script, *args, **options)
    if script == 'handoff.rb' && @selected == :node
      Open3.capture3(@env, ENV.fetch('TEST_NODE'), ENV.fetch('TEST_RUNTIME'), 'handoff', *args, chdir: @inbox)
    else
      super
    end
  end

  def replay(first)
    @selected = first
    fake_remote(lostResponse: true)
    File.rename(File.join(@bin, 'gh'), File.join(@bin, 'gh-fixture'))
    File.write(File.join(@bin, 'gh'), "#!#{RbConfig.ruby}\n#{DELAY_LISTING}")
    File.chmod(0o700, File.join(@bin, 'gh'))
    hide = File.join(@root, 'hide-pulls')
    File.write(hide, '')
    result = handoff('lost response', *publish)
    assert(!result['code'].zero? && posts == 1, 'Expected exactly one lost create')
    @selected = first == :node ? :legacy : :node
    retry_step = handoff('other client sees stale listing', *publish)
    assert(!retry_step['code'].zero?, 'Unexpected recovery during stale listing')
    assert(posts == 1, 'The second client replayed an unconfirmed POST')
    %w[added removed modified].each { |key| assert(retry_step[key].empty?, 'Unexpected local write') }
    File.unlink(hide)
    @selected = :node
    confirmed = handoff('confirmed by lookup')
    assert(confirmed['code'].zero? && posts == 1 && File.exist?(handoff_path), 'Recovery was not read-only on GitHub')
    { first: first, posts: posts, receipts: 1 }
  end
end
puts JSON.generate([:node, :legacy].map do |first|
  Dir.mktmpdir('workrelay-mixed-handoff-') { |dir| MixedHandoff.new(File.realpath(dir)).replay(first) }
end)
`;
const output = execFileSync('ruby', ['-r', path.resolve(archive, 'tests/migration/remote-baseline.rb'), '-e', helper], {
  cwd: archive, env: { ...process.env, TEST_NODE: process.execPath, TEST_RUNTIME: path.resolve(runtime) },
  encoding: 'utf8', timeout: 90_000, stdio: ['ignore', 'pipe', 'inherit'],
});
const cases = JSON.parse(output);
assert.deepEqual(cases, ['node','legacy'].map(first => ({ first, posts: 1, receipts: 1 })));
console.log(cases);
