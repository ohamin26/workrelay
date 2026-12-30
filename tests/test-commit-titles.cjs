'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { validTitle } = require('../scripts/check-commit-titles.cjs');

test('accepts Korean summaries, scopes, breaking changes and squash PR numbers', () => {
  for (const type of ['feat', 'fix', 'docs', 'refactor', 'test', 'ci', 'chore', 'build', 'perf', 'style', 'revert']) {
    assert.ok(validTitle(type + ': 변경 사항 요약'));
  }
  for (const title of ['fix(cli): 재시도 처리', 'feat!: 입력 형식 변경', 'refactor(core)!: 경로 변경 (#42)']) {
    assert.ok(validTitle(title), title);
  }
});

test('rejects missing or unknown types, malformed scopes and empty or multiline descriptions', () => {
  for (const title of ['', '문서 정리', 'feature: 기능 추가', 'Feat: 기능 추가', 'typo: 오타 수정',
    'docs README 변경', 'docs:설치 안내', 'docs: ', 'docs:   ', 'docs:  제목', 'fix(): 오류',
    'fix( ): 오류', 'fix!(cli): 오류', 'fix: 제목\n본문', 'fix: 제목\r다음 줄']) {
    assert.equal(validTitle(title), false, JSON.stringify(title));
  }
});

test('checks the PR title and every first line in base..head, excluding history and the CI merge', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'workrelay-titles-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  function commit(message) {
    git('commit', '--allow-empty', '-qm', message);
    return git('rev-parse', 'HEAD');
  }
  const base = commit('old title without a type');
  const first = commit('docs: 사용법 추가\n\nThis body needs no prefix.');
  const bad = commit('fix:\n설명은 첫 줄에 있어야 합니다');
  const head = commit('test: 검증 추가');
  commit('synthetic merge outside PR head');

  const script = join(__dirname, '../scripts/check-commit-titles.cjs');
  const check = (sha, title) => spawnSync(process.execPath, [script, base, sha, title], { cwd, encoding: 'utf8' });
  assert.equal(check(first, 'docs: 설치 안내').status, 0);
  const edited = check(first, '설치 안내');
  assert.equal(edited.status, 1);
  assert.match(edited.stderr, /PR/);
  const multiple = check(head, 'fix(cli): 변경 유형 검사');
  assert.equal(multiple.status, 1);
  assert.ok(multiple.stderr.includes(bad.slice(0, 7)));
  assert.ok(!multiple.stderr.includes(base.slice(0, 7)));
  assert.notEqual(check('f'.repeat(40), 'docs: 없는 커밋').status, 0);
});
