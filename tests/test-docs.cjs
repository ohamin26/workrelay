'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const mainUrl = /^https:\/\/(?:www\.)?github\.com\/ohamin26\/workrelay\/(?:blob|tree)\/main\//i;

function exists(file) {
  return fs.statSync(file, { throwIfNoEntry: false });
}

function markdown(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const entry = path.join(dir, item.name);
    if (item.isDirectory()) return markdown(entry);
    return item.isFile() && item.name.endsWith('.md') ? [entry] : [];
  });
}

const pairedPaths = [
  path.join(root, 'README.md'),
  path.join(root, 'README.ko.md'),
  ...['docs', 'packages/workrelay', 'skills/workrelay'].flatMap((dir) => markdown(path.join(root, dir))),
];
const checkedPaths = [
  ...pairedPaths,
  path.join(root, 'AGENTS.md'),
];

function display(file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function visibleLines(text) {
  let fence = null;
  let frontMatter = /^---\s*\r?\n/.test(text);
  // Keep line numbers; ignore Markdown examples and hidden comments.
  return text.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\r\n]/g, ' '))
    .split(/\r?\n/).map((line, index) => {
      if (frontMatter) {
        if (index && /^---\s*$/.test(line)) frontMatter = false;
        return '';
      }
      if (fence) {
        const closing = /^\s{0,3}(`+|~+)\s*$/.exec(line)?.[1];
        if (closing && closing[0] === fence[0] && closing.length >= fence.length) fence = null;
        return '';
      }
      const opening = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (opening) {
        fence = opening;
        return '';
      }
      return line;
    });
}

const readLines = (file) => visibleLines(fs.readFileSync(file, 'utf8'));
const anchorsByFile = new Map();

function linkDestinations(line, { includeDefinitions = true } = {}) {
  const visible = line.replace(/(`+).*?\1/g, '');
  // Ordinary links/images and reference definitions. Angle destinations may contain spaces.
  const inline = /\]\(\s*(?:<([^>]+)>|((?:[^\s()]|\([^()\n]*\))+))/g;
  const reference = includeDefinitions && /^\s{0,3}\[[^\]]+\]:\s*(?:<([^>]+)>|(\S+))/.exec(visible);
  return [...Array.from(visible.matchAll(inline), (m) => m[1] ?? m[2]),
    ...(reference ? [reference[1] ?? reference[2]] : [])];
}

