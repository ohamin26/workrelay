# 보관된 독립 실행기: 사용 및 업그레이드

[English](archive.md) | [한국어](archive.ko.md)

이 문서는 선택형 외부 worktree/tmux 실행기의 호환성 안내이지 WorkRelay의 필수 구성요소 안내가 아닙니다. 기본 WorkRelay 접수·검증 기록·PR 인계에는 tmux, OMX 또는 레거시 세션 관리자가 필요하지 않습니다. 독립 실행기는 [`standalone-runner-v0.1.0`](https://github.com/ohamin26/workrelay/tree/standalone-runner-v0.1.0), 커밋 [`9e6631f`](https://github.com/ohamin26/workrelay/commit/9e6631f90e9f2d15bdaf795be2c0362c1798d733)에서 분리됐습니다. 이 태그는 과거 호환성 자료이며 현재 WorkRelay 릴리스가 아닙니다.

## 기존 실행기 사용

프로젝트에 이미 구성된 실행기가 있다면 해당 설치본과 원래 등록된 linked worktree를 계속 사용하세요. WorkRelay 업그레이드 과정에서 새 세션을 만들거나 실행기 설정·worktree·프롬프트·로그를 옮기지 마세요. 보관된 CLI 진입점은 `bin/orchestrator`, 구성된 검증 스크립트는 `orchestration/validate-session.sh`입니다.

WorkRelay는 기존 등록 세션에 선택적으로 연결할 수 있습니다. 실행기 근거를 남기려면 계획을 만들기 전에 검증 기준에 구성 명령을 고정하고, 해당 작업에 바인딩된 깨끗한 linked worktree에서 실행해야 합니다. 명령 형식은 다음과 같습니다.

```sh
RUNNER="/absolute/path/to/the/archived-checkout/bin/orchestrator"
export ORCHESTRATION_CONFIG="/absolute/path/to/your/existing/orchestration.config.yml"
"$RUNNER" validate-session \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criterion unit-tests --evidence-run "validation-1" \
  "$REPO_ID" "$TASK"
```

예시 기준 ID와 실행 ID는 계획에 고정된 기준 ID 및 새 고유 실행 ID로 바꾸세요. `REPO_ID`와 `TASK`는 등록된 세션의 동일한 구성 저장소·작업을 가리켜야 합니다. 고정된 구성과 다른 명령으로 바꾸지 마세요. 드라이런, 변경/dirty worktree, 구성되지 않은 명령은 실행기 근거로 인정되지 않습니다. 생성된 receipt와 출력은 비공개로 보관하세요. 결과 형식과 검증 한계는 [검증 근거 안내](../verification-evidence/usage.ko.md)를 참고하세요.

등록 세션 호환성은 기존에 구성한 linked worktree와 연결된 프롬프트·로그를 유지합니다. 실행기가 WorkRelay의 접수나 PR 목적지를 결정하거나, 이동·정리·커밋·푸시·머지를 허가하는 것은 아닙니다. 실행기를 사용할 수 없으면 원래 프로젝트/운영자의 복구 절차를 따르세요. 새 세션을 만들어 상태를 재구성하지 마세요.

기존 세션을 처음 연결할 때는 `node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"`에 원래 등록 파일을 전달하세요. 연결한 뒤 위 검증을 실행합니다.

선택형 호환성 시험은 임시 worktree·설정·로그를 사용합니다. WorkRelay 저장소 루트에서 `npm ci --ignore-scripts`, `npm run build`, `npm run test:runner-compat -- "$RUNNER"`를 차례로 실행하세요. 이 시험에는 Ruby가 필요하며 [고정된 호환성 커밋](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3)을 로컬 Git에서 참조할 수 있어야 합니다.

## 기존 도우미의 안전한 업그레이드·중단

npm WorkRelay 패키지와 실행기는 별도 제품입니다. 배포된 `workrelay@1.1.0`에는 스킬 `0.6.0`이 포함되어 있으며, 스킬 내부 `skills/workrelay/VERSION`은 npm 버전과 별개입니다. 이번에 제거한 것은 저장소 기본 브랜치의 독립 실행기 CLI입니다. npm 패키지에는 1.0.3 때도, 1.1.0에서도 이 CLI를 포함하지 않습니다. 실행기 사용자는 기존 실행기 체크아웃/설정을 스킬 설치와 분리해 유지하세요.

보관된 실행기는 최초 계획만 읽으므로 [개정된 기준](../verification-evidence/usage.ko.md)을 증명할 수 없습니다. 개정한 작업의 제출에 구버전 도우미를 사용하지 마세요.

기존 도우미를 교체하거나 중단하기 전에 실행 중 명령을 멈추고 설정 파일의 바이트 단위 백업과 정확한 체크아웃/태그/커밋을 보존하세요. 기존 등록 worktree, 프롬프트, 로그와 비공개 WorkRelay 기록은 그대로 둡니다. 변경 전에 새 파일을 비교하고 로컬 수정·심볼릭 링크·기존 데이터를 자동 덮어쓰지 마세요. 기존 등록 정보와 고정된 명령으로 작업 하나를 검증하세요. 복귀는 백업한 도우미 코드/설정을 복원하는 것이며, worktree를 삭제·재생성하거나 최신 기록을 덮어쓰는 것이 아닙니다. 이 안내는 실행기 세션을 새로운 세션 관리자로 변환하는 마이그레이션을 제공하지 않습니다.

현재 스킬 패키지의 설치·업그레이드는 별도의 백업 및 자동 덮어쓰기 방지 절차가 있는 [npm 설치 안내](../installation/npm.ko.md)를 따르세요. 보관된 실행기 버전을 WorkRelay npm 버전으로 사용하지 마세요.
