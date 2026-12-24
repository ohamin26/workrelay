'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const skill = 'skills/workrelay/';
const runtime = skill + 'runtime/';

function pack(engine, output, buildDir = path.join(root, '.candidate')) {
  if (!['direct', 'graph'].includes(engine)) throw new Error('Unknown candidate');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-stage-'));
  const stage = path.join(tmp, 'package');
  const src = path.join(root, 'packages/workrelay');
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
    [runtime + 'lock.cjs']: path.join(buildDir, 'common/lock.cjs'),
    [runtime + 'flock.node']: path.join(buildDir, 'common/flock.node'),
    [runtime + 'workrelay.cjs']: path.join(buildDir, engine, 'workrelay.cjs'),
    [runtime + 'NOTICE.txt']: path.join(buildDir, engine, 'NOTICE.txt')
  };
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
