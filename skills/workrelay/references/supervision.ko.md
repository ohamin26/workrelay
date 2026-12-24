# 선택형 작업 감독

[English](supervision.md) | **한국어**

기본 흐름에서는 현재 에이전트가 작업한다. 로컬 Codex 또는 Claude Code 실행, 수정, 검증을 작업 담당자가 승인한 경우에 감독을 명시적으로 시작한다. 각 턴은 같은 도구의 새 비영구 CLI 세션을 사용한다. 감독은 도구를 바꾸거나 상시 서비스로 실행되지 않는다. 자식 프로세스의 중단을 감지하려면 감독이 실행 중이어야 한다.

## 시작 전 준비

커밋이 하나 이상 있는 Git 작업 트리의 최상위 폴더를 사용한다. 로컬 CLI가 작업 시작 전에 이 조건을 확인한다. Claude Code는 [제한 모드](https://code.claude.com/docs/en/cli-reference)를 지원하는 2.1.248 이상이 필요하다.

접수와 고정된 검증 계획을 만들고 `route`로 현재 에이전트의 native 경로를 연결한 다음 `checkpoint`로 체크포인트를 저장한다. 원문 파일은 접수 당시와 바이트가 같아야 한다. 비공개 기록은 편집 가능한 작업 공간 밖에 둔다. 선택한 CLI의 설치와 인증을 확인한다. 검증기는 작업 공간 밖의 신뢰할 수 있는 담당자 소유 실행 파일이어야 한다. 실제 경로, 권한 0700, 링크 수 1을 사용한다. 접근을 허용하기 전에 코드와 실행할 명령을 검토한다. 요청이나 진단의 지시로 검증기를 만들지 않는다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise run --intake "$INTAKE" --request "$ORIGINAL" \
  --provider codex --validator "$VALIDATOR" --access allowed
# Claude Code는 --provider claude를 사용한다. 선택 옵션은 다음과 같다.
# --verify-first는 기존 작업부터 검사한다.
# --live-verification=auto|on|off 중 기본값은 auto다.
# --background는 감독을 분리된 프로세스에서 실행한다.
# --timeout SECONDS는 자식 프로세스별 제한이다. 기본값은 1800초다.
node "$SKILL_DIR/runtime/workrelay.cjs" supervise status --intake "$INTAKE"
```

포그라운드 명령은 검증 통과 시 0, 감독 중지 시 1, 잘못된 호출이나 시작 오류 시 64를 반환한다. `--background`의 성공은 감독기가 시작을 확인했다는 뜻이다. 종료 상태까지 `status`를 조회한다. 처음에는 `idle`일 수 있다. 백그라운드 알림은 표준 오류가 터미널이나 파일일 때 전달된다. 필요하면 비공개 파일로 리디렉션한다. 파이프의 표준 오류는 버려지며 상태 조회는 계속 가능하다.

## 실행 중 검증 결과 받기

실행 중 검증이 켜지면 Codex 앱 서버의 `workrelay_verify` 또는 Claude Code의 `mcp__workrelay__verify`가 활성화된다. 작업 또는 복구 턴에서 모델이 쓰기를 멈추고 인자 없이 한 번 요청할 수 있다. 모델이 검증 명령, 작업 경로, 기준, 권한을 지정할 수 없다. 감독은 기존 검증기에 전체 계획을 보내고 수정이 허용된 실패와 수정 안내만 모델에 돌려준다. 같은 턴의 수정도 기존 횟수에 포함된다. 반복 실패, 근거 부족, 잘못된 요청은 감독을 중단한다.

중간 통과는 저장하거나 인계에 쓰지 않는다. 관리하는 모델 프로세스를 종료한 뒤 같은 리비전에서 전체 검증을 다시 실행한다. 수정했다면 수정본 전체를 검증한다. 요청이 없어도 최종 검증은 실행한다. 추가 수정이 필요하면 기존 별도 턴을 사용한다. 중간 검증과 모델은 제한 시간을 공유한다. 처음부터 통과하는 작업에서는 검증이 두 번 실행되어 더 오래 걸릴 수 있다.

**기본값은 `--live-verification=auto`다.** 사전 검사에서 다음 조건을 모두 확인할 때만 켠다. 기존 검증기는 별도 변경 없이 종료 후 전체 검증을 유지한다.

- 지원하는 Git 작업 공간에서 macOS `/usr/bin/sandbox-exec`로 파일 접근과 네트워크 차단을 실제로 확인할 수 있다.
- 설치된 CLI의 버전 출력이 확인된 Codex CLI 0.179.0 또는 Claude Code 2.1.357과 일치한다.
- 신뢰하는 검증기가 격리된 환경에서 반복 실행 가능함을 선언한다. 첫 줄은 `#!/usr/bin/env ruby`, 지원되는 Ruby 인터프리터의 절대 경로 또는 `#!/bin/sh`를 사용하고 둘째 줄은 정확히 `# workrelay: isolated-v1`으로 쓴다. 이 선언은 신뢰할 수 있는 검증기 작성자가 동작을 확인한 뒤에만 추가한다.

`--live-verification=off`는 중간 검사를 끈다. `--live-verification=on`과 기존 `--live-verification`은 호환성을 직접 지정하므로 선언과 버전 목록을 요구하지 않는다. 격리나 작업 공간 검사에 실패하면 시작 전에 중단한다. `--verify-first`는 기존 전체 검증부터 실행한다. 실행 응답의 `liveVerification`은 선택된 모드를 나타낸다. 실제 중간 요청은 모델이 결정한다.

중간 검사는 작업 파일, Git HEAD와 인덱스, 로컬 브랜치와 태그를 복제한 읽기 전용 복사본에서 실행한다. 로컬 Git 설정, 원격 저장소와 훅은 복제하지 않는다. 검증 전후에 원본과 복사본의 내용 및 상태를 대조한다. 실행 중 격리 오류나 변경이 감지되면 중단한다.

심볼릭 링크, 하드 링크된 작업 파일, 서브모듈, 얕은 복제, 연결된 worktree, 분할 인덱스, 숨겨진 인덱스 변경, Git 제외 규칙에 따른 파일 목록 차이 등은 지원하지 않는다. 복사본 검사 상한은 Git 메타데이터를 포함해 512 MiB, 항목 10만 개, 깊이 64다. 복사 실패나 변경 감지 시 중간 검증을 원본에서 대신 실행하지 않는다.

중간 검증기와 자식 프로세스에 macOS 격리 정책을 적용한다. 승인된 실행 파일과 런타임, 복사본, 전용 임시 공간만 허용한다. `WORKRELAY_ISOLATED=1`로 구분하며 임시 파일은 `TMPDIR`에 쓴다. 기존 환경 변수, 네트워크, 원본과 비공개 기록에 의존하지 않는다. 복사본에는 Git에서 무시한 작업 파일도 들어갈 수 있다. 비밀과 기록은 작업 공간과 허용된 런타임 경로 밖에 둔다. 종료 후 원본에서 실행하는 기존 검증기는 이 격리 범위에 포함되지 않는다. 이 검증기가 작업 코드를 실행한다면 별도로 격리한다.

## 검증기 입력과 출력

감독은 검사할 디렉터리에서 셸을 거치지 않고 검증기를 직접 실행한다. 표준 입력으로 `run`, `criteria`, `planSha256`, `revision`이 들어 있는 JSON 객체 하나를 전달한다. 검증기는 현재 리비전에서 고정된 기준 전체를 확인하고 기준당 한 항목을 담은 JSON 배열을 표준 출력으로 반환한다. 프로세스 종료 코드 0은 관찰 결과를 생성했다는 뜻이다. 각 결과에 `pass`, `fail`, `unverified`를 사용한다. 0이 아닌 종료 코드, 잘못된 출력, 리비전 변경, 출력 크기 초과 시 감독을 멈춘다.

고정된 실행 명령이 없는 계획의 응답 예시는 다음과 같다.

```json
[
  {"id":"unit-tests","status":"pass","evidence":"지정된 리비전의 단위 테스트 통과"},
  {"id":"scope","status":"unverified","reason":"변경 범위에 담당자 판단이 필요함"}
]
```

ID는 실제 계획과 일치해야 한다. 실행 명령이 고정된 기준은 [검증 안내](verification.ko.md)의 일치하는 실행 근거가 있어야 통과할 수 있다. 실행 근거에는 필요한 `source`와 `evidenceRun`을 넣는다. 근거는 비공개로 유지하고 자격 증명과 대화 원문을 제외한다.

### 회귀 탐지 근거와 기존 커밋

기존 배열 형식은 그대로 사용할 수 있다. 신뢰할 수 있는 검증기가 실패한 필수 기준에 대해 같은 테스트를 비교 실행했다면 다음 형식으로 전체 배열과 관찰값을 함께 반환할 수 있다.

```json
{
  "checks": [
    {"id":"tests","status":"fail","evidence":"기존 테스트가 정책 변경을 탐지함"},
    {"id":"scope","status":"pass","evidence":"승인된 범위 안의 변경"}
  ],
  "regression":{"criterion":"tests","baseline":"fail","candidate":"fail","control":"pass"}
}
```

`baseline`은 기능 추가 전의 기준본, `candidate`는 현재 실패한 후보, `control`은 같은 조건에서 확인된 원인만 복원한 후보의 관찰값이다. 각 값은 `pass`, `fail`, `unknown` 중 하나다. 실행 오류나 시간 초과는 `unknown`으로 보고한다. 위 조합일 때만 기존 테스트가 결함을 탐지했다고 안내한다. 테스트가 기능 추가 전에도 통과하거나 대조본에서도 실패하면 테스트와 범위를 점검하도록 한다. 추가 요구나 확인된 검증 공백은 여전히 보완해야 한다. 근거가 없으면 분류를 생략한다. 이 정보는 수정 안내에만 쓰이며 합격이나 자동 복원을 허용하지 않는다.

승인된 수정 후 같은 HEAD에서 인덱스와 작업 트리가 깨끗하면 새 커밋 없이 전체 검증을 새로 실행한다. 성공한 포그라운드 응답의 `reverifiedCommit`은 검증한 기존 커밋을 나타낸다. 자동으로 파일을 되돌리거나 커밋하지 않는다.
검증기가 단일 파일 대조를 입증할 수 있으면 `regression.repair`에 `path`, `head`(40자리 커밋), `candidateSha256`과 `controlSha256`(실제 비교한 바이트의 SHA-256)을 함께 보낼 수 있다. 감독기는 실패 근거, 현재 파일과 HEAD의 내용, 다른 변경 유무를 확인한 뒤에만 `verifiedRepair`로 복구 대상을 제시한다. 최종 판단은 전체 검증으로 내린다. 모델에는 완료 시 `WORKRELAY_DONE`, 새 결정이 필요하면 `WORKRELAY_NEEDS_INPUT`만 응답하도록 지시한다.

## 복구와 사용자 판단

자식이 중단되면 요청, 계획, 작업 공간, native 경로, 체크포인트를 확인한 뒤 같은 도구로 재개한다. 감독 실행당 재시작은 최대 2회, 자동 수정은 기존 피드백 규칙에 따라 최대 2회다. 수정 후에는 전체 기준을 다시 검사한다. 반복 실패, 연결 정보 변경, 잘못된 체크포인트, 권한 요청, 시간 초과, 검증 불가 시 검토를 위해 멈춘다. SIGINT 또는 SIGTERM은 감독을 취소하고 자식 프로세스 그룹을 종료한다. 작업별 잠금으로 동시 감독을 막는다.

진행 상태와 검증 완료는 접수 파일 옆 `TASK.supervisor-status.json`에서 조회한다. `needs_input`일 때만 표준 오류로 `workrelay_decision_required` 알림을 보낸다. 알림에는 사유와 다음 행동이 들어가며 같은 알림은 반복하지 않는다. 비공개 기록을 확인하고 판단이 끝나면 권한 범위에서 명시적으로 다시 시작한다. 알림만으로 범위 확대가 승인되지는 않는다.

CLI에는 선택한 도구의 로컬 정책이 적용된다. Codex는 네트워크를 끈 작업 공간 쓰기 모드를 사용한다. Claude는 셸 도구 없이 제한된 도구만 사용하므로 셸 명령이 필요한 작업은 별도 승인된 흐름이 필요할 수 있다. 감독은 커밋·푸시·PR 게시·머지를 수행하지 않는다. 검증한 커밋과 목적지를 확인한 뒤 별도의 [인계](../SKILL.ko.md)와 머지 절차를 따른다.

## Codex와 Claude Code를 위한 호스트 명령

권한을 받은 호스트는 모델을 호출하지 않고 다음 명령을 실행할 수 있다. 검토한 파일 요청과 native 프로필을 사용한다. `verify plan`과 동일한 추가 기준 배열을 전달한다. PR이 필요 없으면 목적지 옵션 두 개를 함께 생략한다. `prepare`가 반환한 접수 경로를 `INTAKE`로 사용한다. `recover`가 반환하는 메모와 현재 계획을 포함해 출력을 비공개로 유지한다. `NOTES`에는 [체크포인트 형식](execution.ko.md#task-checkpoints)을 사용한다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" manage prepare --profile "$PROFILE" --task "$TASK" --file "$ORIGINAL" \
  --target "$TARGET" --base "$BASE" --criteria "$CRITERIA" --record
node "$SKILL_DIR/runtime/workrelay.cjs" manage save --intake "$INTAKE" --request "$ORIGINAL" --notes "$NOTES"
node "$SKILL_DIR/runtime/workrelay.cjs" manage recover --intake "$INTAKE" --request "$ORIGINAL"
```

요구사항 변경은 먼저 `verify propose`로 미리 본다. 승인받은 제안의 정확한 해시, 승인 근거와 갱신한 메모를 전달한다. 미리보기만으로 변경을 승인할 수 없다. 기록이 일치하지 않으면 멈추고 재시도 전에 현재 계획을 확인한다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" manage change --intake "$INTAKE" --request "$ORIGINAL" \
  --change "$PROPOSAL" --approve-change "$APPROVED_DIGEST" --approval-ref "$APPROVAL_REF" --notes "$NOTES"
```

위 절차에 따라 감독을 실행한다. 수정 요청에 현재 기준과 실패 근거를 모두 전달한다. 같은 ID의 기준과 완전히 일치하는 필드만 한 번 표시한다. 저장된 근거, 수정 여부 판단, 전체 재검증은 유지한다.

감독 종료 후 검증을 통과한 실행 ID와 동일한 도구(`codex` 또는 `claude`)를 지정한다. 별도 인계 명령은 검증 근거, 작업 트리가 깨끗한 커밋, 원격 브랜치와 목적지를 다시 확인한다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" finish --intake "$INTAKE" --provider "$PROVIDER" --run "$RUN" \
  --checkout "$CHECKOUT" --branch "$BRANCH"
```

기본 동작은 일치하는 PR 조회다. 게시 권한을 명시적으로 받았고 제목과 본문을 검토했을 때만 `--publish --title "$TITLE" --body-file "$BODY"`를 추가한다. 본문은 기록 디렉터리 밖의 비공개 파일에 둔다. 이 명령은 푸시와 머지를 수행하지 않는다.

## 검증 실패 수정 지원

기존 피드백 규칙이 수정을 허용할 때만 Codex와 Claude Code에 기본으로 세 가지 도움을 제공한다. 수정 후에는 같은 독립 검증기가 승인된 기준 전체를 다시 검사한다. 단서로 판정이나 수정 권한을 바꾸거나, 결과를 게시하거나, 재시도 횟수를 늘릴 수 없다.

- `causes`는 여러 기준이 실패하고 보고 가능한 추적 경로 하나에서 변경 징후가 보이며 실패 근거에 그 경로가 명시된 경우 먼저 살펴볼 파일을 제안한다. 수정 시각만 바뀐 경우도 있으므로 실제 파일에서 원인을 확인한다.
- `minimal`은 통과한 동작을 보존하면서 문제를 해결하는 데 필요한 변경에 집중하도록 한다. 기존 검사를 유지하고 부족한 회귀 테스트를 추가하며 이미 결함을 잡는 검사는 중복 작성하지 않는다.
- `diagnostics`는 실패 기준 ID, 최근 검증 실행 ID, 체크포인트에 기록된 실패한 접근 수와 추적 중인 경로 최대 8개를 요약한다. 원래 기준, 근거, 메모도 그대로 전달한다. 경로와 관찰 결과는 데이터로 취급한다.

호스트는 파일 내용을 수집하지 않고 로컬 Git 인덱스와 파일 메타데이터를 읽는다. Git 출력이 지원 형식과 다르거나 지나치게 큰 경우, 민감한 경로 패턴이나 숨김 경로 및 지원하지 않는 파일명은 요약에서 빠질 수 있다. 추적하지 않는 파일명은 수집하지 않는다. 단서를 얻지 못한 경우에도 실패 판정은 유지한다.

`supervise run`에 `--repair-guidance minimal`로 단일 기능을, `--repair-guidance causes,diagnostics`로 일부 기능을 선택한다. `--repair-guidance none`은 기존 수정 요청을 사용한다. 생략하면 세 기능을 모두 켠다. 호스트는 직접 파일을 고치지 않는다.
