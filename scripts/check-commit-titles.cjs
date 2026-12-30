'use strict';

const { execFileSync } = require('node:child_process');

const types = ['feat', 'fix', 'docs', 'refactor', 'test', 'ci', 'chore', 'build', 'perf', 'style', 'revert'];
const header = /^([a-z]+)(?:\([^\s():!]+\))?!?: \S.*$/u;

function validTitle(title) {
  const match = header.exec(title);
  return !!match && types.includes(match[1]);
}

function commit(ref) {
  return execFileSync('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'],
    { encoding: 'utf8' }).trim();
}

function main([base, head, title]) {
  if (!base || !head || title === undefined) {
    throw new Error('Usage: node scripts/check-commit-titles.cjs BASE HEAD "PR title"');
  }
  const invalid = [];
  if (!validTitle(title)) invalid.push('PR 제목');

  // %s joins lines in the first paragraph. Read the raw message to check only line one.
  const range = commit(base) + '..' + commit(head);
  const fields = execFileSync('git', ['log', '-z', '--format=%H%x00%B', range, '--'],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\0');
  for (let i = 0; i < fields.length - 1; i += 2) {
    const firstLine = fields[i + 1].split(/\r?\n/, 1)[0];
    if (!validTitle(firstLine)) invalid.push('커밋 ' + fields[i].slice(0, 12));
  }
  if (invalid.length) {
    console.error(invalid.join(', ') + ' 형식을 확인하세요. 예시 — feat: 작업 복구 추가, fix(cli): 입력 오류 수정');
    console.error('사용 가능한 유형 — ' + types.join(', '));
    process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { validTitle };
