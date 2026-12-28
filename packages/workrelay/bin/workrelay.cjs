#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const manifest = require('../package.json');
const { version } = manifest;

const payload = path.join(__dirname, '..', 'skills', 'workrelay');
const runtime = path.join(payload, 'runtime');
const prebuilds = path.join(__dirname, '..', 'prebuilds');
const multiPlatform = manifest.os?.length > 1;
const binding = multiPlatform
  ? path.join(prebuilds, process.platform + '-' + process.arch + '.node')
  : path.join(runtime, 'flock.node');
const hosts = {
  codex: { label: 'Codex', env: 'CODEX_HOME', dir: '.codex', invoke: '$workrelay' },
  'claude-code': { label: 'Claude Code', env: 'CLAUDE_CONFIG_DIR', dir: '.claude', invoke: '/workrelay' },
};
const help = `WorkRelay ${version} — 공통 스킬을 원하는 도구에 설치합니다.

  workrelay init                              도구 선택 (1 Codex / 2 Claude Code / 3 둘 다)
  workrelay init --agent codex|claude-code|both  선택한 도구에 설치
  workrelay --version                         npm 패키지 버전

현재 사용자에게만 설치합니다. 기존 스킬을 덮어쓰거나 로그인·프로젝트 설정을 변경하지 않습니다.`;

async function select(args) {
  if (args.length === 2 && args[0] === '--agent' && ['codex', 'claude-code', 'both'].includes(args[1])) {
    return args[1];
  }
  if (args.length || !process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('workrelay init --agent codex|claude-code|both 중 하나를 지정하세요.');
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    process.stdout.write('어디에 설치할까요?\n  1. Codex\n  2. Claude Code\n  3. 둘 다\n선택 (1/2/3): ');
    for await (const line of rl) {
      const idx = ['1', '2', '3'].indexOf(line.trim());
      if (idx < 0) throw new Error('선택은 1, 2, 3 중 하나입니다. 다시 실행하세요.');
      return ['codex', 'claude-code', 'both'][idx];
    }
    throw new Error('선택이 취소되었습니다.');
  } finally { rl.close(); }
}

const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
function directory(dir) {
  const entry = stat(dir);
  if (entry && !entry.isDirectory()) throw new Error(`일반 디렉터리가 아닙니다(링크 포함): ${dir}`);
  return entry;
}

function validateRuntime() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 이상이 필요합니다.');
  if (!manifest.os?.includes(process.platform) || !manifest.cpu?.includes(process.arch)) {
    throw new Error(`현재 플랫폼과 아키텍처에 맞는 패키지가 필요합니다: ${process.platform}/${process.arch}`);
  }
  if (!directory(payload) || !directory(runtime) ||
      (multiPlatform && (!directory(prebuilds) || stat(path.join(runtime, 'flock.node')))) ||
      !stat(binding)?.isFile() || !stat(path.join(payload, 'SKILL.md'))?.isFile() ||
      !stat(path.join(runtime, 'workrelay.cjs'))?.isFile()) {
    throw new Error('스킬 본문 또는 실행기가 없는 패키지입니다. 검증된 npm 배포물을 사용하세요.');
  }
  try {
    const lock = require(binding);
    if (typeof lock.tryExclusiveLock !== 'function' || typeof lock.processGroupCallsDenied !== 'function') {
      throw new Error('Invalid lock binding');
    }
  } catch {
    throw new Error('현재 플랫폼에서 파일 잠금 모듈을 실행할 수 없습니다. 이 환경에서 빌드한 패키지를 사용하세요.');
  }
}

// Check existing ancestors even for custom homes outside $HOME. Allow macOS's
// system-owned /tmp and /var aliases, not arbitrary redirected config paths.
function parentPaths(root) {
  if (process.platform === 'darwin') {
    const first = root.match(/^\/(tmp|var)(?:\/|$)/)?.[1];
    if (first && fs.realpathSync('/' + first) === '/private/' + first) root = '/private' + root;
  }
  const parents = [];
  for (let p = root; p !== path.dirname(p); p = path.dirname(p)) parents.unshift(p);
  return [...parents, path.join(root, 'skills')];
}

// Compare and install the same tree. Only the selected binding belongs in a skill.
function entries(source) {
  const files = new Map(fs.readdirSync(source).map(name => [name, path.join(source, name)]));
  if (multiPlatform && source === runtime) files.set('flock.node', binding);
  return files;
}

