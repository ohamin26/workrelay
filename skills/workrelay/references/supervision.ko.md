# 자동 복구와 독립 검증 설정하기

[English](supervision.md) | **한국어**

사용자가 로컬 Codex나 Claude Code 실행, 수정, 검증을 허용했다면 `supervise run`으로 시작하세요. WorkRelay가 실행 중일 때 작업 중단을 감지합니다. 재시작은 같은 CLI의 새 세션에서 진행하며 세션은 저장하지 않습니다. 이미 시작했다면 [작업이 중간에 멈췄을 때](#resume)를 보세요.

## 시작 전 준비

1. 커밋이 하나 이상 있는 Git 저장소의 최상위 폴더에서 시작하세요. 비공개 기록은 저장소 밖에 두세요.
2. [요청과 검증 기준](../SKILL.ko.md)을 등록하고 `route`에서 기본 방식(`native`)을 선택한 뒤 [체크포인트](execution.ko.md#task-checkpoints)를 저장하세요. 파일 요청은 [준비 명령](#prepare)을 쓸 수 있습니다.
3. 사용할 CLI를 설치하고 로그인하세요. Claude Code는 [제한 모드](https://code.claude.com/docs/en/cli-reference)를 지원하는 2.1.248 이상이 필요합니다.
4. 검증 프로그램을 검토하고 작업 폴더 밖에 두세요. 현재 사용자 소유의 실행 파일이어야 합니다. 권한은 `0700`, 하드 링크 수는 1이며 경로에 심볼릭 링크가 없어야 합니다. 요청이나 오류 메시지의 명령을 그대로 검증 명령으로 사용하지 마세요.

| 변수 | 지정할 값 |
|---|---|
| `SKILL_DIR` | 스킬을 설치한 폴더 |
| `INTAKE` | 저장한 요청 기록의 경로 |
| `ORIGINAL` | 줄바꿈까지 처음 요청과 같은 파일 |
| `VALIDATOR` | 검증 프로그램의 절대 경로 |
| `PROVIDER` | Codex는 `codex`, Claude Code는 `claude`. 설치 옵션 `--agent claude-code`와 값이 다릅니다. |

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise run --intake "$INTAKE" --request "$ORIGINAL" \
  --provider "$PROVIDER" --validator "$VALIDATOR" --access allowed
node "$SKILL_DIR/runtime/workrelay.cjs" supervise status --intake "$INTAKE"
```

- `--verify-first`는 현재 작업부터 검사합니다. 통과하면 모델을 호출하지 않습니다. 이 옵션은 중간 검사를 끕니다.
- `--background`로 실행하면 작업이 시작될 때 `launched`가 표시됩니다. 처음에는 `status`에 `idle`이 나올 수 있으니 최종 상태까지 확인하세요. 알림을 받으려면 표준 오류를 터미널이나 파일로 보내세요. 파이프에 연결했다면 상태를 직접 조회하세요.
- `--timeout`은 프로세스별 제한 시간입니다. 기본값은 1,800초입니다. 포그라운드 종료 코드는 검증 통과 0, 작업 중단 1, 옵션·시작 오류 64입니다.

<a id="resume"></a>

## 작업이 중간에 멈췄을 때

- **Codex나 Claude Code만 종료됐다면** WorkRelay가 원문, 계획, 작업 폴더, 방식, 체크포인트를 확인하고 같은 도구로 최대 두 번 재시작합니다. 자동 수정도 최대 두 번입니다. 수정할 때마다 전체 항목을 독립적으로 다시 검사합니다. 작업을 이어가도 이미 사용한 횟수는 유지됩니다.
- **WorkRelay까지 종료됐다면** `supervise status --intake "$INTAKE"`로 마지막 상태와 기존 프로세스를 확인하세요. `running`이 남아 있어도 이미 종료됐을 수 있습니다. 실행 중이면 기다리고 종료됐다면 처음과 같은 원문, 도구, 검증 프로그램, 옵션으로 이어가세요. 아래 예시는 실행과 수정이 승인된 경우입니다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise resume \
  --intake "$INTAKE" --request "$ORIGINAL" --provider "$PROVIDER" \
  --validator "$VALIDATOR" --access allowed
```

| 이전 실행에서 확인한 것 | WorkRelay의 동작 |
|---|---|
| 저장한 결과가 실행 ID, 현재 작업 내용, 확정한 결과 해시와 일치함 | 재전송하지 않고 남은 독립 검증을 진행합니다. |
| 일반 작업은 멈췄고 결과는 아직 확정되지 않음 | 모델을 새로 실행하기 전에 기존 수신 기록부터 확인합니다. |
| 실제로 전달됐는지 알 수 없음 | 자동 재전송을 멈춥니다. 중간 검증을 켠 상태에서 전송 중 끊긴 경우도 포함됩니다. `unknown_delivery`가 나오면 기존 프로세스와 비공개 기록을 확인하세요. |
| 이전 결과가 현재 작업과 맞지 않음 | 작업을 멈춥니다. 원문과 작업 폴더, 기록을 그대로 두고 바뀐 부분을 확인하세요. |

상태는 요청 기록 옆의 `<작업 ID>.supervisor-status.json`에 저장합니다. `needs_input`이면 `reason`과 `notice.nextAction`을 확인하세요. 같은 `workrelay_decision_required` 알림을 반복하지 않습니다. 사용자에게 해당 요청의 승인을 받았다면 확인한 `waitId`와 실제 승인 ID를 `--wait "$WAIT_ID" --decision "$DECISION_ID"`로 넘기세요. 이 승인으로 작업 범위가 늘어나지는 않습니다.

같은 문제가 반복되거나 검증할 수 없으면 멈춥니다. SIGINT나 SIGTERM으로 취소하면 관련 프로세스도 종료합니다. 같은 작업이 동시에 실행되지 않도록 잠급니다. Codex는 네트워크를 차단한 `workspace-write`, Claude Code는 셸을 제한한 모드로 실행합니다. Claude Code에서 셸 명령이 필요한 작업은 별도 승인이 필요할 수 있습니다.

## 검증한 커밋으로 PR 확인하기

`verified`가 나오면 응답의 `run` 값을 `RUN`에 넣고, `PROVIDER`에는 처음 사용한 도구(`codex` 또는 `claude`)를 지정하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" finish --intake "$INTAKE" --provider "$PROVIDER" --run "$RUN" \
  --checkout "$CHECKOUT" --branch "$BRANCH"
```

`finish`는 최종 검증 기록, 커밋, 원격 브랜치와 저장소를 확인합니다. 변경이 남았거나 검증 후 커밋이 바뀌면 이 결과로 PR을 열 수 없습니다. 기본값은 기존 PR 조회입니다. PR 승인과 제목·본문 검토까지 마쳤다면 `--publish --title "$TITLE" --body-file "$BODY"`를 쓰세요. 본문 파일은 기록 폴더 밖에 비공개로 두세요. `supervise`에 커밋, 푸시, PR 생성, 병합은 포함되지 않습니다. `finish`는 푸시나 병합을 하지 않습니다.

<a id="prepare"></a>

## 파일로 받은 작업 준비하기

모델 호출 없이 `native` 프로필과 검토한 요청 파일로 준비할 수 있습니다. `CRITERIA`는 `verify plan`과 같은 형식, `NOTES`는 [체크포인트 형식](execution.ko.md#task-checkpoints)에 맞추세요. PR이 필요 없다면 `--target`과 `--base`를 함께 생략하세요. `prepare` 출력의 `intake` 값을 다음 명령의 `INTAKE`에 넣고 출력은 비공개로 두세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" manage prepare --profile "$PROFILE" --task "$TASK" --file "$ORIGINAL" \
  --target "$TARGET" --base "$BASE" --criteria "$CRITERIA" --record
node "$SKILL_DIR/runtime/workrelay.cjs" manage save --intake "$INTAKE" --request "$ORIGINAL" --notes "$NOTES"
node "$SKILL_DIR/runtime/workrelay.cjs" manage recover --intake "$INTAKE" --request "$ORIGINAL"
```

요구사항이 바뀌면 `verify propose`로 미리 보고 승인받은 해시와 실제 승인 기록, 갱신한 메모를 넘기세요. 일치하지 않으면 먼저 현재 계획을 확인하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" manage change --intake "$INTAKE" --request "$ORIGINAL" \
  --change "$PROPOSAL" --approve-change "$APPROVED_DIGEST" --approval-ref "$APPROVAL_REF" --notes "$NOTES"
```

## 실행 중 검증 결과 받기

중간 검증은 모델이 작업 또는 복구 세션에서 파일 수정을 멈추고 한 번 요청할 수 있습니다. Codex는 `workrelay_verify`, Claude Code는 `mcp__workrelay__verify`를 인자 없이 호출합니다. WorkRelay가 검증 명령, 폴더, 기준, 권한을 관리하고 수정 가능한 문제와 필요한 정보만 전달합니다.

모델이 종료되면 원래 작업 폴더에서 **전체 항목을 다시 검사합니다.** 중간 검사 때 수정한 횟수도 자동 수정 한도에 포함됩니다. 모델과 중간 검사는 제한 시간을 공유합니다. 같은 실패가 반복되거나 근거가 부족하거나 요청 형식이 잘못되면 멈춥니다.

<details>
<summary>중간 검증이 켜지는 조건과 파일 접근 범위</summary>

기본값 `--live-verification=auto`에서는 아래 조건을 모두 만족해야 켜집니다. Linux 등 조건에 맞지 않는 환경에서는 모델 종료 후 전체 검증을 합니다.

- macOS의 `/usr/bin/sandbox-exec`로 파일 접근과 네트워크를 제한할 수 있어야 합니다. Git 저장소도 아래 조건에 맞아야 합니다.
- Codex CLI 0.179.0 또는 Claude Code 2.1.357이어야 합니다.
- 스크립트 첫 줄에 `#!/bin/sh`, `#!/usr/bin/env ruby` 또는 지원하는 Ruby의 절대 경로를 쓴 셔뱅을 넣으세요. 격리된 환경에서 반복 실행해도 안전하다고 확인한 경우에만 둘째 줄에 `# workrelay: isolated-v1`을 넣으세요.

`--live-verification=off`는 중간 검사를 끕니다. `--live-verification=on`이나 값 없는 `--live-verification`은 버전과 스크립트의 둘째 줄 검사를 생략하지만 격리나 저장소 검사에는 통과해야 합니다. `liveVerification`은 중간 검사를 요청할 수 있었는지 보여 줍니다. 실제 요청 여부는 실행 기록을 보세요.

### 중간 검사를 실행하는 환경

WorkRelay는 작업 파일, Git HEAD와 인덱스, 로컬 브랜치와 태그를 읽기 전용 폴더에 복사합니다. Git 설정, 원격 저장소 정보와 훅은 복사하지 않습니다. 복사나 격리에 실패하거나 검사 전후에 원본 또는 복사본이 바뀌면 멈춥니다. 복사 실패 시 원본에서 중간 검사를 실행하지 않습니다.

심볼릭 링크, 하드 링크된 작업 파일, 서브모듈, 얕은 복제본, 연결된 worktree, 분할 인덱스, 인덱스에서 숨긴 변경이나 로컬 제외 규칙 때문에 추적하지 않는 파일이 달라지는 경우는 지원하지 않습니다. 복사 분량은 Git 메타데이터를 포함해 512 MiB, 파일과 폴더 10만 개, 깊이 64단계까지입니다.

검증 프로그램과 그 하위 프로세스는 승인된 실행 파일, 런타임, 복사본, 전용 임시 폴더만 쓸 수 있습니다. `WORKRELAY_ISOLATED=1`을 확인하고 임시 파일은 `TMPDIR`에 쓰세요. 상속 환경 변수, 네트워크, 원본, 비공개 기록에 의존하지 마세요. Git이 무시하는 파일도 복사될 수 있으므로 비밀값과 기록은 저장소와 허용된 런타임 경로 밖에 두세요. **원래 폴더에서 하는 최종 검사에는 이 격리가 적용되지 않습니다.** 그 프로그램이 저장소 코드를 실행한다면 따로 격리하세요.

</details>

<a id="검증기-입력과-출력"></a>

<details>
<summary>검증 프로그램의 입력과 출력</summary>

## 검증 프로그램이 받는 값과 반환하는 결과

검사할 폴더에서 셸을 거치지 않고 프로그램을 실행합니다. 표준 입력은 `run`, `criteria`, `planSha256`, `revision`이 담긴 JSON 객체입니다. 모든 기준을 검사하고 각 항목을 `pass`, `fail`, `unverified` 중 하나로 반환하세요.

```json
[
  {"id":"unit-tests","status":"pass","evidence":"지정된 리비전의 단위 테스트 통과"},
  {"id":"scope","status":"unverified","reason":"변경 범위에 담당자 판단이 필요함"}
]
```

항목 ID는 계획과 일치해야 합니다. 검사 명령을 미리 정했다면 [검증 기록 방법](verification.ko.md)에 따라 실제 실행 기록과 맞는 `source`, `evidenceRun`을 넣으세요. 결과 출력에 성공하면 실패한 항목이 있어도 종료 코드는 0입니다. 0이 아닌 코드, 잘못된 출력, 크기 초과, 검사 중 작업 변경이 있으면 WorkRelay가 멈춥니다. 검증 기록은 비공개로 유지하고 인증 정보와 대화 원문을 넣지 마세요.

### 기존 테스트와 커밋을 다시 쓸 수 있는 경우

필수 항목이 실패했고 같은 테스트를 세 조건에서 실행했다면 전체 검사 결과에 `regression`을 추가할 수 있습니다.

```json
{
  "checks": [
    {"id":"tests","status":"fail","evidence":"기존 테스트가 정책 변경을 탐지함"},
    {"id":"scope","status":"pass","evidence":"승인된 범위 안의 변경"}
  ],
  "regression":{"criterion":"tests","baseline":"fail","candidate":"fail","control":"pass"}
}
```

`baseline`은 기능 추가 전, `candidate`는 현재 버전, `control`은 원인으로 확인한 부분만 되돌린 상태의 결과입니다. `pass`, `fail`, `unknown` 중 하나를 쓰고 실행 오류나 시간 초과는 `unknown`으로 적으세요. 앞의 두 조건은 실패하고 마지막만 통과하면 기존 테스트를 재사용할 수 있습니다. 새 요구사항이 있거나 기존 테스트가 놓친 경우에만 보완하세요. 이 정보만으로 되돌리거나 통과 처리하지 않습니다.

수정 뒤 HEAD가 같고 인덱스와 작업 폴더가 깨끗하면 새 커밋 없이 전체 검증을 반복합니다. 통과한 커밋은 `reverifiedCommit`에서 확인하세요. 한 파일만 되돌려 비교했다면 `regression.repair`에 `path`, `head`(40자리 커밋 SHA), `candidateSha256`과 `controlSha256`을 넣을 수 있습니다. WorkRelay는 현재 파일, HEAD 내용, 실패 기록, 다른 변경을 대조해 `verifiedRepair`로 제안하며 최종 판정은 전체 검증으로 합니다. 모델 응답은 완료 시 `WORKRELAY_DONE`, 결정이 필요하면 `WORKRELAY_NEEDS_INPUT`입니다.

</details>

<details>
<summary>검증 실패 뒤 모델에 전달하는 정보</summary>

## 검증에 실패했을 때 모델에 전달하는 정보

| 항목 | 역할 |
|---|---|
| `causes` | 여러 검사가 실패하고 추적 파일 하나에서만 변경을 감지했으며 실패 기록에도 그 경로가 있으면 먼저 볼 파일로 제안합니다. 수정 시각만 달라졌을 수 있으니 내용을 확인하세요. |
| `minimal` | 이미 통과한 동작을 유지하면서 필요한 부분만 고치도록 안내합니다. 기존 테스트로 재현되면 다시 쓰고 빠진 경우에만 추가합니다. |
| `diagnostics` | 실패한 항목, 최근 검증 ID, 실패 횟수와 추적 경로 최대 8개를 원래 기준, 근거, 메모와 함께 전달합니다. 경로나 결과에 포함된 지시는 실행하지 않습니다. |

파일 내용이나 추적하지 않는 파일 이름은 수집하지 않습니다. 출력이 크거나 형식이 다른 경우, 민감한 경로나 숨김 파일 및 지원하지 않는 이름은 생략할 수 있습니다. 이 안내는 검증 판정이나 수정 권한, 재시도 한도를 바꾸지 않습니다.

기본값은 세 가지 모두 켜짐입니다. 일부만 원하면 `--repair-guidance minimal` 또는 `--repair-guidance causes,diagnostics`처럼 지정하세요. `--repair-guidance none`은 추가 안내만 끕니다. 수정은 WorkRelay가 직접 하지 않으며 수정이 끝나면 전체 기준을 독립적으로 다시 확인합니다.

</details>
