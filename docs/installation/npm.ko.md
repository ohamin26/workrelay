# npm 설치기: 하나의 스킬, 세 가지 설치 선택

[English](npm.md) | [한국어](npm.ko.md)

공식 [npm 패키지](https://www.npmjs.com/package/workrelay/v/1.0.2)는 `1.0.2`입니다. 준비물은 Node.js 22 이상(npx 포함)과 Ruby입니다. WorkRelay는 Codex와 Claude Code에 같은 스킬을 설치하며 호스트 앱을 설치하거나 대신 로그인하지 않습니다.

## 터미널에서 설치

```sh
npx workrelay@1.0.2 init
```

메뉴에서 **1. Codex / 2. Claude Code / 3. 둘 다**를 선택하세요. 메뉴를 건너뛸 때는 `--agent codex`, `--agent claude-code`, `--agent both` 중 하나를 사용합니다.

| 선택 | 기본 스킬 폴더 | 새 대화에서 호출 |
|---|---|---|
| Codex | `~/.codex/skills/workrelay` | `$workrelay …` |
| Claude Code | `~/.claude/skills/workrelay` | `/workrelay …` |
| 둘 다 | 위 두 폴더 | 요청한 호스트 하나만 실행 |

사용자 지정 `CODEX_HOME`과 `CLAUDE_CONFIG_DIR`을 존중합니다. 스킬이 패키지에 포함돼 GitHub에서 다시 내려받지 않습니다. 설치에는 npm 로그인이나 GitHub CLI가 필요 없지만, PR 인계에는 Git·인증된 `gh`·제출할 저장소 접근 권한이 필요합니다.

## 재설치하거나 GitHub 베타 교체

같은 버전의 동일 파일은 변경하지 않습니다. 사용자 수정·추가 파일·다른 내용·불완전한 설치가 있으면 덮어쓰지 않고 멈춥니다. GitHub CLI 베타에는 출처 메타데이터가 있어 달라질 수 있습니다. 작동하는 베타를 강제로 교체하지 마세요. 교체하려면 진행 중인 작업을 멈추고 스킬 폴더를 검색 경로 밖에 백업한 뒤 설치하세요. 프로필·작업 기록·worktree·로그는 그대로 둡니다.

## 유지보수자: 로컬 패키지 시험

저장소 루트에서 Bash로 실행합니다. 임시 홈과 오프라인 npm 캐시를 사용합니다.

```bash
set -eu
LAB=$(mktemp -d)
VERSION=$(node -p "require('./packages/workrelay/package.json').version")
npm run pack:workrelay -- --out-dir "$LAB"
(
  export HOME="$LAB/home" CODEX_HOME="$LAB/home/.codex" CLAUDE_CONFIG_DIR="$LAB/home/.claude"
  export npm_config_cache="$LAB/npm-cache" npm_config_userconfig="$LAB/empty.npmrc"
  mkdir -p "$HOME"
  cd "$HOME"
  npm exec --offline --yes --package="$LAB/workrelay-$VERSION.tgz" -- workrelay init --agent both
)
```

`npm run test:workrelay-package`로 호스트 선택·재설치·충돌·첫 사용을 확인합니다. 패키징은 게시가 아닙니다. [유지보수자 릴리스 안내](../self-hosting/stable/release.md)는 한국어 문서입니다.

## 호환성

macOS와 Linux CI에서 검증했습니다. Windows는 검증하지 않았습니다.
