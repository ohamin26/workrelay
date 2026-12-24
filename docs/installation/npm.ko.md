# npm 설치기: 하나의 스킬, 세 가지 설치 선택

[English](npm.md) | [한국어](npm.ko.md)

WorkRelay `1.2.0`을 설치하려면 아래 버전 명령을 사용하세요. 준비물은 Node.js 22 이상(npx 포함)과 Ruby입니다. WorkRelay는 Codex와 Claude Code에 같은 스킬을 설치하며 호스트 앱을 설치하거나 대신 로그인하지 않습니다.

## 터미널에서 설치

```sh
npx workrelay@1.2.0 init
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

## 이전 npm 설치본 업그레이드

더 새 패키지를 설치해도 내용이 다른 기존 스킬은 **덮어쓰지 않습니다**. 예를 들어, 실행 명령에 버전을 명시해도 설치 폴더에 1.0.2가 있으면 초기화 도구가 안전하게 중단합니다. 해당 폴더를 지우거나 강제 옵션을 사용하지 마세요.

호스트 하나씩 업그레이드하고 스킬 검색 경로 밖에 비공개 백업을 보관하세요. 아래 Bash 예시는 Codex 기본 경로용입니다. Claude Code는 `~/.codex/skills/workrelay`를 `~/.claude/skills/workrelay`로, `codex`를 `claude-code`로 바꾸세요. `CODEX_HOME`이나 `CLAUDE_CONFIG_DIR`을 지정했다면 해당 설정 경로를 사용해야 합니다. 먼저 해당 호스트에서 진행 중인 WorkRelay 작업을 멈추세요.

```bash
set -eu
TARGET="$HOME/.codex/skills/workrelay"
BACKUP_ROOT="$HOME/.workrelay-backups"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$BACKUP_ROOT/workrelay-$STAMP"

# 링크, 설치본 누락, 이미 사용 중인 백업 위치라면 중단합니다.
test -d "$TARGET"
test ! -L "$TARGET"
test -f "$TARGET/SKILL.md"
test ! -L "$TARGET/SKILL.md"
test ! -e "$BACKUP"
test ! -L "$BACKUP"
if test -L "$BACKUP_ROOT" || { test -e "$BACKUP_ROOT" && ! test -d "$BACKUP_ROOT"; }; then
  echo "백업 경로가 실제 디렉터리가 아닙니다: $BACKUP_ROOT" >&2
  exit 1
fi
mkdir -m 700 -p "$BACKUP_ROOT"
test -d "$BACKUP_ROOT"
test ! -L "$BACKUP_ROOT"
chmod 700 "$BACKUP_ROOT"
mv "$TARGET" "$BACKUP"

# 설치 실패 시 기존 스킬 폴더를 그대로 복원합니다.
restore_previous() {
  if test -e "$TARGET" || test -L "$TARGET"; then
    FAILED="$BACKUP_ROOT/workrelay-failed-$STAMP"
    if test -e "$FAILED" || test -L "$FAILED"; then
      echo "기존 설치본은 $BACKUP에, 부분 설치본은 $TARGET에 남았습니다. 두 경로를 직접 확인하세요." >&2
      return 1
    fi
    mv "$TARGET" "$FAILED" || return 1
  fi
  mv "$BACKUP" "$TARGET" || return 1
  echo "업그레이드 실패. 기존 설치본을 $TARGET로 복원했습니다. $BACKUP 경로는 더 이상 없습니다." >&2
  if test -n "${FAILED:-}"; then
    echo "부분 설치 보존 위치: $FAILED" >&2
  fi
}
if ! npx --yes workrelay@1.2.0 init --agent codex; then
  restore_previous || echo "기존 설치본이 보존된 $BACKUP 경로를 확인하세요." >&2
  exit 1
fi
if ! test -d "$TARGET" || test -L "$TARGET" || ! test -f "$TARGET/SKILL.md" || test -L "$TARGET/SKILL.md"; then
  restore_previous || echo "기존 설치본이 보존된 $BACKUP 경로를 확인하세요." >&2
  exit 1
fi
printf '새 스킬: %s\n백업: %s\n' "$TARGET" "$BACKUP"
```

설치하려는 정확한 버전을 패키지 명령에 사용하세요. 같은 파일시스템에서 폴더를 옮기므로 되돌릴 수 있습니다. 새 버전을 확인했는데 문제가 있으면 새 설치 폴더를 다른 곳으로 옮긴 뒤 백업 폴더를 복원합니다. 새 대화에서 새 버전이 호출되고 기존 작업에 영향을 주지 않는지 확인하기 전까지 백업을 삭제하지 마세요. 이 절차는 설치기의 덮어쓰기 차단 정책을 유지합니다.

`0.5.0` 스킬로 시작한 작업을 업그레이드 후 재개할 때는 원래 접수·프로필·고정 계획을 보존하세요. 현행 스킬은 실행 경로를 명시적으로 바인딩합니다. 경로가 고정(sealed)되지 않은 기존 작업은 같은 `route.rb --intake ...` 명령과 옵션을 다시 실행해 검증·고정한 뒤 새 실행 ID로 검증 결과를 기록해야 합니다. 과거 완료 실행은 새 경로 바인딩 아래에서 유효하지 않습니다. 이전 실행을 현재 것으로 보이게 요청이나 계획을 고치지 마세요. [실행 경로 안내](../execution-routing/usage.ko.md) 및 [실행 참조](../../skills/workrelay/references/execution.ko.md)를 참고하세요.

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

`npm run test:workrelay-package`로 호스트 선택·재설치·충돌·첫 사용을 확인합니다. 패키징은 게시가 아닙니다. 유지보수자는 [릴리스 안내](../self-hosting/rollout.ko.md)([English](../self-hosting/rollout.md))를 따르세요.

## 유지보수자용 Node 전환 후보

게시된 버전에는 계속 Ruby가 필요합니다. 개발용 후보는 현재 운영체제와 CPU에 맞춰 빌드합니다. 저장소 루트에서 Node.js 22와 설치된 개발 의존성을 사용하세요. 다음 검사는 임시 홈에 Codex, Claude Code, 두 호스트 동시 설치를 각각 시험하고 작업을 중단한 뒤 재개합니다.

```sh
npm run build
node --test tests/qualification/install.test.cjs
```

후보는 비공개 시험용입니다. 실제 사용 중인 홈과 작업 기록은 분리하세요. [후보 검증 범위](../../tests/qualification/README.ko.md)에서 남은 전환 조건을 확인할 수 있습니다.

## 호환성

macOS와 Linux CI에서 검증했습니다. Windows는 검증하지 않았습니다.
