# 완료 조건과 검증 근거 기록

[English](usage.md) | [한국어](usage.ko.md)

직접 검사할 때는 **`verify plan`으로 기준을 저장 → 검사 실행 → `verify record`로 결과 저장** 순서로 진행하세요. `supervise run`으로 시작했다면 [독립 검증 설정](../../skills/workrelay/references/supervision.ko.md)과 [`supervise status`](../task-resume/usage.ko.md#status)를 참고하세요. 중간 검사를 통과해도 모델이 종료된 뒤에 전체 기준을 다시 검증합니다.

## 준비

[요청 기록](../portable-intake/usage.ko.md)을 먼저 저장하고, [예시](../../skills/workrelay/assets/verification-criteria.example.json)를 참고해 확인할 동작과 변경 범위를 별도 JSON에 작성하세요. `RECORDS_DIR`은 요청 기록 폴더, `PRIVATE_DIR`은 기준과 결과를 보관할 비공개 폴더입니다.

```sh
TASK='document-review'
SKILL_DIR='/path/to/skills/workrelay'
node "$SKILL_DIR/runtime/workrelay.cjs" verify plan \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criteria "$PRIVATE_DIR/criteria.json" > "$PRIVATE_DIR/plan.json"
```

명령 출력의 `planSha256`을 결과 파일에 사용하세요. 프로필의 기준은 `profile-1`부터 필수 항목으로 추가됩니다.

<a id="관찰-결과-기록"></a>

## 검사 결과 저장하기

직접 검사를 실행한 뒤 `results.json`에 모든 기준을 한 번씩 넣으세요. 커밋은 `git rev-parse HEAD`로 확인합니다. Git 없이 작업했다면 결과물의 SHA-256을, 파일이 여러 개면 각 파일의 내용과 경로를 확인할 수 있는 목록을 만들고 그 목록의 해시를 사용하세요.

- `pass`에는 확인 방법과 실제 결과를 적습니다. `fail`에는 실제로 발견한 문제와 근거를 적습니다.
- 아직 확인하지 못했다면 `unverified`와 이유를 적습니다. 필수 항목이 하나라도 실패했거나 미확인이면 `completed`로 기록할 수 없습니다. 막힌 이유와 다음에 할 일은 `nextAction`에 적으세요.

<details>
<summary>결과 파일 예시</summary>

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

</details>

```sh
# plan.json 안의 planSha256 값을 results.json의 planSha256에 넣는다.
node "$SKILL_DIR/runtime/workrelay.cjs" verify record \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --run 'review-1' --results "$PRIVATE_DIR/results.json"
```

`verify record`는 입력한 결과만 저장합니다. 저장에 성공해도 검증이 통과했다는 뜻은 아닙니다. 같은 실행 ID를 덮어쓰지 말고 새 ID로 다시 기록하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" status --intake "$INTAKE" --run "$RUN"
```

`state.run=verified`는 해당 실행이 통과했다는 뜻입니다. 이후 검증에 실패했거나 기록 시각이 겹치면 `actions.handoff.status`는 `blocked`일 수 있습니다. [PR을 열 때](../pr-handoff/usage.ko.md)는 최신 기록과 실제 제출할 커밋을 다시 비교합니다.

<a id="실패를-기존-구현-담당자에게-돌려보내기"></a>

## 검증에 실패했을 때 수정 요청하기

먼저 검사가 제대로 실행됐는지 확인하세요. `REVISION`에는 확인한 커밋이나 결과물 해시를, `ACCESS`에는 수정 권한에 따라 `allowed`, `denied`, `needs_input`을 넣으세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" feedback --intake "$RECORDS_DIR/$TASK.intake.json" \
  --run review-1 --revision "$REVISION" --access "$ACCESS"
```

`repair`가 나오면 기존 담당자가 수정 기록을 읽고 문제를 고칩니다. 수정할 때마다 **모든 항목을 다시 확인**하고 새 실행 ID로 남기세요. 같은 문제가 반복되거나 자동 수정을 두 번 했으면 멈춥니다. [수정과 재검증 규칙](../../skills/workrelay/references/verification.ko.md#bounded-feedback)

<a id="원래-계획을-유지하면서-기준-개정하기"></a>

## 기존 계획을 남기고 검증 기준 바꾸기

검사가 실패했다면 기준은 유지하고 결과를 고치세요. 사용자가 원하는 결과를 바꾼 경우에만 `propose`로 비교하고, 해당 제안에 대한 명시적 승인과 승인 기록을 받아 `revise`로 적용하세요. 처음 계획과 이후 개정 기록을 그대로 보존해야 합니다. 개정 후에는 같은 커밋이어도 현재 **계획** 해시로 전체를 다시 검증하세요. [개정과 승인 절차](../../skills/workrelay/references/verification.ko.md)

<details>
<summary>기준 변경 파일 예시</summary>

`node "$SKILL_DIR/runtime/workrelay.cjs" verify current --intake "$INTAKE"`로 현재 계획을 먼저 읽으세요. 작업별 기준은 바뀐 항목을 포함해 전체를 적으세요.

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

</details>

<a id="근거-보호와-한계"></a>

## 검증 기록을 다룰 때 주의할 점

비공개 기록에는 검사 결과를 남기고, PR에는 공개할 수 있는 요약만 적으세요. 요청 원문, 파일 경로, 원본 로그, 개인정보, 토큰이나 비밀값은 근거 항목에 넣지 마세요. 계획이나 커밋이 바뀌면 이전 결과를 재사용할 수 없습니다. [상태와 기록을 확인하는 방법](../../skills/workrelay/references/verification.ko.md)

<a id="선택-사항-기존-실행기의-실행-증거-연결"></a>

<a id="기존-실행기의-검사-결과를-연결하려면"></a>

<a id="예전-orchestrator의-검사-기록을-쓰려면"></a>

<details>
<summary>예전 orchestrator의 검사 기록을 연결하는 경우</summary>

기존 도구에서 검사한 내용을 연결하려면 처음 계획을 저장하기 전에 `runnerCommand`에 저장소에 설정된 명령을 그대로 지정하세요. 이 방식은 최초 계획의 기록만 지원하므로 개정안의 필수 조건으로 쓸 수 없습니다. 테스트를 실제로 실행한 원본 기록과 출력 파일은 비공개로 보관하세요. [명령 예시와 확인 방법](../../skills/workrelay/references/verification.ko.md#근거-출처와-선택형-실행-증명) · [예전 버전과 별도 도구](../README.ko.md#previous-versions)

</details>
