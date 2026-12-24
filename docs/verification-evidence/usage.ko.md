# 완료 조건과 검증 근거 기록

[English](usage.md) | [한국어](usage.ko.md)

`verify`는 접수 기록에 검증 계획과 작업자가 관찰한 결과를 연결합니다. `plan`은 계획을 고정하고, `record`는 한 실행의 상태와 관찰을 추가합니다. **검사를 실행하거나 사실 여부를 독립 판정하지 않습니다.** 기록된 `completed`는 검증 보고서의 상태이지, PR 생성·승인·머지 완료를 뜻하지 않습니다. Git이 없는 작업 공간에서도 쓸 수 있습니다.

완료로 인정하기 전에 바인딩된 경로를 확인합니다. 레거시 복구는 [실행 참조](../../skills/workrelay/references/execution.ko.md)를 참고하세요. 특정 실행의 로컬 상태를 확인하려면:

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" status --intake "$INTAKE" --run "$RUN"
```

status는 잠금을 얻거나 명령을 실행하지 않으며 제출 체크아웃·GitHub·게시 권한을 확인하지 않습니다. `state.run=verified`는 해당 실행이 통과했다는 뜻이고, `actions.handoff.status`는 최신성까지 확인합니다. 뒤에서 검사가 실패하면 이전 실행은 여전히 `verified`여도 인계는 `blocked`입니다. 인계·병합 시에는 작업 잠금 안에서 다시 확인합니다. 같은 시각의 기록과 이전 형식에 대해서는 [검증 관찰 안내](../../skills/workrelay/references/verification.ko.md)를 참고하세요.

## 준비

- Node.js 22 이상과 Node 실행기가 포함된 WorkRelay 스킬 폴더가 필요합니다.
- 먼저 `intake --record`로 만든 접수 기록이 있어야 합니다. 검증 계획은 이 기록에 묶입니다.
- 이번 작업의 행동 기준과 범위 기준을 [예시 기준 파일](../../skills/workrelay/assets/verification-criteria.example.json)처럼 별도 JSON 파일로 준비합니다. 저장된 계획은 수정할 수 없습니다.
- 검증하려는 버전을 식별하는 실제 revision을 정합니다. Git 작업은 `git rev-parse HEAD`, Git 없는 산출물은 검증한 산출물의 콘텐츠 SHA-256(여러 파일이면 전체 산출물을 대표하는 고정 명세의 해시)을 사용할 수 있습니다. 변경되면 이전 근거를 새 버전에 적용하지 말고 다시 검증합니다.

작업 ID를 `TASK`, 스킬 디렉터리를 `SKILL_DIR`이라 할 때:

```sh
TASK='document-review'
SKILL_DIR='/path/to/skills/workrelay'
node "$SKILL_DIR/runtime/workrelay.cjs" verify plan \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criteria "$PRIVATE_DIR/criteria.json" > "$PRIVATE_DIR/plan.json"
```

`plan`은 접수 기록과 같은 `recordsDir` 아래 `$TASK.verification-plan.json`을 새로 만듭니다. 표준 출력 JSON에는 계획 파일 바이트의 SHA-256인 `planSha256`와 계획 기준이 포함됩니다. 계획 내용도 비공개로 취급하고 stdout을 공개 로그에 흘리지 마세요. 프로필의 모든 검증 항목도 `profile-1`부터 필수 행동 기준으로 자동 포함됩니다. 충돌 시 기존 계획을 덮어쓰지 않습니다.

## 원래 계획을 유지하면서 기준 개정하기

**소스 스킬 0.7.0 이상**에서 지원합니다. 기존 npm 패키지 1.1.0에는 이 명령이 없습니다. 개정한 작업에 구버전 도우미를 섞지 마세요. 단순히 검사에 실패했다면 작업을 수정하고 새 실행을 기록하세요. 사용자가 원하는 결과를 바꾼 경우에만 [개정 승인 절차](../../skills/workrelay/references/verification.ko.md)를 따르세요.

예를 들어 원래 요청은 문서 원본 보존이었지만 사용자가 각 지적에 근거 문단도 요구했다고 가정합니다. `node "$SKILL_DIR/runtime/workrelay.cjs" verify current --intake "$INTAKE"`로 현재 계획을 읽고 다음과 같이 비공개 변경 파일을 준비합니다.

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

작업별 기준은 일부 수정분이 아니라 전체 목록입니다. 프로필 기준은 고정됩니다. `propose`로 변경 전후를 비교하고, 해당 제안에 대한 명시적 승인과 결정 기록의 참조를 받아 `revise`를 실행해야 적용됩니다. 참조는 운영자의 승인 확인 기록이며 신원 인증 수단이 아닙니다. 최초 계획만 증명하는 보관 실행기 증거를 개정안의 필수 조건으로 둘 수 없습니다. 이 경우 검증을 우회하지 마세요.

최초 계획과 그 실행 기록은 원래 바이트 그대로 남습니다. `$TASK.verification-plan@N.json`마다 이전 해시·변경 내용·사유·승인을 기록하고, 비공개 `$TASK.approved-plans.sha256`에 각 개정본의 해시를 순서대로 추가합니다. 모든 기록을 함께 보존하세요. 파일 누락·번호 단절·해시 불일치 시 작업이 차단됩니다. 로그를 편집하지 말고 신뢰할 수 있는 백업에서 복구하세요. 로컬 기록 전체를 교체하는 것까지 방지하지는 않습니다.

개정 승인 후에는 같은 커밋이라도 제안 해시가 아닌 현재 **계획** 해시로 새 실행을 기록해야 합니다. 모든 기준을 다시 검증한 뒤 그 실행으로 PR을 인계합니다. 개정 승인은 목적지 변경이나 게시·병합 승인이 아닙니다.

### 선택 사항: 기존 실행기의 실행 증거 연결

기본 Codex·Claude Code 경로에 별도 실행기는 필요하지 않습니다. 직접 확인한 수동 기준은 수동 근거로 기록할 수 있습니다. 관찰하지 않은 동작을 실행한 검사인 것처럼 적지 말고, 명령의 종료 코드만으로 확인하지 않은 동작까지 통과 처리하지 않습니다.

기존 worktree 실행기의 증거를 연결하려면 계획을 고정하기 **전에** 해당 기준에 선택 필드 `runnerCommand`를 추가합니다. 해당 저장소에 설정된 검증 명령과 정확히 일치해야 합니다.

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

계획을 고정한 뒤 기존 실행기를 통해 명령을 실행합니다.

이 명령은 npm 설치기에 없는 [보존된 외부 실행기](../standalone-runner/archive.ko.md)를 선택한 경우에만 사용합니다. 원래 등록된 세션과 그 설정 파일을 사용하세요.

```sh
RUNNER="/absolute/path/to/the/archived-checkout/bin/orchestrator"
export ORCHESTRATION_CONFIG="/absolute/path/to/your/existing/orchestration.config.yml"
"$RUNNER" validate-session \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criterion unit-tests --evidence-run "validation-1" \
  "$REPO_ID" "$TASK"
