'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const skill = 'skills/workrelay/';
const runtime = skill + 'runtime/';

const comparisonDocs = [
  'VERSION',
  'assets/development.example.json', 'assets/document-review.example.json', 'assets/verification-criteria.example.json',
  'references/execution.md', 'references/execution.ko.md', 'references/merge.md', 'references/merge.ko.md',
  'references/supervision.md', 'references/supervision.ko.md',
  'references/verification.md', 'references/verification.ko.md',
];

function pack(engine, output, buildDir = path.join(root, '.candidate')) {
  const comparison = ['ts', 'tg'].includes(engine);
  if (!comparison && !['direct', 'graph'].includes(engine)) throw new Error('Unknown candidate');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-stage-'));
  const stage = path.join(tmp, 'package');
  const src = path.join(root, 'packages/workrelay');
  const engineDir = comparison ? path.join(buildDir, 'comparison', engine) : path.join(buildDir, engine);
  const manifest = {
    name: 'workrelay-runtime-probe', private: true, version: '0.0.0-' + engine,
    engines: { node: '>=22' }, os: [process.platform], cpu: [process.arch],
    license: 'MIT', bin: { workrelay: 'bin/workrelay.cjs' },
  };
  const allowed = {
    LICENSE: path.join(root, 'LICENSE'),
    'bin/workrelay.cjs': path.join(src, 'bin/workrelay.cjs'),
    [skill + 'LICENSE']: path.join(root, 'LICENSE'),
    [skill + 'SKILL.md']: path.join(src, 'probe/SKILL.md'),
    [skill + 'SKILL.ko.md']: path.join(src, 'probe/SKILL.ko.md'),
    [runtime + 'flock.node']: path.join(comparison ? engineDir : path.join(buildDir, 'common'), 'flock.node'),
    [runtime + 'workrelay.cjs']: path.join(engineDir, 'workrelay.cjs'),
    [runtime + 'NOTICE.txt']: path.join(engineDir, 'NOTICE.txt')
  };
  if (comparison) {
    // Include the same auxiliary documents and assets as R for installation
    // accounting. Keep the bilingual probe entry points for both candidates.
    for (const name of comparisonDocs) allowed[skill + name] = path.join(root, skill, name);
    allowed['README.md'] = path.join(src, 'README.md');
    allowed['docs/README.ko.md'] = path.join(src, 'README.ko.md');
  } else {
    allowed[runtime + 'lock.cjs'] = path.join(buildDir, 'common/lock.cjs');
  }
  try {
    for (const [name, source] of Object.entries(allowed)) {
      const info = fs.lstatSync(source);
      if (!info.isFile() || !info.size) throw new Error('Missing regular input ' + name);
      const file = path.join(stage, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.copyFileSync(source, file, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(file, name.startsWith('bin/') ? 0o755 : 0o644);
    }
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o644 });
    const packed = JSON.parse(execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--json'], {
      cwd: stage, env: { ...process.env, npm_config_cache: path.join(tmp, 'cache') },
      encoding: 'utf8'
    }))[0];
    const expected = Object.keys(allowed).concat('package.json').sort();
    if (JSON.stringify(packed.files.map(f => f.path).sort()) !== JSON.stringify(expected)) {
      throw new Error('Candidate includes unexpected files');
    }
    const file = path.join(output, packed.filename);
    fs.copyFileSync(path.join(stage, packed.filename), file, fs.constants.COPYFILE_EXCL);
    return file;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  if (process.argv.length !== 4 || process.argv[2] !== '--out-dir' || !process.argv[3]) {
    throw new Error('Expected --out-dir <empty candidate directory>');
  }
  const output = path.resolve(process.argv[3]);
  fs.mkdirSync(output, { recursive: true });
  if (!fs.lstatSync(output).isDirectory() || fs.readdirSync(output).length) throw new Error('Expected an empty output directory');
  for (const engine of ['direct', 'graph']) console.log(pack(engine, output));
}

module.exports = { pack };
