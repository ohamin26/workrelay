# WorkRelay 설치와 업데이트

[English](npm.md) | [한국어](npm.ko.md)

<a id="npm-설치기-하나의-스킬-세-가지-설치-선택"></a>

Codex나 Claude Code를 먼저 설치하고 로그인하세요. WorkRelay는 선택한 도구에 스킬을 추가합니다. 두 도구에 모두 설치해도 요청을 보낸 쪽에서만 작업합니다.

WorkRelay 2.0.0은 Node.js 22 이상과 npm이 필요합니다. macOS와 Linux에서 arm64와 x64를 지원합니다. Linux에서는 glibc가 필요합니다. 설치기는 패키지에 들어 있는 잠금 모듈 중 운영체제와 CPU에 맞는 것을 선택합니다.

2.0.0부터는 Node.js 실행기가 Ruby 스크립트를 대신합니다. `supervise`로 자동 복구와 독립 검증을 실행할 수 있습니다. 별도 검증기가 Ruby로 작성됐다면 Ruby도 설치하세요. [1.2.0 사용법](https://github.com/ohamin26/workrelay/tree/v1.2.0)

## 터미널에서 설치

아래 명령으로 npm에서 설치하세요. 기존 설치를 교체하려면 먼저 [업데이트 절차](#이전-npm-설치본-업그레이드)를 따르세요.

```sh
npx workrelay@2.0.0 init
```

메뉴에서 **1. Codex / 2. Claude Code / 3. 둘 다**를 선택하세요. 메뉴를 건너뛸 때는 `--agent codex`, `--agent claude-code`, `--agent both` 중 하나를 사용합니다.

| 선택 | 기본 스킬 폴더 | 새 대화에서 호출 |
|---|---|---|
| Codex | `~/.codex/skills/workrelay` | `$workrelay …` |
| Claude Code | `~/.claude/skills/workrelay` | `/workrelay …` |
| 둘 다 | 위 두 폴더 | 요청을 보낸 도구에서 실행 |

설치 경로를 따로 설정했다면 `CODEX_HOME`과 `CLAUDE_CONFIG_DIR`을 사용합니다. 스킬은 패키지에 들어 있어 GitHub에서 다시 받지 않습니다. 설치에는 npm 로그인이나 GitHub CLI가 필요 없습니다. PR을 열 때는 Git과 로그인한 GitHub CLI(`gh`), 저장소 접근 권한이 필요합니다.

## 소스에서 빌드하고 설치

가능하면 설치할 컴퓨터에서 직접 빌드하세요. 다른 컴퓨터를 쓴다면 운영체제와 CPU 아키텍처가 같아야 합니다. macOS와 Linux를 지원합니다. Node.js 22 이상과 npm, Node 헤더, C 컴파일러가 필요합니다. macOS에서 컴파일러가 없다면 Command Line Tools를 설치하세요. `node_api.h`를 찾지 못한다면 해당 파일이 들어 있는 폴더를 `WORKRELAY_NODE_INCLUDE`로 지정하세요. WorkRelay 자체는 Node로 실행합니다. 검증기가 Ruby 같은 다른 도구를 쓴다면 따로 설치하세요.

아직 저장소를 내려받지 않았다면 다음 명령을 실행하세요. 이미 있다면 저장소 최상위 폴더에서 빌드 단계로 넘어가세요.

```sh
git clone https://github.com/ohamin26/workrelay.git
cd workrelay
```

저장소 최상위 폴더에서 패키지를 만드세요.

```sh
npm ci --ignore-scripts &&
npm run build &&
WORKRELAY_BUILD_DIR=$(mktemp -d) &&
npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR" &&
WORKRELAY_VERSION=$(node -p "require('./packages/workrelay/package.json').version") &&
WORKRELAY_TARBALL="$WORKRELAY_BUILD_DIR/workrelay-$WORKRELAY_VERSION.tgz" &&
printf '%s\n' "$WORKRELAY_TARBALL"
```

빌드한 파일의 경로와 `git rev-parse HEAD`로 확인한 커밋을 같이 보관하세요. 이 파일은 빌드한 운영체제와 CPU에 맞춰 만들어집니다. 설치된 스킬에는 `runtime/workrelay.cjs`, `runtime/flock.node`, `runtime/NOTICE.txt`가 들어 있습니다.

이미 설치한 버전을 바꾸려면 여기서 [백업과 교체](#이전-npm-설치본-업그레이드)로 넘어가세요. 처음 설치한다면 같은 터미널에서 아래 명령을 실행하고 도구를 선택하세요. 메뉴를 건너뛰려면 `init` 뒤에 `--agent codex`, `--agent claude-code`, `--agent both` 중 하나를 붙이세요.

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

[설치 확인과 첫 실행](quickstart.ko.md) · [자동 복구와 독립 검증 설정](../../skills/workrelay/references/supervision.ko.md)

## 재설치하거나 GitHub 베타 교체

이미 설치된 파일이 모두 같으면 그대로 둡니다. 수정하거나 추가한 파일이 있거나 일부 파일이 빠져 있으면 설치를 멈춥니다. GitHub CLI로 설치한 베타 버전은 `SKILL.md`에 출처 정보가 있어 내용이 다를 수 있습니다. 계속 잘 쓰고 있다면 그대로 두세요. 교체할 때는 아래 절차를 따르세요.

## 이전 npm 설치본 업그레이드

기존 스킬과 내용이 다르면 설치가 중단됩니다. 파일을 지우거나 강제로 덮어쓰지 마세요. 먼저 진행 중인 WorkRelay 작업을 멈추고 Codex나 Claude Code가 해당 작업을 끝냈는지 확인하세요. 프로필, 저장소, 작업 기록, 로그는 그대로 둡니다.

npm의 2.0.0 패키지로 업데이트하려면 먼저 패키지를 임시 폴더에 받으세요. 소스에서 빌드한 파일을 쓰려면 `WORKRELAY_TARBALL`에 그 파일의 절대 경로를 지정하고 다음 단계로 넘어가세요.

```sh
WORKRELAY_BUILD_DIR=$(mktemp -d) &&
npm pack --ignore-scripts --pack-destination "$WORKRELAY_BUILD_DIR" workrelay@2.0.0 &&
WORKRELAY_TARBALL="$WORKRELAY_BUILD_DIR/workrelay-2.0.0.tgz"
```

아래 Bash 예시는 기존 스킬을 검색 경로 밖에 백업한 뒤 준비한 패키지를 설치합니다. **첫 줄의 `AGENT`를 Codex는 `codex`, Claude Code는 `claude-code`로 지정하세요.** 두 도구를 모두 업데이트하려면 하나씩 실행하고 각각 설치를 확인하세요.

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

Ruby 버전을 다시 설치하려면 [1.2.0 설치 안내](https://github.com/ohamin26/workrelay/blob/v1.2.0/docs/installation/npm.ko.md)를 따르세요.

### 이전 설치본으로 복귀하거나 작업 재개

새 대화에서 스킬이 보이는지 확인하세요. 예전 버전으로 진행 중인 작업이 있다면 끝날 때까지 백업을 남겨 두세요.

이전 버전으로 돌아가려면 WorkRelay 작업을 멈추고, 새 스킬 폴더를 `skills` 밖으로 옮긴 뒤 백업한 폴더를 원래 위치에 돌려놓으세요. 자동화에서 실행 경로를 바꿨다면 그것도 되돌리세요.

**스킬을 복원해도 작업 기록은 그대로 남습니다.** 이전 Ruby 버전에서 Node로 시작한 작업을 읽지 못할 수 있습니다. 여러 도구나 예약 작업이 같은 기록을 사용한다면 모두 해당 기록을 읽을 수 있는지 먼저 확인하세요.

| 작업 상태 | 이어가는 방법 |
|---|---|
| 요청과 계획만 저장한 상태 | 원문, 작업 ID, 접수 기록과 계획을 유지하세요. [작업 방식](../../skills/workrelay/references/execution.ko.md)을 다시 지정했다면 새 실행 ID로 전체 검증 결과를 남기세요. |
| `supervise`로 진행하던 작업 | [마지막 상태부터 확인](../task-resume/usage.ko.md#status)하세요. WorkRelay가 종료됐다면 처음과 같은 도구와 검증기로 `supervise resume`을 실행하세요. 재시작과 자동 수정 횟수는 그대로 유지됩니다. |
| PR 생성이나 머지를 요청했지만 응답을 받지 못한 경우 | 처음 쓴 명령(`handoff`, `finish`, `merge`)에서 게시나 머지 승인 옵션을 빼고 결과를 조회하세요. 작업 ID와 검증 ID, 저장소와 브랜치는 바꾸지 마세요. |
| 기록을 읽지 못하거나 GitHub에서 결과를 확인할 수 없는 경우 | 기록을 고치지 말고 해당 작업을 진행했던 버전과 실행 환경부터 확인하세요. |

## 자동화의 직접 호출 명령 변경

`SKILL_DIR`은 설치한 스킬 폴더입니다. 기존 자동화에서 Ruby 스크립트를 직접 호출했다면 아래 표를 보고 명령을 바꾸세요. `manage.rb`, `supervise.rb`, `finish.rb`는 npm 1.2.0 이후에 소스에서만 제공했던 스크립트입니다. 각 명령의 `--help`에서 경로와 ID, 승인 옵션을 확인하세요.

| 기존 호출 | 설치한 Node 명령 |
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

진행 중인 작업에 적용하기 전에 별도 환경에서 새 명령을 확인하세요. 기존에 승인한 검증기와 검사 명령은 그대로 사용하세요. Ruby로 작성한 검증기에는 여전히 Ruby가 필요합니다. 실행 중 검증은 macOS에서 격리가 가능할 때만 쓸 수 있습니다. Linux에서는 기본 설정으로 모델 종료 후 전체 항목을 독립적으로 검증합니다. [자동 복구와 독립 검증 설정](../../skills/workrelay/references/supervision.ko.md)

## 로컬 패키지 테스트

개발 의존성을 설치하고 빌드한 뒤 저장소 최상위 폴더에서 실행하세요. 임시 홈 폴더에서 Codex 단독 설치, Claude Code 단독 설치, 두 도구 동시 설치를 테스트하고 각 설치본에서 중단된 작업을 이어갈 수 있는지 확인합니다.

```sh
npm run test:workrelay-package
node --test tests/qualification/install.test.cjs
```

테스트용 파일은 평소 사용하는 설정이나 작업 기록과 분리하세요. 로컬에서 패키지를 만들어도 npm에는 게시되지 않습니다. [릴리스 안내](../self-hosting/rollout.ko.md)

## 호환성

npm 패키지 하나로 macOS arm64·x64와 glibc Linux arm64·x64에 설치할 수 있습니다. 소스에서 직접 빌드한 `.tgz`는 같은 운영체제와 CPU에서 사용하세요.
