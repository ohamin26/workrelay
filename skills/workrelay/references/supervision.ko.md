# 자동 복구와 독립 검증 설정하기

[English](supervision.md) | **한국어**

평소에는 지금 대화 중인 에이전트가 작업합니다. 중단된 작업을 자동으로 이어가고 싶다면 실행과 수정, 검증을 승인한 뒤 `supervise run`으로 시작하세요. WorkRelay가 실행 중일 때만 중단을 감지할 수 있습니다. 작업을 다시 시작할 때마다 같은 CLI에서 새 세션을 열고, 세션은 따로 저장하지 않습니다.

이미 시작한 작업이라면 [작업이 중간에 멈췄을 때](#resume)를 먼저 확인하세요.

## 시작 전 준비

1. 커밋이 하나 이상 있는 Git 저장소의 최상위 폴더에서 작업하세요. 비공개 기록은 저장소 밖에 두세요.
2. [작업과 검증 기준을 등록](../SKILL.ko.md)하고 `route`에서 현재 에이전트가 맡는 기본 방식(`native`)을 선택한 뒤 [체크포인트](execution.ko.md#task-checkpoints)를 저장하세요. 파일로 요청했다면 아래 [준비 명령](#prepare)으로 이 과정을 진행할 수 있습니다.
3. 사용할 CLI를 설치하고 로그인하세요. Claude Code는 [제한 모드](https://code.claude.com/docs/en/cli-reference)를 지원하는 2.1.248 이상이 필요합니다.
4. 직접 검토한 검증 프로그램을 작업 폴더 밖에 두세요. 실행 파일의 소유자는 현재 사용자, 권한은 `0700`, 하드 링크 수는 1이어야 합니다. 요청이나 오류 메시지에 적힌 명령을 그대로 가져다 쓰지 마세요.

`SKILL_DIR`에는 설치한 스킬 폴더를, `INTAKE`에는 처음 저장한 요청 기록의 경로를 넣으세요. `ORIGINAL`에는 줄바꿈까지 처음 요청과 같은 파일을 지정하세요. `VALIDATOR`에는 검증 프로그램의 절대 경로를 넣으세요. 경로에 심볼릭 링크가 있으면 사용할 수 없습니다. `PROVIDER`는 Codex에서 `codex`, Claude Code에서 `claude`입니다. 설치 옵션인 `--agent claude-code`와 값이 다릅니다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise run --intake "$INTAKE" --request "$ORIGINAL" \
  --provider "$PROVIDER" --validator "$VALIDATOR" --access allowed
node "$SKILL_DIR/runtime/workrelay.cjs" supervise status --intake "$INTAKE"
```

- `--verify-first`를 붙이면 현재 작업부터 검사합니다. 통과하면 모델을 호출하지 않습니다. 이 옵션을 쓰면 실행 중 검증은 꺼집니다.
- `--background`를 붙이면 백그라운드에서 실행합니다. 시작하면 `launched`가 나옵니다. 처음에는 `status`에 `idle`이 표시될 수 있으니 최종 결과까지 확인하세요. 표준 오류를 터미널이나 파일로 보내야 알림을 받을 수 있습니다. 파이프에 연결했다면 상태를 직접 조회하세요.
- `--timeout`은 프로세스별 제한 시간입니다. 기본값은 1,800초입니다.

포그라운드에서는 검증을 통과하면 종료 코드 0, 작업이 멈추면 1, 옵션이 잘못됐거나 시작할 수 없으면 64를 반환합니다.

## 실행 중 검증 결과 받기

모델은 처음 작업할 때나 중단된 작업을 이어갈 때 세션당 한 번 파일 수정을 멈추고 독립 검증을 요청할 수 있습니다. Codex는 `workrelay_verify`, Claude Code는 `mcp__workrelay__verify`를 인자 없이 호출합니다. 검증에 쓸 명령, 폴더, 기준, 권한은 WorkRelay가 정합니다. 기존 검증 프로그램이 모든 항목을 검사하면 WorkRelay는 수정 가능한 문제와 해결에 필요한 정보만 모델에 전달합니다. 이때도 수정 횟수를 셉니다. 같은 문제가 반복되거나 근거가 부족하거나 요청 형식이 잘못되면 실행을 멈춥니다.

**중간 검사를 통과해도 최종 검증은 남아 있습니다.** 모델이 종료된 뒤 원래 작업 폴더에서 전체 항목을 다시 검사합니다. 중간에 수정했다면 수정한 결과가 검증 대상입니다. 중간 검사를 요청하지 않아도 최종 검증은 실행합니다. 모델과 중간 검사는 제한 시간을 공유합니다. 처음부터 문제가 없는 작업은 검사 횟수가 늘어 더 오래 걸릴 수 있습니다.

**기본값은 `--live-verification=auto`입니다.** 아래 조건을 모두 만족해야 중간 검사를 켭니다. Linux 등 조건에 맞지 않는 환경에서는 모델 종료 후 전체 검증만 실행합니다.

- macOS의 `/usr/bin/sandbox-exec`로 파일 접근을 제한하고 네트워크를 차단할 수 있어야 합니다. Git 저장소도 아래 조건에 맞아야 합니다.
- CLI 버전은 Codex CLI 0.179.0 또는 Claude Code 2.1.357이어야 합니다.
- 검증 스크립트의 첫 줄에는 `#!/bin/sh`, `#!/usr/bin/env ruby` 또는 지원하는 Ruby의 절대 경로를 쓴 셔뱅을 넣으세요. 격리된 환경에서 스크립트를 여러 번 실행해도 안전하다고 확인한 경우에만 둘째 줄에 `# workrelay: isolated-v1`을 그대로 적으세요.

중간 검사를 끄려면 `--live-verification=off`를 쓰세요. `--live-verification=on`이나 값 없이 쓰는 `--live-verification`은 CLI 버전과 스크립트 둘째 줄을 확인하지 않고 중간 검사를 켭니다. 이때도 격리나 저장소 검사에 실패하면 작업을 시작하지 않습니다. 실행 결과의 `liveVerification`에서 중간 검사를 요청할 수 있었는지 확인하세요. 실제로 요청했는지는 실행 기록에서 따로 확인하세요.

### 중간 검사를 실행하는 환경

WorkRelay는 작업 파일, Git HEAD와 인덱스, 로컬 브랜치와 태그를 읽기 전용 폴더에 복사합니다. Git의 로컬 설정, 원격 저장소 정보와 훅은 복사하지 않습니다. 검사 전후에 원본과 복사본을 비교하며, 내용이 달라지거나 격리에 실패하면 멈춥니다. 복사에 실패해도 원본에서 중간 검사를 실행하지 않습니다.

심볼릭 링크, 하드 링크된 작업 파일, 서브모듈, 얕은 복제본, 연결된 worktree, 분할 인덱스, Git 인덱스에서 숨긴 변경은 지원하지 않습니다. 로컬 제외 규칙 때문에 추적하지 않는 파일 목록이 달라져도 사용할 수 없습니다. 복사본은 Git 메타데이터를 포함해 최대 512 MiB, 파일과 폴더를 합쳐 10만 개, 폴더 깊이 64단계까지 지원합니다.

중간 검사를 하는 프로그램과 그 프로그램이 띄운 프로세스는 승인한 실행 파일과 런타임, 복사본, 전용 임시 폴더만 사용할 수 있습니다. 검증 프로그램에서 `WORKRELAY_ISOLATED=1`인지 확인하고 임시 파일은 `TMPDIR`에 쓰세요. 기존 환경 변수, 네트워크, 원본과 비공개 기록에 의존하지 마세요. 복사본에는 Git이 무시하는 파일도 들어갈 수 있으니 비밀값과 작업 기록을 저장소와 허용된 런타임 경로 밖에 두세요.

**모델 종료 후에는 원래 작업 폴더에서 최종 검증을 실행합니다.** 중간 검사에 쓰던 격리 설정은 적용되지 않습니다. 검증 프로그램이 저장소의 코드를 실행한다면 별도로 격리하세요.

<a id="검증기-입력과-출력"></a>

## 검증 프로그램이 받는 값과 반환하는 결과

WorkRelay는 검사할 폴더에서 셸을 거치지 않고 검증 프로그램을 직접 실행합니다. 표준 입력으로 `run`, `criteria`, `planSha256`, `revision`이 담긴 JSON 객체를 보냅니다. 프로그램은 모든 기준을 검사한 뒤 항목마다 `pass`, `fail`, `unverified` 중 하나를 표시해 JSON 배열로 출력합니다.

검증 프로그램이 결과를 정상적으로 출력하면 실패한 항목이 있어도 종료 코드는 0입니다. 종료 코드가 0이 아니거나 출력 형식이 잘못됐거나 크기 제한을 넘으면 WorkRelay가 멈춥니다. 검사 도중 작업 내용이 바뀌어도 멈춥니다.

아래는 검사 명령을 미리 지정하지 않은 경우의 예시입니다.

```json
[
  {"id":"unit-tests","status":"pass","evidence":"지정된 리비전의 단위 테스트 통과"},
  {"id":"scope","status":"unverified","reason":"변경 범위에 담당자 판단이 필요함"}
]
```

항목 ID는 실제 계획과 일치해야 합니다. 계획에 실행 명령을 지정했다면 [검증 결과 기록 방법](verification.ko.md)에 따라 해당 명령의 실행 기록과 일치하는 `source`와 `evidenceRun`을 넣으세요. 검증 기록은 비공개로 보관하고 인증 정보와 대화 원문은 제외하세요.

### 기존 테스트와 커밋을 다시 쓸 수 있는 경우

기본 응답은 위의 배열이면 충분합니다. 필수 항목이 실패했을 때 검증 프로그램이 같은 테스트를 세 가지 조건에서 실행했다면 아래처럼 전체 검사 결과에 `regression`을 덧붙일 수 있습니다.

```json
{
  "checks": [
    {"id":"tests","status":"fail","evidence":"기존 테스트가 정책 변경을 탐지함"},
    {"id":"scope","status":"pass","evidence":"승인된 범위 안의 변경"}
  ],
  "regression":{"criterion":"tests","baseline":"fail","candidate":"fail","control":"pass"}
}
```

- `baseline`은 기능을 추가하기 전의 결과입니다.
- `candidate`는 지금 검사한 버전의 결과입니다.
- `control`은 문제의 원인으로 확인한 부분만 되돌리고 나머지 조건은 유지한 결과입니다.

각 값은 `pass`, `fail`, `unknown` 중 하나입니다. 실행 오류와 시간 초과는 `unknown`으로 기록하세요. 위 예시처럼 앞의 두 검사에서 실패하고 마지막에 통과하면 기존 테스트로 문제를 재현할 수 있습니다. 기능을 추가하기 전에도 통과했거나 원인을 되돌린 뒤에도 실패했다면 테스트가 무엇을 검사하는지 다시 살펴보세요. 새로운 요구사항이 있거나 기존 테스트가 놓친 경우에만 테스트를 보완합니다. 이 정보만으로 파일을 되돌리거나 검증을 통과한 것으로 처리하지 않습니다.

수정 후 HEAD가 그대로이고 인덱스와 작업 폴더에 변경이 남아 있지 않으면 새 커밋 없이 전체 검증을 다시 실행합니다. 통과하면 포그라운드 실행 결과의 `reverifiedCommit`에서 검증한 커밋을 확인할 수 있습니다.

파일 하나만 되돌려 비교했다면 `regression.repair`에 `path`, `head`(40자리 커밋 SHA), `candidateSha256`, `controlSha256`(비교한 파일 각각의 SHA-256)을 넣을 수 있습니다. WorkRelay는 실패 기록과 현재 파일, HEAD의 파일 내용, 다른 변경이 있는지 확인한 뒤 `verifiedRepair`로 복구할 파일을 알려 줍니다. 최종 결과는 전체 검증으로 판단합니다. 모델은 작업이 끝나면 `WORKRELAY_DONE`, 결정이 필요하면 `WORKRELAY_NEEDS_INPUT`만 응답합니다.

<a id="resume"></a>

## 작업이 중간에 멈췄을 때

**Codex나 Claude Code만 종료됐다면** WorkRelay가 요청 원문과 검증 계획, 작업 폴더, 실행 방식, 체크포인트를 확인한 뒤 같은 도구로 최대 두 번 다시 시작합니다. 자동 수정도 최대 두 번입니다. 수정할 때마다 별도 검증 프로그램으로 전체 항목을 다시 검사합니다. 작업을 이어가도 이미 사용한 횟수는 그대로 유지됩니다. 같은 문제가 반복되거나 검증할 수 없으면 멈춥니다. WorkRelay에 SIGINT나 SIGTERM을 보내면 실행을 취소하고 관련 프로세스도 종료합니다.

**WorkRelay까지 종료됐다면** `supervise status --intake "$INTAKE"`로 마지막 상태를 확인하세요. `running`이 남아 있어도 프로세스는 이미 종료됐을 수 있습니다. 기존 WorkRelay가 실행 중이면 기다리세요. 멈춘 작업을 이어갈 때는 처음과 같은 요청 파일, 도구(`codex` 또는 `claude`), 검증 프로그램과 옵션을 사용하세요. 아래 예시는 실행과 수정이 승인된 경우입니다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise resume \
  --intake "$INTAKE" --request "$ORIGINAL" --provider "$PROVIDER" \
  --validator "$VALIDATOR" --access allowed
```

| 확인한 내용 | WorkRelay가 하는 일 |
|---|---|
| 이전 실행 결과가 남아 있음 | 해당 시도의 ID와 현재 작업 내용, 이미 확정한 결과의 해시를 대조합니다. 일치하면 같은 요청을 다시 보내지 않고 다음 단계로 넘어갑니다. 최종 독립 검증이 남아 있으면 계속 진행합니다. |
| 일반 실행이 중단됐고 결과가 아직 확정되지 않음 | 기존 프로세스가 요청을 받았는지 기록부터 살펴봅니다. 확인을 위해 모델을 새로 실행하지 않습니다. |
| 요청 전달 여부를 확인할 수 없음 | 자동 재전송을 멈춥니다. 실행 중 검증을 쓰다가 요청을 보내기 시작한 뒤 수신을 확인하기 전에 중단된 경우도 여기에 해당합니다. `unknown_delivery`가 나오면 기존 프로세스와 비공개 기록을 확인하세요. |
| 결과가 현재 작업과 일치하지 않음 | 이전 결과를 사용하지 않고 멈춥니다. 원문, 작업 폴더와 기록을 그대로 두고 변경된 부분을 확인하세요. |

진행 상황은 요청 기록과 같은 폴더의 `<작업 ID>.supervisor-status.json`에 남습니다. `needs_input`이면 `reason`과 `notice.nextAction`을 확인하세요. WorkRelay는 결정을 요청할 때 표준 오류로 `workrelay_decision_required`를 보내고 같은 알림을 반복하지 않습니다. `waitId`가 있고 그 요청을 승인했다면 위 명령에 `--wait "$WAIT_ID" --decision "$DECISION_ID"`를 추가하세요. 조회한 `waitId`와 그 요청에 대한 실제 승인 ID를 사용합니다. 이 승인으로 작업 범위가 늘어나지는 않습니다.

Codex는 네트워크를 차단한 `workspace-write` 모드로 실행합니다. Claude Code는 셸을 사용할 수 없어 셸 명령이 필요한 작업은 별도 승인이 필요할 수 있습니다. WorkRelay는 같은 작업을 동시에 실행하지 못하도록 잠급니다. `supervise`는 커밋, 푸시, PR 생성, 머지를 하지 않습니다. 검증한 커밋과 대상 저장소를 확인한 뒤 아래 `finish` 절차를 따르세요.

<a id="prepare"></a>

## 파일로 받은 작업 준비하기

모델을 호출하지 않고도 파일로 받은 요청을 등록하고 체크포인트를 저장할 수 있습니다. `native` 프로필과 검토한 요청 파일을 사용하세요. `CRITERIA`에는 `verify plan`과 같은 형식으로 추가 검증 기준을 넣고, `NOTES`는 [체크포인트 형식](execution.ko.md#task-checkpoints)에 맞춰 작성하세요. PR이 필요 없다면 `--target`과 `--base`를 둘 다 생략하세요. `prepare` 출력의 `intake` 값을 다음 명령의 `INTAKE`에 넣으세요. `recover`는 저장한 메모와 현재 계획을 보여 줍니다. 출력은 비공개로 보관하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" manage prepare --profile "$PROFILE" --task "$TASK" --file "$ORIGINAL" \
  --target "$TARGET" --base "$BASE" --criteria "$CRITERIA" --record
node "$SKILL_DIR/runtime/workrelay.cjs" manage save --intake "$INTAKE" --request "$ORIGINAL" --notes "$NOTES"
node "$SKILL_DIR/runtime/workrelay.cjs" manage recover --intake "$INTAKE" --request "$ORIGINAL"
```

요구사항이 바뀌면 `verify propose`로 변경 내용을 미리 확인하세요. 사용자가 승인한 제안의 해시와 승인 기록, 갱신한 메모를 아래 명령에 전달하세요. 기록이 일치하지 않으면 재시도하기 전에 현재 계획을 확인하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" manage change --intake "$INTAKE" --request "$ORIGINAL" \
  --change "$PROPOSAL" --approve-change "$APPROVED_DIGEST" --approval-ref "$APPROVAL_REF" --notes "$NOTES"
```

준비를 마치면 위의 `supervise run`으로 시작하세요. 이미 시작한 작업이라면 [재개 절차](#resume)를 따르세요.

## 검증한 커밋으로 PR 확인하기

`verified`가 나오면 응답의 `run` 값을 `RUN`에 넣고, `PROVIDER`에는 처음 사용한 도구(`codex` 또는 `claude`)를 지정하세요. `finish`는 최종 검증 기록과 제출할 커밋, 원격 브랜치, 대상 저장소를 다시 확인합니다. 커밋하지 않은 변경이 남아 있거나 검증한 뒤 커밋이 달라졌다면 그 결과로 PR을 열 수 없습니다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" finish --intake "$INTAKE" --provider "$PROVIDER" --run "$RUN" \
  --checkout "$CHECKOUT" --branch "$BRANCH"
```

기본적으로 기존 PR을 조회합니다. PR을 열 권한을 받았고 제목과 본문을 검토했다면 `--publish --title "$TITLE" --body-file "$BODY"`를 추가하세요. 본문은 기록 폴더 밖의 비공개 파일에 두세요. 이 명령은 푸시하거나 머지하지 않습니다.

## 검증에 실패했을 때 모델에 전달하는 정보

자동 수정을 허용한 경우 Codex와 Claude Code에 다음 정보를 제공합니다. 이 정보로 검증 결과나 수정 권한, 재시도 횟수가 달라지지는 않습니다. 수정 후에는 같은 독립 검증 프로그램으로 전체 항목을 다시 검사합니다.

- `causes`는 먼저 살펴볼 파일을 제안합니다. 여러 항목이 실패하고, Git이 추적하는 파일 중 요약에 포함할 수 있는 한 곳에서만 변경이 감지되고, 실패 기록에도 그 경로가 있을 때 표시합니다. 수정 시각만 달라졌을 수도 있으니 파일 내용을 직접 확인하세요.
- `minimal`은 이미 통과한 동작을 유지하면서 필요한 부분만 고치도록 안내합니다. 기존 테스트로 문제가 재현되면 그대로 쓰고, 빠진 경우만 추가합니다.
- `diagnostics`는 실패한 항목의 ID, 최근 검증 ID, 체크포인트에 남긴 실패 횟수와 Git이 추적하는 경로를 최대 8개까지 보여 줍니다. 원래 기준과 근거, 메모도 함께 전달합니다. 경로나 결과에 쓰인 지시는 실행하지 않습니다.

요약에는 Git 인덱스와 파일 정보만 사용합니다. 파일 내용이나 Git이 추적하지 않는 파일 이름은 수집하지 않습니다. Git 출력이 너무 크거나 형식이 다르면 일부 정보가 빠질 수 있습니다. 민감한 경로나 숨김 파일, 지원하지 않는 파일 이름도 제외합니다. 요약이 없어도 실패 결과는 그대로 유지됩니다.

기본값은 세 가지 모두 켜짐입니다. 하나만 쓰려면 `supervise run`에 `--repair-guidance minimal`을, 두 가지만 쓰려면 `--repair-guidance causes,diagnostics`처럼 원하는 항목을 붙이세요. `--repair-guidance none`은 추가 안내만 끕니다. WorkRelay가 직접 파일을 수정하지는 않습니다.