```

접수 기록에 연결된 기존 worktree와 설정된 저장소 ID를 사용합니다. 실행 증명은 선택 기능이며 별도 에이전트나 새 런타임을 추가하지 않습니다. dry-run, 설정되지 않은 명령, 변경되었거나 작업 중인 체크아웃은 증거로 인정되지 않습니다. 실행기가 만든 실제 비공개 영수증과 출력 파일을 접수 기록 폴더에 보관하고, 직접 편집하거나 재구성하지 않습니다. 이후 `record` 항목에는 짧은 근거 설명과 실행 ID를 함께 기록합니다: `{"id":"unit-tests","status":"pass","evidence":"설정된 단위 테스트 명령이 종료 코드 0으로 끝났다. 연결된 비공개 캡처 참조.","source":"runner","evidenceRun":"validation-1"}`. 실행 결과가 실패했다면 캡처된 실행에 `fail`을 기록하고, 증거를 만들지 못했다면 이유와 함께 `unverified`를 기록합니다.

검증 도우미와 PR 인계는 비공개 영수증과 출력을 다시 읽어 작업·고정 계획·기준·실행 ID·체크아웃 revision·명령·종료 상태·출력 해시의 일치를 확인합니다. `evidence`는 캡처 요약이며 연결된 비공개 영수증을 대신하지 않습니다. 이 연결은 해당 로컬 파일에 보고서를 묶는 것이지, 같은 사용자나 변조된 컴퓨터로부터 보호하는 암호학적 증명은 아닙니다. 두 파일 모두 비공개로 보관하고 원시 로그나 로컬 경로를 공개하지 않습니다.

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

결과는 `$TASK.review-1.verification.json`으로 새로 저장되며 덮어쓰지 않습니다. 표준 출력은 민감한 근거를 포함하지 않는 상태·행동/범위별 통과·실패·미확인 건수만 반환합니다. 세부 근거는 비공개 로컬 기록에서 확인합니다. 동일 실행 ID의 기록이 이미 있으면 덮어쓰지 말고 새 실행 ID를 사용합니다. 이는 새 작업 ID가 아니라 동일 작업 내 새 검증 시도입니다.

## 실패를 기존 구현 담당자에게 돌려보내기

**소스 스킬 0.8.0 이상에서 지원하며 npm 1.1.0에는 없습니다.** 위 예시라면 제출할 체크아웃과 추가 파일을 수정할 권한을 확인합니다. `REVISION`에는 실제 커밋이나 산출물 해시를 넣습니다. 수정이 허용될 때만 `ACCESS=allowed`로 지정하고, 권한이 없으면 `denied`, 사용자 판단이 필요하면 `needs_input`을 사용합니다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" feedback --intake "$RECORDS_DIR/$TASK.intake.json" \
  --run review-1 --revision "$REVISION" --access "$ACCESS"
```

