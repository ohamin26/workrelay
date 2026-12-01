# 완료 조건과 검증 근거 기록

[English](usage.md) | [한국어](usage.ko.md)

`skills/workrelay/scripts/verify.rb`는 접수 기록에 검증 계획과 작업자가 관찰한 결과를 연결합니다. `plan`은 계획을 고정하고, `record`는 한 실행의 상태와 관찰을 추가합니다. **검사를 실행하거나 사실 여부를 독립 판정하지 않습니다.** 기록된 `completed`는 검증 보고서의 상태이지, PR 생성·승인·머지 완료를 뜻하지 않습니다. Git이 없는 작업 공간에서도 쓸 수 있습니다.

## 준비

- Ruby 표준 라이브러리와 WorkRelay 스킬 폴더가 필요합니다.
- 먼저 `intake.rb --record`로 만든 접수 기록이 있어야 합니다. 검증 계획은 이 기록에 묶입니다.
- 이번 작업의 행동 기준과 범위 기준을 [예시 기준 파일](../../skills/workrelay/assets/verification-criteria.example.json)처럼 별도 JSON 파일로 준비합니다. 저장된 계획은 수정할 수 없습니다.
- 검증하려는 버전을 식별하는 실제 revision을 정합니다. Git 작업은 `git rev-parse HEAD`, Git 없는 산출물은 검증한 산출물의 콘텐츠 SHA-256(여러 파일이면 전체 산출물을 대표하는 고정 명세의 해시)을 사용할 수 있습니다. 변경되면 이전 근거를 새 버전에 적용하지 말고 다시 검증합니다.

작업 ID를 `TASK`, 스킬 디렉터리를 `SKILL_DIR`이라 할 때:

```sh
TASK='document-review'
SKILL_DIR='/path/to/skills/workrelay'
ruby "$SKILL_DIR/scripts/verify.rb" plan \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criteria "$PRIVATE_DIR/criteria.json" > "$PRIVATE_DIR/plan.json"
```

`plan`은 접수 기록과 같은 `recordsDir` 아래 `$TASK.verification-plan.json`을 새로 만듭니다. 표준 출력 JSON에는 계획 파일 바이트의 SHA-256인 `planSha256`와 계획 기준이 포함됩니다. 계획 내용도 비공개로 취급하고 stdout을 공개 로그에 흘리지 마세요. 프로필의 모든 검증 항목도 `profile-1`부터 필수 행동 기준으로 자동 포함됩니다. 충돌 시 기존 계획을 덮어쓰지 않습니다.

## 관찰 결과 기록

`results.json`은 고정 계획과 같은 모든 기준을 각각 한 번 포함해야 합니다. 관찰되지 않은 조건은 실패라고 추측하지 말고 `unverified`와 사유를 씁니다. 실패는 실제로 확인한 반대 결과와 근거를, 통과는 재현 가능한 방법과 관찰 결과를 기록합니다.

```json
{
  "planSha256": "<plan.json의 planSha256>",
  "revision": "<검증 대상의 실제 40/64자리 소문자 hex revision>",
  "state": "blocked",
  "nextAction": "요청 범위 밖 변경을 검토하고 원인과 수정 여부를 결정한다.",
  "checks": [
    { "id": "profile-1", "status": "unverified", "reason": "문서 검토 프로필은 원본 보존과 문단 대조를 함께 요구한다. 현재 원본 보존만 확인했다." },
    { "id": "original-retained", "status": "pass", "evidence": "검토 전후 원본을 비교해 바이트가 동일했다." },
    { "id": "findings-grounded", "status": "unverified", "reason": "최종 보고서의 각 지적을 원문 문단과 대조하지 못했다." },
    { "id": "scope-no-extra-change", "status": "fail", "evidence": "요청하지 않은 임시 파일 하나가 결과물에 포함됐다." }
  ]
}
```

예시에서 `fail`은 diff를 확인해 요청 밖 파일을 **실제로 발견**한 경우입니다. `unverified`는 원문 문단을 아직 대조하지 못해 결과를 **모르는** 경우입니다. 둘은 별개이며, 필수 항목에 둘 중 하나라도 있으면 `completed`로 기록할 수 없습니다. 검토를 마치지 못하면 `blocked` 또는 `needs_input` 상태, 미확인 사유와 구체적인 `nextAction`을 남깁니다. 실제 완료 예시는 모든 필수 기준을 `pass`로 바꾸고 각 항목에 실제 근거를 제공합니다. `running`, `interrupted`, `needs_input`, `blocked` 상태도 진행 기록이며 검증 완료가 아닙니다.

```sh
# plan.json 안의 planSha256 값을 results.json의 planSha256에 넣는다.
ruby "$SKILL_DIR/scripts/verify.rb" record \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --run 'review-1' --results "$PRIVATE_DIR/results.json"
```

결과는 `$TASK.review-1.verification.json`으로 새로 저장되며 덮어쓰지 않습니다. 표준 출력은 민감한 근거를 포함하지 않는 상태·행동/범위별 통과·실패·미확인 건수만 반환합니다. 세부 근거는 비공개 로컬 기록에서 확인합니다. 동일 실행 ID의 기록이 이미 있으면 덮어쓰지 말고 새 실행 ID를 사용합니다. 이는 새 작업 ID가 아니라 동일 작업 내 새 검증 시도입니다.

## 근거 보호와 한계

- 요청·파일 경로, 원문 로그, 개인 정보, 토큰이나 비밀값을 근거 필드에 넣지 않습니다. 공유할 근거는 별도로 검토·축약해 공개 가능한 사실만 PR에 옮깁니다. 원시 기록 전체를 PR에 첨부하지 않습니다.
- 검증 도우미 `0.2.0`은 스키마 필드가 없던 기존 스킬 `0.1.0`의 접수 파일도 그대로 읽습니다. 새 접수 파일에는 `receiptSchemaVersion: 1`을 기록하며 알 수 없는 형식은 거부합니다. 접수 스킬 버전과 검증 도우미 버전을 비공개 기록에 구분합니다. 이 버전 표기는 Git 배포 태그가 아닙니다.
- 검증 계획은 접수 스냅샷과 연결되고, 결과는 계획 해시와 revision에 연결됩니다. 계획·결과 파일은 생성 시 한 번 기록되며 수정하지 않습니다.
- 기록 성공(종료 코드 0)은 통과 판정이 아닙니다. 차단 상태도 정상적으로 저장할 수 있습니다. 다음 단계에서는 상태가 `completed`이고 상세 기록의 revision이 지금 제출할 버전과 일치하는지 별도로 확인합니다.
- 기록은 작업자가 관찰한 상태를 보존할 뿐, 검사 명령·브라우저·빌드를 실행하지 않고 GitHub 원격을 확인하지도 않습니다. 프로세스가 살아 있거나 조건이 계속 유효하다는 신호로 `running`을 추론하지 않습니다.
- 완료 보고 전에는 모든 필수 행동 및 범위 기준의 결과와 근거를 직접 대조합니다. 요청 밖 변경과 원하는 동작의 실패는 서로 다른 기준으로 기록합니다. 필수 기준에 실패·미확인이 있으면 `completed`로 제출할 수 없습니다.

[접수 기록 사용법](../portable-intake/usage.ko.md) · [범용 PR 작업 설계](../pr-workflow/design.md)
