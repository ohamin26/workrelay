# npm 설치기: 하나의 스킬, 세 가지 설치 선택

**상태: 정식 게시 전 로컬 후보.** 지금 실제 사용자 홈에 공개 베타를 설치하려면 [README의 GitHub 방법](../../README.md#1-내-환경에-설치)을 사용하세요. 레지스트리에서 동명의 패키지를 가져오지 마세요.

## 게시 후의 사용 방식

정식 게시가 확인되면 `npx workrelay@1.0.0 init` 한 줄로 시작할 수 있도록 준비한 패키지입니다. Node.js 22 이상과 Ruby가 필요합니다. 검증 환경은 macOS와 Linux CI이며 Windows에서의 동작까지 보장하지 않습니다. 설치기는 Claude Code나 Codex 자체를 설치하거나 로그인하지 않습니다. 메뉴에서 **1. Codex / 2. Claude Code / 3. 둘 다**를 고릅니다. 자동화에서는 `init --agent codex`, `init --agent claude-code`, `init --agent both`를 사용합니다.

| 선택 | 스킬이 놓이는 기본 위치 | 새 대화에서 사용 |
|---|---|---|
| Codex | `~/.codex/skills/workrelay` | `$workrelay …` |
| Claude Code | `~/.claude/skills/workrelay` | `/workrelay …` |
| 둘 다 | 위 두 곳 | 그때 요청한 도구 하나만 실행 |

사용자 지정 `CODEX_HOME`과 `CLAUDE_CONFIG_DIR`을 존중합니다. 스킬은 패키지에 포함되므로 설치 중 GitHub에서 다시 받지 않습니다. Git과 인증된 `gh`는 나중에 PR을 인계할 때 필요합니다.

## 게시 전에 실제 tarball을 시험하려면

유지보수자용 예제입니다. 저장소 루트에서 Bash로 실행하세요. 임시 홈과 오프라인 npm 캐시를 사용하므로 실제 사용자 설정을 건드리지 않습니다.

```bash
set -eu
LAB=$(mktemp -d)
npm run pack:workrelay -- --out-dir "$LAB"
(
  export HOME="$LAB/home" CODEX_HOME="$LAB/home/.codex" CLAUDE_CONFIG_DIR="$LAB/home/.claude"
  export npm_config_cache="$LAB/npm-cache" npm_config_userconfig="$LAB/empty.npmrc"
  mkdir -p "$HOME"
  cd "$HOME"
  npm exec --offline --yes --package="$LAB/workrelay-1.0.0.tgz" -- workrelay init --agent both
)
```

같은 파일로 다시 실행하면 동일한 정상 설치는 변경하지 않습니다. 사용자 수정본, 추가 파일, 다른 내용의 설치본이 있으면 기존 폴더를 보존하고 중단합니다. 기존 GitHub CLI 베타에는 출처 정보가 추가된 `SKILL.md`가 있어 그대로는 동일 설치가 아닙니다. 잘 작동하는 베타를 억지로 교체할 필요는 없습니다. 교체할 때만 실행 중인 작업을 멈추고 원래 스킬 폴더를 스킬 검색 경로 밖에 별도로 보관한 뒤 다시 실행하세요. 프로필·기록·worktree·로그는 이동하지 않습니다.

호스트별 설치·재설치·충돌 검사와 첫 요청까지 재현하려면 `npm run test:workrelay-package`를 실행합니다. 패키지 생성과 테스트는 npm 게시가 아닙니다. [게시 승인과 버전 확인](../self-hosting/stable/release.md#릴리스-담당자-확인)
