# npm 설치기: 하나의 스킬, 세 가지 설치 선택

[공식 npm 패키지](https://www.npmjs.com/package/workrelay/v/1.0.0)의 버전은 `1.0.0`입니다. Node.js 22 이상과 Ruby가 필요합니다. 설치기는 Codex나 Claude Code 자체를 설치하거나 대신 로그인하지 않습니다.

## 터미널에서 설치

```sh
npx workrelay@1.0.0 init
```

메뉴에서 **1. Codex / 2. Claude Code / 3. 둘 다**를 선택하세요. 메뉴 없이 두 환경에 설치하려면 `npx workrelay@1.0.0 init --agent both`를 사용하세요. 한 곳만 지정할 때는 `both` 대신 `codex` 또는 `claude-code`를 씁니다.

| 선택 | 스킬이 놓이는 기본 위치 | 새 대화에서 사용 |
|---|---|---|
| Codex | `~/.codex/skills/workrelay` | `$workrelay …` |
| Claude Code | `~/.claude/skills/workrelay` | `/workrelay …` |
| 둘 다 | 위 두 곳 | 그때 요청한 도구 하나만 실행 |

사용자 지정 `CODEX_HOME`과 `CLAUDE_CONFIG_DIR`을 존중합니다. 스킬은 패키지에 포함되므로 설치 중 GitHub에서 다시 받지 않습니다. Git과 인증된 `gh`는 나중에 PR을 인계할 때 필요합니다.

## 재설치와 베타에서 교체

같은 버전을 다시 설치해도 내용이 같으면 변경하지 않습니다. 사용자 수정본, 추가 파일, 다른 내용의 설치본이 있으면 기존 폴더를 보존하고 중단합니다. 기존 GitHub CLI 베타에는 출처 정보가 추가된 `SKILL.md`가 있어 그대로는 동일 설치가 아닙니다. 잘 작동하는 베타를 억지로 교체할 필요는 없습니다. 교체할 때만 실행 중인 작업을 멈추고 원래 스킬 폴더를 스킬 검색 경로 밖에 별도로 보관한 뒤 다시 실행하세요. 프로필·기록·worktree·로그는 이동하지 않습니다.

## 유지보수자: 로컬 tarball 시험

저장소 루트에서 Bash로 실행하세요. 임시 홈과 오프라인 npm 캐시를 사용하므로 실제 사용자 설정을 건드리지 않습니다.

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

호스트별 설치·재설치·충돌 검사와 첫 요청까지 재현하려면 `npm run test:workrelay-package`를 실행합니다. 패키지 생성과 테스트는 npm 게시가 아닙니다. [게시 승인과 버전 확인](../self-hosting/stable/release.md#릴리스-담당자-확인)

검증 환경은 macOS와 Linux CI입니다. Windows에서의 동작까지 검증한 것은 아닙니다.
