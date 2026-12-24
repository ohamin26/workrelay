# npm 설치기: 하나의 스킬, 세 가지 설치 선택

[English](npm.md) | [한국어](npm.ko.md)

npm에 게시된 WorkRelay `1.2.0`은 npm이 포함된 Node.js 22 이상과 Ruby가 필요합니다. 현재 저장소의 Node 실행기를 사용하려면 설치 환경에 맞는 로컬 패키지를 빌드하세요. 두 설치기 모두 선택한 호스트에 같은 스킬을 설치합니다. 호스트 앱 설치와 로그인은 별도로 진행하세요. [소스에서 빌드하고 설치](#소스에서-빌드하고-설치) · [WorkRelay 1.2.0 문서](https://github.com/ohamin26/workrelay/tree/v1.2.0)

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

## 소스에서 빌드하고 설치

설치 환경과 CPU 아키텍처가 같은 macOS 또는 Linux에서 빌드하세요. 빌드에는 npm이 포함된 Node.js 22 이상과 잠금 모듈을 컴파일할 Node 헤더 및 C 컴파일러가 필요합니다. macOS에 컴파일러가 없다면 Command Line Tools를 설치하세요. 설치 후 WorkRelay 실행기는 Node를 사용합니다. 별도 검증기에 필요한 인터프리터와 도구는 해당 검증기 요구사항에 맞춰 준비하세요.

저장소 루트에서 실행하세요. 설치 중 호스트 선택 메뉴가 표시됩니다. 메뉴를 건너뛰려면 마지막 명령에 `--agent codex`, `--agent claude-code`, `--agent both` 중 하나를 추가하세요.

```sh
npm ci --ignore-scripts &&
npm run build &&
WORKRELAY_BUILD_DIR=$(mktemp -d) &&
npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR" &&
WORKRELAY_VERSION=$(node -p "require('./packages/workrelay/package.json').version") &&
WORKRELAY_TARBALL="$WORKRELAY_BUILD_DIR/workrelay-$WORKRELAY_VERSION.tgz" &&
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

업그레이드와 복귀에 쓸 수 있도록 tarball 절대 경로와 빌드한 소스 커밋을 보관하세요. 패키지의 스킬 폴더에는 `runtime/workrelay.cjs`, `runtime/flock.node`, `runtime/NOTICE.txt`가 들어 있습니다. 로컬 패키지와 Ruby 기반 npm 배포본의 버전 번호가 같을 수 있습니다. 설치할 tarball 경로나 릴리스가 맞는지 확인하세요.

## 재설치하거나 GitHub 베타 교체

같은 버전의 동일 파일은 변경하지 않습니다. 사용자 수정·추가 파일·다른 내용·불완전한 설치가 있으면 덮어쓰지 않고 멈춥니다. GitHub CLI 베타에는 출처 메타데이터가 있어 달라질 수 있습니다. 작동하는 베타를 강제로 교체하지 마세요. 교체하려면 진행 중인 작업을 멈추고 스킬 폴더를 검색 경로 밖에 백업한 뒤 설치하세요. 프로필·작업 기록·worktree·로그는 그대로 둡니다.

## 이전 npm 설치본 업그레이드

더 새 패키지를 설치해도 내용이 다른 기존 스킬은 **덮어쓰지 않습니다**. 예를 들어, 실행 명령에 버전을 명시해도 설치 폴더에 1.0.2가 있으면 초기화 도구가 안전하게 중단합니다. 해당 폴더를 지우거나 강제 옵션을 사용하지 마세요.

호스트별로 스킬 검색 경로 밖에 비공개 백업을 보관하세요. 두 호스트나 공용 자동화의 버전을 바꾸기 전에 WorkRelay 작업을 멈추고 실행 중인 자식 프로세스의 종료를 확인하세요. 프로필·체크아웃·작업 기록은 그대로 두세요. 공유 작업 재개 전에 예약 작업과 자동화의 실행 경로를 확인하세요.

아래 Bash 예시는 지정된 Codex 경로에 로컬 Node 패키지를 설치합니다. `WORKRELAY_TARBALL`에 tarball의 절대 경로를 지정하세요. Claude Code에서는 `CLAUDE_CONFIG_DIR` 또는 기본 경로인 `~/.claude`를 사용하고 `--agent claude-code`를 선택하세요.

```bash
set -eu
TARGET="${CODEX_HOME:-$HOME/.codex}/skills/workrelay"
BACKUP_ROOT="$HOME/.workrelay-backups"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$BACKUP_ROOT/workrelay-$STAMP"

# 링크, 설치본 누락, 이미 사용 중인 백업 위치라면 중단합니다.
case "${WORKRELAY_TARBALL:-}" in
  /*) test -f "$WORKRELAY_TARBALL" ;;
  *) echo 'WORKRELAY_TARBALL에 로컬 tarball의 절대 경로를 지정하세요.' >&2; exit 1 ;;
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
if ! npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent codex; then
  restore_previous || echo "기존 설치본이 보존된 $BACKUP 경로를 확인하세요." >&2
  exit 1
fi
if ! test -d "$TARGET" || test -L "$TARGET" || ! test -f "$TARGET/SKILL.md" || test -L "$TARGET/SKILL.md"; then
  restore_previous || echo "기존 설치본이 보존된 $BACKUP 경로를 확인하세요." >&2
  exit 1
fi
printf '새 스킬: %s\n백업: %s\n' "$TARGET" "$BACKUP"
```

npm에 게시된 1.2.0 설치본을 업그레이드하려면 해당 버전의 안내를 따르세요. [릴리스 설치 안내](https://github.com/ohamin26/workrelay/blob/v1.2.0/docs/installation/npm.ko.md)

### 이전 설치본으로 복귀하거나 작업 재개

새 대화에서 설치를 확인하고 이전 버전이 필요한 작업이 남아 있는 동안에는 기존 스킬 백업을 보관하세요. 설치를 되돌리려면 진행 중인 WorkRelay 작업을 멈추고, 새 스킬 폴더를 호스트 검색 경로 밖으로 옮긴 뒤 백업 폴더를 복원하세요. 수정한 자동화 명령 경로도 복원하고 기존 작업 기록을 보존하세요.

| 작업 상태 | 재개 방법 |
|---|---|
| 공용 접수·계획 기록이 있고 감독이나 원격 요청이 대기 중이지 않음 | 호환되는 실행기로 원문, 작업 ID, 접수와 계획을 보존하세요. 기록에 연결된 실행 경로를 확인하고 경로를 새로 고정해야 했다면 새 실행 ID로 전체 검증을 기록하세요. |
| 감독 실행 중 또는 결정 대기 | 같은 형식을 지원하는 감독기와 기존 제공자·기록에 맞는 옵션으로 재개하세요. 결정 대기 중이라면 해당 대기 ID와 승인 참조를 지정하세요. 남은 수정 횟수를 보존하세요. |
| PR 생성 또는 머지를 전송했으나 결과가 미확인 | 호환 실행기의 `handoff`, `finish`, `merge` 중 해당 명령을 게시·머지 승인 옵션 없이 실행해 기존 시도를 조회하세요. 작업·실행·목적지 연결을 보존하세요. |
| 실행기가 기록 형식을 거부하거나 원격 이력을 확인할 수 없음 | 기록 쓰기를 멈추세요. 원본 기록을 보존하고 호환 실행기를 준비한 뒤 재개하세요. |

스킬 폴더를 복원해도 작업 기록은 되돌아가지 않습니다. 이전 Ruby 설치본은 Node 감독기가 소유한 작업을 거부할 수 있습니다. 두 설치본을 모두 호스트의 검색 경로 밖에 백업하고, 같은 작업을 공유하는 호스트와 자동화가 호환되는 실행기를 쓰는지 확인한 뒤 기록을 쓰세요. [실행 경로와 체크포인트](../../skills/workrelay/references/execution.ko.md)

## 자동화의 직접 호출 명령 변경

`SKILL_DIR`은 설치한 Node 스킬의 최상위 폴더로 지정하세요. 아래와 같이 Ruby 호출을 바꾸고 경로·ID·별도 승인 옵션을 포함한 기존 인자를 전달하세요.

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

실제 작업에 적용하기 전에 격리된 설치본에서 바꾼 명령을 확인하세요. 승인된 별도 검증기와 고정된 실행기 명령은 보존하세요. Ruby 검증기를 사용한다면 해당 인터프리터를 준비하세요. 실행 중 검증에는 macOS 격리 환경이 필요합니다. Linux에서는 실행 중 검증을 자동으로 선택하도록 설정해도 작업자 종료 후 전체 독립 검증을 실행합니다. [감독과 검증기 규약](../../skills/workrelay/references/supervision.ko.md)

## 유지보수자: 로컬 패키지 시험

개발 의존성을 설치하고 빌드한 뒤 저장소 루트에서 실행하세요. 임시 홈에서 Codex, Claude Code, 두 호스트 동시 설치를 시험하고 설치된 실행기로 작업 복구를 확인합니다.

```sh
npm run test:workrelay-package
node --test tests/qualification/install.test.cjs
```

시험용 홈과 기록은 실제 사용 중인 설치본과 분리하세요. 로컬 빌드는 tarball을 만들며 게시에는 별도 절차가 필요합니다. [릴리스 안내](../self-hosting/rollout.ko.md)

## 호환성

macOS와 Linux의 설치·회귀 검사를 CI에서 실행합니다. Node 패키지에는 네이티브 모듈이 포함되므로 설치할 운영체제와 CPU 아키텍처에 맞춰 빌드한 tarball을 사용하세요.