function resolveLocal(from, target) {
  const mainFile = mainUrl.test(target);
  if (!mainFile && /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return null;
  const [pathname, fragment] = target.replace(mainUrl, '').split('#');
  const relative = decodeURIComponent(pathname.split('?')[0]).replace(/^\/+/, '');
  return {
    file: relative ? path.resolve(mainFile || pathname.startsWith('/') ? root : path.dirname(from), relative) : from,
    anchor: fragment ? decodeURIComponent(fragment) : '',
  };
}

function anchors(file) {
  if (anchorsByFile.has(file)) return anchorsByFile.get(file);
  const result = new Set();
  const headingSlugs = new Set();
  const lines = readLines(file);
  for (const [i, line] of lines.entries()) {
    for (const match of line.matchAll(/<a\s+[^>]*?(?:id|name)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      result.add(match[1]);
    }
    let title = /^\s{0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$/.exec(line)?.[1];
    if (!title && i !== 0 && /^\s{0,3}(?:=+|-+)\s*$/.test(line)) {
      const before = lines[i - 1];
      if (before && !/^\s*(?:[|#<>]|[-*+]\s)/.test(before)) title = before.trim();
    }
    if (!title) continue;
    const base = title.trim().toLowerCase()
      .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/[\p{P}\p{S}]/gu, (char) => '-_'.includes(char) ? char : '')
      .replace(/ /g, '-');
    let slug = base;
    for (let duplicate = 1; headingSlugs.has(slug); duplicate += 1) slug = base + '-' + duplicate;
    result.add(slug);
    headingSlugs.add(slug);
  }
  anchorsByFile.set(file, result);
  return result;
}

test('public guides and packaged skill docs have a reciprocal language switch near the top', () => {
  const problems = [];
  for (const file of pairedPaths.sort()) {
    const peer = file.endsWith('.ko.md') ? file.replace(/\.ko\.md$/, '.md') : file.replace(/\.md$/, '.ko.md');
    if (!exists(peer)?.isFile()) {
      problems.push(display(file) + ': missing ' + display(peer));
      continue;
    }
    if (!exists(file)?.isFile()) continue; // Its peer will report a missing fixed root path.
    const opening = readLines(file).filter((line) => line.trim()).slice(0, 8);
    const links = opening.flatMap((line) => linkDestinations(line, { includeDefinitions: false }));
    if (!links.some((target) => resolveLocal(file, target)?.file === peer)) {
      problems.push(display(file) + ': no near-top switch to ' + display(peer));
    }
  }
  assert.deepEqual(problems, []);
});

test('repository links resolve to a local path and any Markdown fragment is present', () => {
  const problems = [];
  for (const file of checkedPaths.sort()) {
    if (!exists(file)?.isFile()) continue; // A missing paired guide is reported by the edition test.
    for (const [index, line] of readLines(file).entries()) {
      for (const destination of linkDestinations(line)) {
        const label = display(file) + ':' + (index + 1);
        let link;
        try {
          link = resolveLocal(file, destination);
        } catch {
          problems.push(label + ': invalid URI encoding in ' + destination);
          continue;
        }
        if (!link) continue;
        const stat = exists(link.file);
        if ((!stat?.isFile() && !stat?.isDirectory()) ||
            (link.file !== root && !link.file.startsWith(root + path.sep))) {
          problems.push(label + ': missing repository path ' + destination);
        } else if (link.anchor && link.file.endsWith('.md') && !anchors(link.file).has(link.anchor)) {
          problems.push(label + ': missing heading or explicit anchor ' + destination);
        }
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('each README links to the matching language edition of the optional archive guide', () => {
  for (const suffix of ['.md', '.ko.md']) {
    const readme = path.join(root, 'README' + suffix);
    const guide = path.join(root, 'docs', 'standalone-runner', 'archive' + suffix);
    const links = readLines(readme).flatMap((line) => linkDestinations(line));
    assert.ok(links.some((target) => resolveLocal(readme, target)?.file === guide), `${display(readme)}: missing archive guide link`);
  }
});

test('both archive guide editions identify the pinned standalone runner', () => {
  const repository = 'https://github.com/ohamin26/workrelay';
  const history = [
    repository + '/tree/standalone-runner-v0.1.0',
    repository + '/commit/9e6631f90e9f2d15bdaf795be2c0362c1798d733',
  ];
  for (const suffix of ['.md', '.ko.md']) {
    const guide = 'docs/standalone-runner/archive' + suffix;
    const links = readLines(path.join(root, guide)).flatMap((line) => linkDestinations(line));
    for (const url of history) assert.ok(links.includes(url), `${guide}: missing archived runner link ${url}`);
  }
});

test('previously published Korean bookmarks still resolve on their original default paths', () => {
  const compatibility = {
    'README.md': ['1-내-환경에-설치', '2-첫-작업-요청'],
    'docs/github-project/branch-naming.md': ['직접-만들거나-실행기로-만들-때'],
    'docs/github-project/workflow.md': ['원본-저장소의-쓰기-권한', '자체-개발-pr-머지-조건'],
    'docs/installation/npm.md': ['npm-설치기-하나의-스킬-세-가지-설치-선택', '터미널에서-설치', '재설치와-베타에서-교체'],
    'docs/installation/quickstart.md': ['설치-확인과-문제-해결'],
    'docs/portable-intake/usage.md': ['범용-작업-접수와-프로필', '프로필-준비', '채팅-요청-접수', '파일-요청-접수', '제출-전-경계'],
    'docs/pr-handoff/usage.md': ['검증된-커밋을-pr로-인계하기', '무엇을-준비하나', '조회--필요할-때만-생성', '다시-실행할-때'],
    'docs/pr-workflow/design.md': ['3-이슈가-있든-없든-같은-실행-순서'],
    'docs/self-hosting/stable/release.md': ['이미-설치한-경우-교체와-복귀', '릴리스-담당자-확인'],
    'docs/verification-evidence/usage.md': ['완료-조건과-검증-근거-기록', '준비', '관찰-결과-기록', '근거-보호와-한계'],
  };
  const missing = Object.entries(compatibility).flatMap(([file, fragments]) => {
    const full = path.join(root, file);
    const found = exists(full)?.isFile() ? anchors(full) : new Set();
    return fragments.filter((fragment) => !found.has(fragment)).map((fragment) => file + '#' + fragment);
  });
  assert.deepEqual(missing, []);
});
