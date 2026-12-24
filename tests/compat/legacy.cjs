'use strict';

// Compatibility only. Never install this checkout or put it on a host's PATH.
// The exact last pre-cutover fixtures still exercise the current Node consumer.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const revision = '6e75e1d7fe92a3b34138709376ff8e40301644f3';

// The pinned suites iterate over both candidates inside the tests themselves.
// Select the surviving implementation only in the extracted copy. Keep every
// original assertion, including the real Ruby writer and both provider probes.
function selectSupervisor(archive) {
  for (const [suite, count] of [['consistency', 2], ['interventions', 1]]) {
    const file = path.join(archive, 'tests/comparison', suite + '.test.cjs');
    const source = fs.readFileSync(file, 'utf8');
    const engines = /\['ts', ?'tg'\]/g;
    if (source.match(engines)?.length !== count) throw Error('Unexpected archived engine list in ' + suite);
    fs.writeFileSync(file, source.replace(engines, "['ts']"));
  }
}

function withArchive(action) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-compat-')));
  const archive = path.join(tmp, 'frozen');
  try {
    fs.mkdirSync(archive, { mode: 0o700 });
    const tar = path.join(tmp, 'fixtures.tar');
    execFileSync('git', ['archive', '--format=tar', '--output', tar, revision], { cwd: root });
    execFileSync('tar', ['-xf', tar, '-C', archive]);
    // Legacy CLI adapters resolve the candidate under .candidate/common.
    // Tests that inject crashes must also bundle today's implementation.
    fs.symlinkSync(path.join(root, '.candidate'), path.join(archive, '.candidate'));
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(archive, 'node_modules'));
    fs.renameSync(path.join(archive, 'packages/workrelay/src'), path.join(tmp, 'original-src'));
    fs.symlinkSync(path.join(root, 'packages/workrelay/src'), path.join(archive, 'packages/workrelay/src'));
    const run = (program, args) => execFileSync(program, args, { cwd: archive, stdio: 'inherit' });
    action(archive, run);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  withArchive((archive, run) => {
    run('bash', ['tests/workrelay/run.sh']);
    run(process.execPath, [path.join(__dirname, 'publication.cjs'), archive,
      path.join(root, '.candidate/qualification/workrelay.cjs')]);
    selectSupervisor(archive);
    run(process.execPath, ['--test', '--test-concurrency=3',
      ...['migration', 'storage', 'remote'].flatMap(dir =>
        fs.readdirSync(path.join(archive, 'tests', dir)).filter(f => f.endsWith('.test.cjs'))
          .map(file => path.join('tests', dir, file))),
      'tests/feasibility/lock.test.cjs', 'tests/supervision/context.test.cjs',
      'tests/comparison/consistency.test.cjs', 'tests/comparison/interventions.test.cjs',
    ]);
  });
}

module.exports = { withArchive };
