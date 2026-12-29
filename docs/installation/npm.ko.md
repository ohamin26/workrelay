# WorkRelay 설치와 업데이트

[English](npm.md) | [한국어](npm.ko.md)

<a id="npm-설치기-하나의-스킬-세-가지-설치-선택"></a>

<a id="호환성"></a>

**WorkRelay 2.0.0** · Node.js 22 이상과 npm · macOS 또는 glibc 기반 Linux(arm64, x64)

[기존 설치 업데이트](#이전-npm-설치본-업그레이드) · [이전 버전 복원](#이전-설치본으로-복귀하거나-작업-재개) · [소스에서 빌드](#소스에서-빌드하고-설치)

## 터미널에서 설치

```sh
npx workrelay@2.0.0 init
```

메뉴에서 설치할 도구를 고르세요. 메뉴 없이 설치하려면 명령 끝에 `--agent codex`, `--agent claude-code`, `--agent both` 중 하나를 붙이세요.

| 설치 대상 | 기본 설치 경로 | 새 대화에서 쓰는 명령 |
|---|---|---|
| Codex | `~/.codex/skills/workrelay` | `$workrelay …` |
| Claude Code | `~/.claude/skills/workrelay` | `/workrelay …` |
| 둘 다 | 위 두 폴더 | 요청을 보낸 도구에서 실행 |

Codex나 Claude Code에 로그인한 뒤 **새 대화**에서 [설치를 확인하세요](quickstart.ko.md). `CODEX_HOME`이나 `CLAUDE_CONFIG_DIR`을 설정했다면 해당 폴더 아래에 설치됩니다.

설치할 때는 npm 로그인이나 GitHub CLI가 필요 없습니다. [PR을 열려면](../pr-handoff/usage.ko.md) 저장소 쓰기 권한을 확인하고 Git을 설치한 뒤 GitHub CLI(`gh`)에 로그인하세요.

<a id="재설치하거나-github-베타-교체"></a>
<a id="재설치와-github-베타-버전-교체"></a>
<a id="이전-npm-설치본-업그레이드"></a>

## npm으로 설치한 WorkRelay 업데이트하기

설치된 파일이 모두 같으면 그대로 둡니다. 파일이 하나라도 다르거나 빠져 있으면 덮어쓰지 않고 멈춥니다. 이때는 아래 순서로 업데이트하세요.

**1. 작업을 멈추세요.** WorkRelay와 작업을 맡은 도구가 모두 종료됐는지 확인하세요. 기존 스킬을 지우지 말고 프로필, 저장소, 작업 기록과 로그는 원래 위치에 두세요.

**2. 설치 파일을 준비하세요.** 직접 빌드했다면 `WORKRELAY_TARBALL`에 해당 파일의 절대 경로를 지정하고 3단계로 넘어가세요.

```sh
WORKRELAY_BUILD_DIR=$(mktemp -d) &&
npm pack --ignore-scripts --pack-destination "$WORKRELAY_BUILD_DIR" workrelay@2.0.0 &&
WORKRELAY_TARBALL="$WORKRELAY_BUILD_DIR/workrelay-2.0.0.tgz"
```

**3. 기존 스킬을 백업하고 교체하세요.** 아래 스크립트는 기존 폴더를 `~/.workrelay-backups`로 옮깁니다. 설치에 실패하면 복원을 시도합니다.

<details>
<summary>백업과 설치를 한 번에 실행하는 Bash 스크립트</summary>

첫 줄의 `AGENT`를 `codex` 또는 `claude-code`로 설정하고 **2단계와 같은 터미널**에서 실행하세요. 둘 다 업데이트하려면 한쪽을 확인한 뒤 값을 바꿔 한 번 더 실행하세요.

```bash
AGENT=codex
(
set -eu
case "$AGENT" in
  codex) TARGET="${CODEX_HOME:-$HOME/.codex}/skills/workrelay" ;;
  claude-code) TARGET="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/workrelay" ;;
  *) exit 1 ;;
esac
BACKUP_ROOT="$HOME/.workrelay-backups"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$BACKUP_ROOT/workrelay-$AGENT-$STAMP"

# 링크, 설치본 누락, 이미 사용 중인 백업 위치라면 중단합니다.
case "${WORKRELAY_TARBALL:-}" in
  /*) test -f "$WORKRELAY_TARBALL" ;;
  *) echo 'WORKRELAY_TARBALL에 준비한 .tgz 파일의 절대 경로를 지정하세요.' >&2; exit 1 ;;
esac
case "$TARGET" in
  /*) ;;
  *) echo '스킬 설치 경로는 절대 경로여야 합니다.' >&2; exit 1 ;;
esac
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
    FAILED="$BACKUP_ROOT/workrelay-$AGENT-failed-$STAMP"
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
if ! npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent "$AGENT"; then
  restore_previous || echo "기존 설치본이 보존된 $BACKUP 경로를 확인하세요." >&2
  exit 1
fi
if ! test -d "$TARGET" || test -L "$TARGET" || ! test -f "$TARGET/SKILL.md" || test -L "$TARGET/SKILL.md"; then
  restore_previous || echo "기존 설치본이 보존된 $BACKUP 경로를 확인하세요." >&2
  exit 1
fi
printf '새 스킬: %s\n백업: %s\n' "$TARGET" "$BACKUP"
)
```

</details>

**4. 새 대화에서 [설치를 확인하세요](quickstart.ko.md).** 이전 버전으로 시작한 작업이 모두 끝날 때까지 백업을 보관하세요.

<a id="이전-설치본으로-복귀하거나-작업-재개"></a>

### 이전 버전으로 돌아가거나 작업 이어가기

작업을 멈춘 뒤 새 스킬 폴더를 `skills` 밖으로 옮기고 백업을 원래 위치로 돌려놓으세요. 자동화에서 실행 경로를 바꿨다면 함께 되돌리세요.

**스킬을 복원해도 작업 기록은 그대로 남습니다.** 이전 버전이 새 기록을 읽지 못할 수 있습니다. 같은 기록을 쓰는 도구와 예약 작업이 모두 호환되는지 먼저 확인하세요.

| 작업 상태 | 이어가는 방법 |
|---|---|
| 요청과 계획만 저장한 상태 | 요청 원문과 작업 ID, 요청을 처음 기록한 파일과 검증 계획을 보관하세요. [작업 방식](../../skills/workrelay/references/execution.ko.md)을 다시 지정했다면 새 실행 ID로 전체 검증 결과를 남기세요. |
| `supervise`로 진행하던 작업 | [마지막 상태부터 확인](../task-resume/usage.ko.md#status)하세요. WorkRelay가 종료됐다면 처음 사용한 도구와 검증 프로그램을 그대로 지정해 `supervise resume`을 실행하세요. 재시작과 자동 수정 횟수는 그대로 유지됩니다. |
| PR 생성이나 머지를 요청했지만 응답을 받지 못한 경우 | 처음 쓴 명령(`handoff`, `finish`, `merge`)에서 게시나 머지 승인 옵션을 빼고 결과를 조회하세요. 작업 ID와 검증 ID, 저장소와 브랜치는 바꾸지 마세요. |
| 기록을 읽지 못하거나 GitHub에서 결과를 확인할 수 없는 경우 | 기록을 고치지 말고 해당 작업을 진행했던 버전과 실행 환경부터 확인하세요. |

[이전 버전별 안내](../README.ko.md#previous-versions) · [자동 복구와 독립 검증 설정](../../skills/workrelay/references/supervision.ko.md)

## 소스에서 빌드하고 설치

배포할 컴퓨터와 운영체제·CPU가 같은 환경에서 빌드하세요. Node.js 헤더와 C 컴파일러가 필요합니다. macOS에서는 Command Line Tools를 설치하면 됩니다. `node_api.h`를 찾지 못하면 해당 폴더를 `WORKRELAY_NODE_INCLUDE`에 지정하세요.

저장소가 이미 있다면 복제 단계는 건너뛰세요.

```sh
git clone https://github.com/ohamin26/workrelay.git
cd workrelay
```

저장소 최상위 폴더에서 패키지를 만들고, 출력된 파일 경로와 `git rev-parse HEAD`의 결과를 함께 기록하세요.

```sh
npm ci --ignore-scripts &&
npm run build &&
WORKRELAY_BUILD_DIR=$(mktemp -d) &&
npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR" &&
WORKRELAY_VERSION=$(node -p "require('./packages/workrelay/package.json').version") &&
WORKRELAY_TARBALL="$WORKRELAY_BUILD_DIR/workrelay-$WORKRELAY_VERSION.tgz" &&
printf '%s\n' "$WORKRELAY_TARBALL"
```

기존 스킬은 [백업한 뒤 교체](#이전-npm-설치본-업그레이드)하세요. 처음 설치한다면 같은 터미널에서 다음 명령을 실행하세요.

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

## 로컬 패키지 테스트

빌드한 뒤 저장소 최상위 폴더에서 실행하세요. 임시 홈 폴더에서 Codex와 Claude Code에 따로 설치하고 함께 설치한 뒤, 중단한 작업이 복구되는지 확인합니다.

```sh
npm run test:workrelay-package
node --test tests/qualification/install.test.cjs
```

[배포 전 확인할 사항](../self-hosting/rollout.ko.md)

<a id="자동화의-직접-호출-명령-변경"></a>
<a id="자동화-스크립트에서-ruby-명령을-nodejs-명령으로-바꾸기"></a>

<details>
<summary>기존 자동화에서 Ruby 스크립트를 직접 호출한다면</summary>

`SKILL_DIR`은 설치한 스킬 폴더입니다. `manage.rb`, `supervise.rb`, `finish.rb`는 npm 1.2.0 이후 소스에서만 제공했습니다. 각 명령의 `--help`로 경로, ID, 승인 옵션을 확인하세요.

| 기존 Ruby 명령 | 2.0.0에서 쓸 Node.js 명령 |
|---|---|
| `ruby "$SKILL_DIR/scripts/intake.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" intake` |
| `ruby "$SKILL_DIR/scripts/request.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" request` |
| `ruby "$SKILL_DIR/scripts/destination.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" destination` |
| `ruby "$SKILL_DIR/scripts/route.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" route` |
| `ruby "$SKILL_DIR/scripts/verify.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" verify` |
| `ruby "$SKILL_DIR/scripts/feedback.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" feedback` |
| `ruby "$SKILL_DIR/scripts/status.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" status` |
| `ruby "$SKILL_DIR/scripts/checkpoint.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" checkpoint` |
| `ruby "$SKILL_DIR/scripts/manage.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" manage` |
| `ruby "$SKILL_DIR/scripts/supervise.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" supervise` |
| `ruby "$SKILL_DIR/scripts/handoff.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" handoff` |
| `ruby "$SKILL_DIR/scripts/finish.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" finish` |
| `ruby "$SKILL_DIR/scripts/merge.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" merge` |

새 명령은 별도 환경에서 먼저 테스트하세요. 기존에 승인한 검증 명령을 그대로 쓰고, 검증 스크립트에 Ruby가 필요하다면 유지하세요. [작업 중 검증](../../skills/workrelay/references/supervision.ko.md)은 macOS에서 검증 프로그램을 격리할 수 있을 때만 가능합니다. Linux에서는 작업을 마친 뒤 전체 항목을 독립적으로 검증합니다.

</details>
