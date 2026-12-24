'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const skill = 'skills/workrelay/';
const runtime = skill + 'runtime/';

const commonDocs = [
  'VERSION',
  'assets/development.example.json', 'assets/document-review.example.json', 'assets/verification-criteria.example.json',
  'references/execution.md', 'references/execution.ko.md', 'references/merge.md', 'references/merge.ko.md',
  'references/supervision.md', 'references/supervision.ko.md',
  'references/verification.md', 'references/verification.ko.md',
];

function qualificationDoc(text, name) {
  const ko = name.endsWith('.ko.md');
  const warning = ko ?
    '**비공개 전환 검증용 패키지입니다.** 격리된 테스트 홈과 승인된 검증 환경에서만 사용하세요.' :
    '**Private migration qualification package.** Use only in an isolated test home and an approved validation environment.';
  const converted = text
    .replace(/ruby "\$SKILL_DIR\/scripts\/([a-z]+)\.rb"/g, 'node "$SKILL_DIR/runtime/workrelay.cjs" $1')
    .replace(/\b(intake|destination|route|request|verify|feedback|status|checkpoint|manage|supervise|finish|handoff|merge)\.rb\b/g, '$1')
    .replace('Ruby standard-library helpers included with the skill', 'the bundled Node.js runtime')
    .replace('Ruby 표준 라이브러리 도우미', 'Node.js 런타임을 사용하는 도우미')
    .replace('the absolute supervisor Ruby interpreter', 'the absolute path of an installed Ruby interpreter')
    .replace('감독기 Ruby의 절대 경로', '설치한 Ruby의 절대 경로')
    .replace(/npx workrelay@[A-Za-z0-9.-]+ init/g,
      'npm exec --offline --ignore-scripts --yes --package "$CANDIDATE_TARBALL" -- workrelay init')
    .replace('Node.js 22 or later (including `npx`) and Ruby', 'Node.js 22 or later with npm')
    .replace('Node.js 22 이상(`npx` 포함)과 Ruby가', 'Node.js 22 이상과 npm이');
  if (name === skill + 'SKILL.ko.md') return warning + '\n\n' + converted;
  if (name === skill + 'SKILL.md') {
    const metadata = /^---\r?\n[\s\S]*?^---\r?\n/m.exec(converted);
    if (!metadata || metadata.index !== 0) throw new Error('Invalid candidate skill front matter');
    return converted.slice(0, metadata[0].length) + '\n' + warning + '\n' + converted.slice(metadata[0].length);
  }
  if (name === 'README.md' || name === 'docs/README.ko.md') {
    const setPath = ko ? '`CANDIDATE_TARBALL`에 로컬 검증용 tarball의 절대 경로를 지정하세요.' :
      'Set `CANDIDATE_TARBALL` to the absolute path of the local qualification tarball.';
    return warning + '\n\n' + setPath + '\n\n' + converted;
  }
  return converted;
}

function pack(engine, output, buildDir = path.join(root, '.candidate')) {
  const comparison = ['ts', 'tg'].includes(engine);
  const qualification = engine === 'qualification';
  if (!comparison && !qualification && !['direct', 'graph'].includes(engine)) throw new Error('Unknown candidate');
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
    [runtime + 'flock.node']: path.join(comparison || qualification ? engineDir : path.join(buildDir, 'common'), 'flock.node'),
    [runtime + 'workrelay.cjs']: path.join(engineDir, 'workrelay.cjs'),
    [runtime + 'NOTICE.txt']: path.join(engineDir, 'NOTICE.txt')
  };
  if (comparison || qualification) {
    // Include the same auxiliary documents and assets as R for installation
    // accounting. Keep the bilingual probe entry points for both candidates.
    for (const name of commonDocs) allowed[skill + name] = path.join(root, skill, name);
    allowed['README.md'] = path.join(src, 'README.md');
    allowed['docs/README.ko.md'] = path.join(src, 'README.ko.md');
    if (qualification) {
      for (const name of ['SKILL.md', 'SKILL.ko.md']) allowed[skill + name] = path.join(root, skill, name);
    }
  } else {
    allowed[runtime + 'lock.cjs'] = path.join(buildDir, 'common/lock.cjs');
  }
  try {
    for (const [name, source] of Object.entries(allowed)) {
      const info = fs.lstatSync(source);
      if (!info.isFile() || !info.size) throw new Error('Missing regular input ' + name);
      const file = path.join(stage, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (qualification && name.endsWith('.md')) {
        fs.writeFileSync(file, qualificationDoc(fs.readFileSync(source, 'utf8'), name), { flag: 'wx' });
      } else {
        fs.copyFileSync(source, file, fs.constants.COPYFILE_EXCL);
      }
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
  const args = process.argv.slice(2);
  const qualification = args[0] === '--qualification';
  if (qualification) args.shift();
  if (args.length !== 2 || args[0] !== '--out-dir' || !args[1]) {
    throw new Error('Expected [--qualification] --out-dir <empty candidate directory>');
  }
  const output = path.resolve(args[1]);
  fs.mkdirSync(output, { recursive: true });
  if (!fs.lstatSync(output).isDirectory() || fs.readdirSync(output).length) throw new Error('Expected an empty output directory');
  for (const engine of qualification ? ['qualification'] : ['direct', 'graph']) console.log(pack(engine, output));
}

module.exports = { pack };