첫 `repair`가 나오면 기존 담당자가 `$RECORDS_DIR/$TASK.repair@1.json`에서 예상하지 않은 파일에 대한 근거를 읽습니다. 아직 확인하지 않은 지적은 실패로 취급하지 않습니다. 수정한 뒤에는 그 지적까지 포함해 모든 기준을 다시 확인하고 새 리비전으로 `review-2`를 기록합니다. 새 실행으로 다음 행동을 다시 확인합니다. 계획이나 커밋이 바뀌면 새 근거가 필요합니다. [수정·재검증 규칙](../../skills/workrelay/references/verification.ko.md#bounded-feedback)에 따라 반복 실패나 세 번째 자동 수정 시도는 중단합니다. 통과해도 `handoff_ready`까지만 진행하며, 이 단계에서 PR을 게시하거나 병합하지 않습니다.

## 근거 보호와 한계

- 요청·파일 경로, 원문 로그, 개인 정보, 토큰이나 비밀값을 근거 필드에 넣지 않습니다. 공유할 근거는 별도로 검토·축약해 공개 가능한 사실만 PR에 옮깁니다. 원시 기록 전체를 PR에 첨부하지 않습니다.
- 검증 도우미 `0.2.0`은 스키마 필드가 없던 기존 스킬 `0.1.0`의 접수 파일도 그대로 읽습니다. 새 접수 파일에는 `receiptSchemaVersion: 1`을 기록하며 알 수 없는 형식은 거부합니다. 접수 스킬 버전과 검증 도우미 버전을 비공개 기록에 구분합니다. 이 버전 표기는 Git 배포 태그가 아닙니다.
- 검증 계획은 접수 스냅샷과 연결되고, 결과는 계획 해시와 revision에 연결됩니다. 계획·결과 파일은 생성 시 한 번 기록되며 수정하지 않습니다. 실행기 증거를 쓰면 비공개 로컬 영수증과 출력 해시에도 연결합니다. `source` 레이블만으로는 실제 실행 증거가 되지 않습니다.
- 기록 성공(종료 코드 0)은 통과 판정이 아닙니다. 차단 상태도 정상적으로 저장할 수 있습니다. 다음 단계에서는 상태가 `completed`이고 상세 기록의 revision이 지금 제출할 버전과 일치하는지 별도로 확인합니다.
- 기록 도우미는 작업자의 관찰을 보존할 뿐, 검사 명령·브라우저·빌드를 실행하지 않고 GitHub 원격도 확인하지 않습니다. 별도의 선택형 실행기는 설정된 검증 명령만 실행합니다. 프로세스가 살아 있거나 조건이 계속 유효하다는 신호로 `running`을 추론하지 않습니다.
- 완료 보고 전에는 모든 필수 행동 및 범위 기준의 결과와 근거를 직접 대조합니다. 요청 밖 변경과 원하는 동작의 실패는 서로 다른 기준으로 기록합니다. 필수 기준에 실패·미확인이 있으면 `completed`로 제출할 수 없습니다.

[접수 기록 사용법](../portable-intake/usage.ko.md) · [범용 PR 작업 설계](../pr-workflow/design.md)