function inspectTree(source, target) {
  const files = entries(source);
  const expected = [...files.keys()].sort();
  const actual = fs.readdirSync(target).sort();
  if (expected.length !== actual.length || expected.some((name, i) => name !== actual[i])) return false;
  return expected.every(name => {
    const src = files.get(name);
    const dest = path.join(target, name);
    const a = fs.lstatSync(src);
    const b = fs.lstatSync(dest);
    if (a.isDirectory()) return b.isDirectory() && inspectTree(src, dest);
    return a.isFile() && b.isFile() && a.size === b.size &&
      (a.mode & 0o111) === (b.mode & 0o111) && fs.readFileSync(src).equals(fs.readFileSync(dest));
  });
}

function preflight(host) {
  const root = process.env[host.env] || path.join(os.homedir(), host.dir);
  if (!path.isAbsolute(root)) throw new Error(`${host.env}에는 절대 경로가 필요합니다: ${root}`);
  const parents = parentPaths(path.resolve(root));
  parents.forEach(directory);
  const target = path.join(parents.at(-1), 'workrelay');
  const existing = stat(target);
  if (existing && (!existing.isDirectory() || !inspectTree(payload, target))) {
    throw new Error(`기존 설치를 변경하지 않았습니다: ${target}\n내용·버전·링크가 다릅니다. 기존 설치를 그대로 사용하거나, 확인 후 스킬 폴더 밖에 백업하고 다시 실행하세요.`);
  }
  return { host, parents, target, existing: Boolean(existing) };
}

function copyEntries(src, dest, top = false) {
  const files = entries(src);
  const names = [...files.keys()].filter(name => !top || name !== 'SKILL.md');
  if (top) names.push('SKILL.md'); // Only expose the host entry point after all helpers exist.
  for (const name of names) {
    const from = files.get(name);
    const to = path.join(dest, name);
    const entry = fs.lstatSync(from);
    if (entry.isDirectory()) {
      fs.mkdirSync(to, { mode: 0o700 });
      copyEntries(from, to);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    } else {
      throw new Error(`스킬 패키지에 일반 파일이 아닌 항목이 있습니다: ${name}`);
    }
  }
}

function install(plan) {
  const { host, parents, target } = plan;
  if (!plan.existing) {
    for (const parent of parents) {
      if (!directory(parent)) {
        try { fs.mkdirSync(parent, { mode: 0o700 }); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
        directory(parent);
      }
    }
    // Reserve exclusively: a concurrent install cannot overwrite even an empty directory.
    fs.mkdirSync(target, { mode: 0o700 });
    try { copyEntries(payload, target, true); }
    catch (error) {
      throw new Error(`설치 미완료: ${target}\n파일을 자동 삭제하지 않았습니다. 이 폴더를 확인·보관한 후 다시 실행하세요.\n${error.message}`);
    }
  }
  console.log(`${host.label}: ${plan.existing ? '이미 같은 스킬이 설치되어 있습니다' : '설치 완료'} (${target})\n  새 대화에서 ${host.invoke} 뒤에 요청을 입력하세요.`);
}

async function main(args) {
  const flags = args.join(' ');
  if (!args.length || ['--help', '-h', 'init --help', 'init -h'].includes(flags)) return console.log(help);
  if (args.length === 1 && ['--version', '-v'].includes(args[0])) return console.log(version);
  if (args[0] !== 'init') throw new Error('알 수 없는 명령입니다. workrelay --help를 확인하세요.');
  const choice = await select(args.slice(1));
  validateRuntime();
  const plans = (choice === 'both' ? Object.values(hosts) : [hosts[choice]]).map(preflight);
  if (plans.length === 2) {
    const [a, b] = plans.map(p => p.target);
    // Volumes may be case-sensitive or case-insensitive. Do not infer equality
    // from spelling alone, or let one host write inside the other's payload.
    const key = p => ['darwin', 'win32'].includes(process.platform) ? p.normalize('NFD').toUpperCase().normalize('NFD') : p;
    const x = key(a), y = key(b);
    if (a !== b && x === y) throw new Error('두 설치 경로의 철자가 모호합니다. 같은 경로는 같은 표기로 지정하세요.');
    if (x.startsWith(y + path.sep) || y.startsWith(x + path.sep)) throw new Error('두 설치 경로를 서로 중첩할 수 없습니다.');
  }
  for (let i = 0; i < plans.length; i++) {
    if (i && plans[i].target === plans[0].target) plans[i].existing = true;
    install(plans[i]);
  }
}
main(process.argv.slice(2)).catch(error => {
  console.error(`WorkRelay: ${error.message}`);
  process.exitCode = 1;
});
