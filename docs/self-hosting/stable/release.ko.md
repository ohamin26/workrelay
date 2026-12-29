# WorkRelay v1.0.0 설치·업그레이드·복귀

[English](release.md) | [한국어](release.ko.md)

> 이 문서는 `v1.0.0` 당시 사용한 명령과 버전, SHA, 검증 결과를 담고 있습니다. 이후 버전을 배포할 때는 해당 버전의 지침에 따라 별도로 승인받으세요.

현재 스킬을 설치하려면 [npm 설치 안내](../../installation/npm.ko.md)를 따르세요. 이 문서에 나오는 `orchestrator`는 이후 별도 도구로 분리됐습니다. 기존 설치와의 호환 범위는 [보관 안내](../../standalone-runner/archive.ko.md)에 정리했습니다.

[GitHub v1.0.0](https://github.com/ohamin26/workrelay/releases/tag/v1.0.0)과 [npm workrelay@1.0.0](https://www.npmjs.com/package/workrelay/v/1.0.0)이 정식 배포됐다. 두 배포물의 커밋·무결성 및 설치 검증은 [이슈 #11](https://github.com/ohamin26/workrelay/issues/11)에서 확인한다.

일반 사용자는 [Codex·Claude Code 빠른 시작](../../../README.ko.md#1-내-환경에-설치)을 사용한다. 아래의 수동 설치 예제는 **Codex 기본 경로를 대상으로 한 릴리스 검증**이며 두 호스트의 일반 설치 명령이 아니다.

## 무엇이 달라지는가

베타에서 쓰던 `orchestrator`와 스킬의 동작, 기록 형식은 유지했다. 공통 스킬에 MIT 라이선스 전문을 넣고 [npm 설치 명령](https://github.com/ohamin26/workrelay/blob/40b445941f90ad739e74f0dd006126e9b4b5c0e1/docs/installation/npm.md)을 추가했다. GitHub에서는 `v1.0.0`, npm에서는 `workrelay@1.0.0`으로 배포했다. 스킬 내부 버전(`0.5.0`)과 `orchestrator` 패키지 버전은 따로 관리한다. 어떤 버전을 설치했는지 확인할 때는 스킬의 `VERSION` 외에 배포 버전도 확인한다. 알파(`0.3.0`)에서 업데이트하면 구현 담당자를 연결하고 승인된 조건에서 머지할 수 있다.

| 확인한 과정 | 확인 결과와 범위 |
|---|---|
| 비어 있는 스킬 디렉터리 → 후보 | 태그에서 스킬만 설치했다. 파일로 받은 요청과 계획, 담당자를 기록하고 검증을 `interrupted`로 남겼다. 새 프로세스가 기존 요청 기록과 계획으로 이어서 실행해 `completed`를 기록했다. 담당자 재조회 전후 기존 기록의 파일 목록·내용이 같았다. |
| 알파 → 베타 → 후보 | 알파가 만든 요청·계획으로 베타에서 검증을 마쳤다. 베타에서 중단한 별도 작업은 후보에서 같은 담당자로 재개됐다. 원래 요청과 프로필, 기존 기록은 바이트 단위로 일치했다. |
| 후보 → 보관한 베타 → 보관한 알파 | 각 설치본의 파일 내용과 실행 권한을 원래 버전과 대조했다. 복원한 베타는 베타 작업을, 복원한 알파는 **알파에서 시작한 작업**을 기존 계획으로 검증했다. 알파가 베타 이후에 만든 모든 기록·기능을 이해한다는 뜻은 아니다. |
| 서로 다른 두 외부 프로필 | [문서 검토](https://github.com/ohamin26/workrelay/issues/9#issuecomment-7297413108)는 Git 저장소가 아닌 폴더에서 시작해 원본을 유지한 채 보고서 PR을 열었다. [개발 작업](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587)은 기존 worktree, 프롬프트, 로그와 pstack을 유지해 기능 PR을 열었다. 둘 다 같은 공개 베타를 수정 없이 사용했다. |

검증 환경은 macOS, Ruby 4.0.5, Node 22, Git 2.55다. 시스템 도구는 함께 사용했고 사용자 홈, 스킬 폴더, 작업 기록은 따로 뒀다. 운영체제를 새로 설치하거나 에이전트 화면이 스킬을 자동으로 찾는지는 검증 범위에 포함하지 않았다. 요청을 받고 계획과 결과를 저장하는 데는 Ruby 표준 라이브러리를 사용했다. GitHub PR을 열려면 Git과 로그인한 `gh`가 필요했다. 일반 작업은 OMX 없이 진행할 수 있었고, pstack과 기존 tmux 관리 도구는 선택 사항이었다. 자동 배포와 범용 자동 머지, 다른 운영체제 및 버전 조합은 검증 범위 밖이다.

## 깨끗한 설치

아래 명령은 **Bash에서** 실행한다. 먼저 이번에 설치할 정확한 태그와 신뢰하는 릴리스의 커밋을 고른다. 아래 값은 게시된 안정판의 태그와 커밋이다. 다른 버전을 검증할 때는 두 값을 **함께** 바꾼다.

```bash
set -eu
umask 077
TAG=v1.0.0
EXPECTED=40b445941f90ad739e74f0dd006126e9b4b5c0e1
SOURCE_URL=https://github.com/ohamin26/workrelay.git
SOURCE=$(mktemp -d)
git clone --quiet --branch "$TAG" --depth 1 "$SOURCE_URL" "$SOURCE"
test "$(git -C "$SOURCE" rev-parse HEAD)" = "$EXPECTED"
test "$(git -C "$SOURCE" rev-parse "refs/tags/$TAG^{commit}")" = "$EXPECTED"
ROOT=${CODEX_HOME:-"$HOME/.codex"}
DEST="$ROOT/skills/workrelay"
mkdir -p "$ROOT/skills"
STAGE=$(mktemp -d "$ROOT/workrelay-stage.XXXXXXXX")
cp -R "$SOURCE/skills/workrelay" "$STAGE/new"
diff -qr "$SOURCE/skills/workrelay" "$STAGE/new"
# 이미 설치했다면 여기서 중단하고 아래 업그레이드 절차를 사용한다.
test ! -e "$DEST" && test ! -L "$DEST" || exit 1
mv "$STAGE/new" "$DEST"
ruby "$DEST/scripts/intake.rb" --help
```

실제 첫 작업은 [프로필·접수 예제](https://github.com/ohamin26/workrelay/blob/40b445941f90ad739e74f0dd006126e9b4b5c0e1/docs/portable-intake/usage.md)를 따른다. 프로필·입력·`records/`는 스킬 설치 경로 밖에 둔다. 접수 → 검증 계획 → 담당자 조회 순으로 실행한다. **재개할 때는 다시 접수하거나 계획을 생성하지 않는다.** 원래 접수 파일로 `route.rb --intake "$INTAKE"`를 다시 실행하고, 고정한 계획에 새 실행 ID로 [검증 결과](https://github.com/ohamin26/workrelay/blob/40b445941f90ad739e74f0dd006126e9b4b5c0e1/docs/verification-evidence/usage.md)를 기록한다. 이미 PR을 열었다면 [같은 PR 조회](https://github.com/ohamin26/workrelay/blob/40b445941f90ad739e74f0dd006126e9b4b5c0e1/docs/pr-handoff/usage.md)로 URL·대상·검증 SHA를 다시 대조한다.

## 이미 설치한 경우: 교체와 복귀

1. 진행 중인 검증과 PR 제출, 머지를 끝내거나 중단한다. 버전 간 도우미를 동시에 실행하지 않는다. 기존 태그와 SHA, 비공개 프로필과 입력 파일, 기록 위치를 확인하고 백업한다. 기존 `orchestrator` 설정, worktree, 프롬프트, 로그는 원래 위치에 둔다.
2. 설치 예제에서 **`diff -qr`까지만** 실행해 새 버전을 준비한다. 설치 대상이 심볼릭 링크이거나 개인 수정·기록이 섞여 있으면 자동 교체하지 않는다. 동일 파일시스템에서, 한 명의 운영자만 아래 두 이동을 수행한다. 두 번째 이동 전 중단되면 기존 설치는 `$STAGE/previous`에 있다.

   ```bash
   set -eu
   test -d "$DEST" && test ! -L "$DEST" || exit 1
   test ! -e "$STAGE/previous" && test ! -L "$STAGE/previous" || exit 1
   mv "$DEST" "$STAGE/previous"
   mv "$STAGE/new" "$DEST" || { mv "$STAGE/previous" "$DEST"; exit 1; }
   ```

3. 기존 작업 하나를 원래 접수·계획으로 재개한다. 동작과 변경 금지 범위가 일치하는지 확인하고, 필요하면 기존 PR을 **조회만** 한다. 새 실행 ID 외에 이전 기록이 바뀌거나 필수 기능이 없으면 멈춘다. `$STAGE` 위치와 이전 버전의 SHA를 비공개로 보관한다.
4. **복귀:** 도우미가 멈췄는지 확인하고 아래처럼 원래 디렉터리를 되돌린다. 스킬 코드만 교체한다. 기록·원격 PR·머지는 되돌리지 않으며, 새 기록을 과거 백업으로 덮어쓰지 않는다. 이전에 동작하던 작업을 원래 버전으로 확인한다. 새 형식이 필요한 작업은 그 형식을 지원하는 검증본으로 재개한다. 새 셸이라면 `DEST`와 `STAGE`를 교체 당시 기록한 **절대 경로**로 다시 설정한다.

   ```bash
   set -eu
   test -d "$STAGE/previous" && test ! -L "$STAGE/previous" || exit 1
   test -d "$DEST" && test ! -L "$DEST" || exit 1
   test ! -e "$STAGE/withdrawn" && test ! -L "$STAGE/withdrawn" || exit 1
   mv "$DEST" "$STAGE/withdrawn"
   mv "$STAGE/previous" "$DEST" || { mv "$STAGE/withdrawn" "$DEST"; exit 1; }
   ```

## 릴리스 담당자 확인

1. 변경 사항이 없는 최종 병합 커밋에서 기존 두 npm 테스트 묶음과 `npm run test:workrelay-package`를 실행한다. 로컬 전용 후보 태그에서 위 설치·재개·교체·복귀도 확인한다. 이 태그는 푸시하지 않는다.
2. 같은 SHA에서 [로컬 패키지](https://github.com/ohamin26/workrelay/blob/40b445941f90ad739e74f0dd006126e9b4b5c0e1/docs/installation/npm.md)를 만든다. 압축 파일의 목록, 매니페스트에 적힌 버전, SHA-512(SRI)를 확인한다. 전체 커밋 SHA와 함께 #11에 남긴다. npm 게시 대상은 **검증한 .tgz 자체**다. 루트의 기존 `worktree-orchestrator`나 소스 하위 디렉터리를 직접 게시하지 않는다.
3. **별도 게시 승인 전에는 npm 게시, 원격 태그, GitHub Release(초안 포함)를 만들지 않는다.** 승인 대상은 GitHub 저장소·태그·전체 SHA와 공식 npm 레지스트리의 패키지명·버전·tarball SRI다. npm 게시 계정의 이름과 권한을 확인하고, 같은 태그나 버전이 이미 있는지 확인한다. 저장소 루트, 압축 파일, 설치된 스킬의 MIT 라이선스 전문도 대조한다. 기존 베타 태그는 변경하지 않는다. 이름·내용·SHA가 달라지면 중단하고 재승인받는다.
4. 승인 후 같은 배포 단위로 게시한다. GitHub에서 저장소를 새로 복제해 태그가 승인받은 커밋을 가리키는지 확인한다. 정식 Release가 같은 태그를 쓰는지도 확인한다. npm에서는 `npm view workrelay@1.0.0 version dist.integrity --registry=https://registry.npmjs.org`를 대조한다. 한쪽만 성공하면 완료로 보지 않으며 기존 버전·태그를 삭제하거나 덮지 말고 원격 상태부터 확인한다.
5. 양쪽이 확인된 뒤에만 README의 기본 설치 안내를 검증한 npm 버전으로 바꾸고 빈 홈에서 새로 시험한다. #11에 두 배포 링크, 원격 SHA와 무결성 값을 남긴 뒤 종료한다.
