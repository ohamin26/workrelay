# 완료 조건과 검증 근거 기록

[English](usage.md) | [한국어](usage.ko.md)

[설치 안내](../installation/quickstart.ko.md)에 따라 WorkRelay를 설치했다면, 작업을 어떻게 시작했는지에 맞춰 아래 명령을 쓰세요.

| 작업 방식 | 결과를 확인하는 방법 |
|---|---|
| 현재 에이전트가 직접 검사 | `verify plan`으로 기준을 저장하고 직접 검사한 뒤 `verify record`로 결과를 기록합니다. 아래의 `status`로 특정 검사 결과를 확인하세요. Git 저장소가 없어도 됩니다. |
| `supervise run`으로 시작 | [별도로 지정한 명령](../../skills/workrelay/references/supervision.ko.md)으로 전체 기준을 검사합니다. [`supervise status`](../task-resume/usage.ko.md#status)로 상태와 실행 ID를 확인하세요. |

**검증에 실패하면** 먼저 검사 자체가 실행됐는지 확인하세요. 검증 명령이 오류로 끝났거나 필수 항목을 확인하지 못했다면 통과로 기록할 수 없습니다. 수정이 허용된 경우에만 최대 두 번까지 자동으로 고치고 매번 전체 항목을 다시 검사합니다. 같은 실패가 반복되면 한도에 도달하기 전에도 멈춥니다. 중간 검사를 통과해도 Codex나 Claude Code 실행이 끝난 뒤의 독립 검증을 통과해야 합니다.

아래부터는 직접 검사하고 기록하는 경우를 다룹니다. `verify record`는 입력한 결과만 저장합니다. 테스트 실행과 결과 확인은 작업자가 직접 해야 합니다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" status --intake "$INTAKE" --run "$RUN"
```

`state.run=verified`는 선택한 실행이 통과했다는 뜻입니다. 이후 검사에서 실패했다면 이전 실행에 `verified`가 표시돼도 `actions.handoff.status`는 `blocked`입니다. `status`는 로컬 기록만 읽습니다. [PR을 확인할 때](../pr-handoff/usage.ko.md)는 작업을 잠근 뒤 최신 기록과 실제 제출할 커밋을 다시 대조합니다. [기록 시각이 같거나 예전 기록이 남은 경우](../../skills/workrelay/references/verification.ko.md)

## 준비

- Node.js 22 이상과 `runtime/workrelay.cjs`가 포함된 WorkRelay 스킬 폴더가 필요합니다.
- 먼저 `intake --record`로 요청을 기록하세요. 검증 계획은 이 요청 기록에 연결됩니다.
- 확인할 동작과 변경하면 안 되는 범위를 [예시 기준 파일](../../skills/workrelay/assets/verification-criteria.example.json)처럼 별도 JSON 파일로 준비합니다. 저장된 계획은 수정할 수 없습니다.
- 검증할 버전을 정하세요. Git을 쓴다면 `git rev-parse HEAD`로 커밋 SHA를 확인하세요. Git 없이 작업한다면 확인한 결과물의 SHA-256을 사용할 수 있습니다. 파일이 여러 개면 전체 결과물을 하나로 특정할 수 있는 고정된 명세 파일의 해시를 사용하세요. 커밋이나 결과물이 바뀌면 다시 검증해야 합니다.

`RECORDS_DIR`에는 요청 기록이 있는 폴더를, `PRIVATE_DIR`에는 기준과 결과를 보관할 비공개 폴더를 지정하세요. 아래 예시의 작업 ID와 스킬 경로를 실제 값으로 바꾸세요.

```sh
TASK='document-review'
SKILL_DIR='/path/to/skills/workrelay'
node "$SKILL_DIR/runtime/workrelay.cjs" verify plan \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criteria "$PRIVATE_DIR/criteria.json" > "$PRIVATE_DIR/plan.json"
```

`plan`은 요청 기록과 같은 `recordsDir`에 `$TASK.verification-plan.json`을 새로 만듭니다. 표준 출력 JSON에는 계획 파일의 SHA-256 해시인 `planSha256`과 검증 기준이 들어 있습니다. 계획과 명령 출력을 공개 로그에 남기지 마세요. 프로필의 모든 검증 항목도 `profile-1`부터 동작을 확인하는 필수 항목으로 자동 추가됩니다. 같은 이름의 계획이 이미 있으면 덮어쓰지 않습니다.

## 원래 계획을 유지하면서 기준 개정하기

기존 기록을 보존하고 같은 버전의 WorkRelay로 진행하세요. 단순히 검사에 실패했다면 작업을 수정하고 새 실행을 기록하세요. 사용자가 원하는 결과를 바꾼 경우에만 [개정 승인 절차](../../skills/workrelay/references/verification.ko.md)를 따르세요.

예를 들어 처음에는 문서 원본만 보존하면 됐는데, 사용자가 각 지적에 근거 문단도 넣어 달라고 했다면 검증 기준에 그 항목을 추가하세요. `node "$SKILL_DIR/runtime/workrelay.cjs" verify current --intake "$INTAKE"`로 현재 계획을 읽고 다음과 같이 비공개 변경 파일을 준비합니다.

```json
{
  "previousPlanSha256": "<현재 planSha256>",
  "summary": "모든 지적에 근거 문단을 표시한다.",
  "reason": "검토자가 각 지적을 원문에서 확인할 수 있어야 한다.",
  "criteria": [
    { "id": "original-retained", "kind": "scope", "required": true, "method": "바이트 비교", "outcome": "원본이 그대로다." },
    { "id": "citations", "kind": "behavior", "required": true, "method": "모든 참조 대조", "outcome": "지적마다 근거 문단이 있다." }
  ]
}
```

작업별 기준은 바뀐 항목을 포함해 전체 목록을 작성하세요. 프로필에서 가져온 기준은 그대로 사용합니다. 먼저 `propose`로 변경 전후를 비교하세요. 제안에 대한 명시적 승인과 승인 기록의 참조값을 받은 뒤 `revise`를 실행해야 변경 사항이 적용됩니다. 참조값은 운영자가 승인을 확인했다는 기록으로 쓰이며, 본인 인증에는 쓸 수 없습니다. 예전 `orchestrator`가 남긴 검사 기록으로 최초 계획만 확인할 수 있다면, 그 기록을 개정안의 필수 조건으로 삼을 수 없습니다. 이 경우에도 검증 절차를 건너뛰지 마세요.

최초 계획과 해당 실행 기록은 파일 내용이 그대로 남습니다. `$TASK.verification-plan@N.json`에는 이전 계획의 해시, 바뀐 내용, 변경 사유, 승인을 기록합니다. 각 개정본의 해시는 비공개 `$TASK.approved-plans.sha256`에 순서대로 추가합니다. 모든 기록을 함께 보관하세요. 파일이 빠졌거나 번호가 건너뛰었거나 해시가 다르면 WorkRelay가 작업을 멈춥니다. 로그를 편집하지 말고 신뢰할 수 있는 백업에서 복구하세요. 로컬 기록 전체를 교체하는 것까지 방지하지는 않습니다.

개정안을 승인받았다면 커밋이 같아도 새 실행을 기록하세요. 현재 **계획**의 해시를 사용해야 합니다. 기준을 전부 다시 검증한 뒤 PR을 제출할 때 그 실행 ID를 사용하세요. 검증 기준을 바꾸는 승인은 게시나 머지 승인과 별개이며, 이 승인만으로 제출 대상이 바뀌지도 않습니다.

<a id="선택-사항-기존-실행기의-실행-증거-연결"></a>

<a id="기존-실행기의-검사-결과를-연결하려면"></a>

### 예전 `orchestrator`의 검사 기록을 쓰려면

Codex나 Claude Code에서 기본 방식으로 작업한다면 `orchestrator`를 별도로 설치할 필요가 없습니다. 직접 확인한 항목은 확인 방법과 결과를 기록하세요. 실제로 확인한 동작만 적고, 명령이 성공했다는 이유로 보지 못한 동작까지 통과로 처리하지 마세요.

예전 `orchestrator`의 검사 기록을 쓰려면 계획을 저장하기 **전에** 해당 기준에 선택 필드 `runnerCommand`를 추가하세요. 해당 저장소에 설정된 검증 명령과 정확히 일치해야 합니다.

```json
{
  "id": "unit-tests",
  "kind": "behavior",
  "required": true,
  "method": "저장소에 설정된 단위 테스트 명령을 실행한다.",
  "outcome": "설정된 단위 테스트 명령이 성공 종료한다.",
  "runnerCommand": "pnpm test"
}
```

계획을 저장한 뒤 `orchestrator`에서 검사 명령을 실행하세요.

이 절차는 [별도로 배포했던 `orchestrator`](../standalone-runner/archive.ko.md)를 쓰는 경우에만 필요합니다. npm 패키지에는 포함되지 않습니다. 처음 등록한 세션과 설정 파일, worktree, 저장소 ID를 그대로 사용하세요.

실제로 실행하지 않은 검사(`dry-run`), 설정에 없는 명령, 검증 도중 저장소가 바뀌었거나 커밋하지 않은 변경이 남은 경우에는 결과를 인정하지 않습니다. `orchestrator`가 남긴 비공개 실행 기록과 출력 파일은 요청 기록 폴더에 그대로 보관하세요.

`record`에 전달할 항목에는 검사 결과를 간단히 적고 실행 ID를 넣으세요.

```json
{"id":"unit-tests","status":"pass","evidence":"단위 테스트가 종료 코드 0으로 끝났다.","source":"runner","evidenceRun":"validation-1"}
```

검사에 실패했다면 실제 실행 기록을 연결하고 `fail`을 쓰세요. 검사 결과를 확인할 수 없다면 이유를 적고 `unverified`를 쓰세요.

검증 결과를 저장할 때와 PR을 열 때 WorkRelay는 작업과 계획, 기준, 실행 ID, 커밋, 명령, 종료 상태, 출력 해시를 다시 대조합니다. `evidence`에 적은 요약만으로는 실행 여부를 확인할 수 없습니다. 이 검사는 로컬 파일 간의 일관성을 확인할 뿐, 같은 사용자 권한으로 기록 전체를 바꾸는 상황까지 막지는 못합니다. 원본 로그나 로컬 경로를 공개하지 마세요.

## 관찰 결과 기록

`results.json`은 고정 계획과 같은 모든 기준을 각각 한 번 포함해야 합니다. 관찰되지 않은 조건은 실패라고 추측하지 말고 `unverified`와 사유를 씁니다. 실패했다면 어떤 결과가 예상과 달랐는지 근거와 함께 적으세요. 통과했다면 확인 방법과 실제 결과를 다시 재현할 수 있게 기록하세요.

```json
{
  "planSha256": "<plan.json의 planSha256>",
  "revision": "<검증한 커밋 또는 파일의 해시(소문자 16진수 40자리 또는 64자리)>",
  "state": "blocked",
  "nextAction": "요청 범위 밖 변경을 검토하고 원인과 수정 여부를 결정한다.",
  "checks": [
    { "id": "profile-1", "status": "unverified", "reason": "문서 검토 프로필은 원본 보존과 문단 대조를 함께 요구한다. 현재 원본 보존만 확인했다." },
    { "id": "original-retained", "status": "pass", "source": "git", "evidence": "검토 전후 원본을 비교해 바이트가 동일했다." },
    { "id": "findings-grounded", "status": "unverified", "reason": "최종 보고서의 각 지적을 원문 문단과 대조하지 못했다." },
    { "id": "scope-no-extra-change", "status": "fail", "source": "git", "evidence": "요청하지 않은 임시 파일 하나가 결과물에 포함됐다." }
  ]
}
```

예시에서 `fail`은 diff를 확인해 요청 밖 파일을 **실제로 발견**한 경우입니다. `unverified`는 원문 문단을 아직 대조하지 못해 결과를 **모르는** 경우입니다. 둘은 별개이며, 필수 항목에 둘 중 하나라도 있으면 `completed`로 기록할 수 없습니다. 검토를 마치지 못하면 `blocked` 또는 `needs_input` 상태, 미확인 사유와 구체적인 `nextAction`을 남깁니다. 실제 완료 예시는 모든 필수 기준을 `pass`로 바꾸고 각 항목에 실제 근거를 제공합니다. `running`, `interrupted`, `needs_input`, `blocked` 상태도 진행 기록이며 검증 완료가 아닙니다.

```sh
# plan.json 안의 planSha256 값을 results.json의 planSha256에 넣는다.
node "$SKILL_DIR/runtime/workrelay.cjs" verify record \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --run 'review-1' --results "$PRIVATE_DIR/results.json"
```

결과는 `$TASK.review-1.verification.json`으로 새로 저장되며 덮어쓰지 않습니다. 표준 출력으로는 상태와 건수만 돌려줍니다. 동작과 변경 범위를 나눠 몇 건이 통과했고, 실패했고, 아직 확인되지 않았는지 볼 수 있습니다. 세부 근거는 비공개 로컬 기록에서 확인합니다. 동일 실행 ID의 기록이 이미 있으면 덮어쓰지 말고 새 실행 ID를 사용합니다. 작업 ID는 처음과 같은 값을 사용하고 검증 실행 ID만 새로 지정하세요.

<a id="실패를-기존-구현-담당자에게-돌려보내기"></a>

## 검증에 실패했을 때 수정 요청하기

이 예시에서는 제출할 작업 폴더와 추가 파일을 수정할 권한이 있는지 확인하세요. `REVISION`에는 실제 커밋 SHA나 결과물 해시를 넣으세요. 수정이 허용될 때만 `ACCESS=allowed`로 지정하고, 권한이 없으면 `denied`, 사용자 판단이 필요하면 `needs_input`을 사용합니다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" feedback --intake "$RECORDS_DIR/$TASK.intake.json" \
  --run review-1 --revision "$REVISION" --access "$ACCESS"
```

처음 `repair`가 나오면 작업을 맡았던 에이전트가 `$RECORDS_DIR/$TASK.repair@1.json`에서 문제가 된 파일과 실패 이유를 확인합니다. 아직 확인하지 못한 항목은 실패로 간주하지 않습니다. 수정 후에는 그 항목까지 포함해 모든 기준을 다시 확인하고 새 실행 ID인 `review-2`로 결과를 기록하세요. 계획이나 커밋이 바뀌었다면 다시 검사해야 합니다.

[수정과 재검증 규칙](../../skills/workrelay/references/verification.ko.md#bounded-feedback)에 따라 실패가 반복되거나 자동 수정 횟수를 모두 쓰면 멈춥니다. `handoff_ready`는 PR을 열 수 있는지 확인할 단계라는 뜻입니다. 이 단계에서는 PR을 열거나 머지하지 않습니다.

## 근거 보호와 한계

- 요청 원문, 파일 경로, 전체 로그, 개인정보, 토큰이나 비밀값을 근거 필드에 넣지 마세요. PR에는 공개할 수 있는 사실만 골라 짧게 적으세요. 원본 기록 전체를 첨부하지 마세요.
- 검증 도우미 `0.2.0`은 형식 버전 필드가 없던 스킬 `0.1.0`으로 저장한 요청 기록도 읽습니다. 새 요청 기록에는 `receiptSchemaVersion: 1`이 표시됩니다. 지원하지 않는 형식이면 파일을 읽지 않습니다. 요청을 저장한 스킬과 검사 결과를 기록한 도우미의 버전은 비공개 기록에 따로 남습니다. Git 태그는 별도로 확인하세요.
- 검증 계획은 처음 저장한 요청 기록에 연결되고, 결과는 계획의 해시와 검증한 버전에 연결됩니다. 계획과 결과 파일은 만들 때 한 번만 기록합니다. 예전 `orchestrator`의 검사 결과를 연결하면 비공개 실행 기록과 출력 해시도 대조합니다. `source`에 검사 방식을 적는 것만으로는 실제 검사 여부를 확인할 수 없습니다.
- 기록 성공(종료 코드 0)은 통과 판정이 아닙니다. 차단 상태도 정상적으로 저장할 수 있습니다. 다음 단계에서는 상태가 `completed`이고 상세 기록에 남은 검증 대상이 지금 제출할 버전과 같은지 별도로 확인합니다.
- `verify record`는 입력한 결과를 저장합니다. 검사나 빌드를 실행하거나 브라우저를 열거나 GitHub에 접속하지 않습니다. `running`이 표시돼도 프로세스가 아직 실행 중이라고 단정할 수 없습니다.
- 완료를 보고하기 전에 요청한 동작과 변경 범위를 모두 확인하세요. 요청 밖 변경과 원하는 동작의 실패는 서로 다른 기준으로 기록합니다. 필수 기준에 실패·미확인이 있으면 `completed`로 제출할 수 없습니다.

[요청 기록 만들기](../portable-intake/usage.ko.md) · [PR 작업 설계](../pr-workflow/design.ko.md)
