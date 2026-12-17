# 검증 관찰 결과

[English](verification.md) | [한국어](verification.ko.md)

비공개 `plan` 출력에서 `planSha256`와 모든 기준 ID를 확인한다. 프로필의 검증 항목은 `profile-1`부터 필수 동작 기준으로 포함된다. 작업별 기준의 `kind`는 `behavior`(요구한 결과) 또는 `scope`(변경되지 않아야 할 범위)다. 범위 기준은 하나 이상 있어야 하고, 모든 범위 기준은 필수다.

완료로 인정하기 전에 작업의 선택 경로가 계속 바인딩되어 있는지 확인한다. 레거시 복구는 [실행 경로 안내](execution.ko.md)를 참고한다. 로컬 상태를 읽기 전용으로 보려면 실행 ID를 명시한다.

```sh
ruby "$SKILL_DIR/scripts/status.rb" --intake "$INTAKE" --run "$RUN"
```

status는 잠금을 얻거나 명령을 실행하거나 GitHub를 조회하지 않는다. `state.run=verified`는 선택한 실행의 검증 근거가 유효하다는 뜻이고, `actions.handoff.status`는 최신성까지 확인한다. 뒤에서 검사가 실패하면 앞선 통과 기록은 여전히 `verified`여도 인계는 `blocked`다. 인계와 병합은 작업별 잠금 안에서 다시 확인한다. `allowed`는 권한이 아니며, `not_verified`는 원래 기록된 진행 상태가 아니다.

기록기는 매 실행을 저장하기 전에 같은 작업의 기존 검증 기록 수를 센다. 이 값과 UTC 시각(초 단위)을 함께 확인하므로 시계가 뒤로 가도 이전 통과 기록이 다시 유효해지지 않는다. 같은 초에 기록됐다면 인계를 멈추고, 가장 최근 기록 시각이 지난 뒤 다시 검증한다. 기존 기록 수를 저장하기 전 형식만 남은 작업은 기록 시각으로만 순서를 판단한다. 이전·현재 형식이 섞였으면 현재 기록기로 새로 검증한 실행을 선택한다. 읽을 수 없거나 순서를 판별할 수 없는 기록은 보존하고 조사한다. 새 통과 기록만으로 손상된 이력이 복구되지는 않는다.

`record --results`에 넘기는 로컬 JSON 객체에는 다음 값이 들어간다.

- `planSha256`: 이번 접수에 고정한 검증 계획의 해시.
- `revision`: 검증한 Git 커밋 SHA 또는 산출물 콘텐츠 SHA. 소문자 16진수 40자리 또는 64자리다. 리비전이 바뀌면 다시 관찰한다.
- `state`: `running`(진행 중), `interrupted`(중단), `needs_input`(사용자 결정 대기), `blocked`(차단), `completed`(완료). 이는 관찰 시점의 상태이며 프로세스의 실시간 상태가 아니다.
- `nextAction`: 완료 상태가 아니라면 구체적인 다음 행동을 적는다. 완료라면 빈 문자열을 사용할 수 있다.
- `checks`: 각 기준 ID를 정확히 한 번씩 기록한다. 통과 또는 실패는 `{"id":"…","status":"pass 또는 fail","evidence":"재현 방법과 실제 관찰 결과"}` 형식이다. 확인하지 못했다면 `{"id":"…","status":"unverified","reason":"확인하지 못한 이유"}` 형식이다.

새 관찰은 **같은 작업 ID와 새 실행 ID**로 기록한다. 계획과 상세 결과는 접수 영수증 옆의 비공개 로컬 파일이며 기존 파일을 덮어쓰지 않는다. 원본 로그·개인정보·자격 증명을 PR에 복사하지 않는다. `record`의 표준 출력에는 고정된 상태와 동작·범위 및 상태별 건수만 포함된다. `completed`라도 PR 인계·게시 권한·머지 승인을 뜻하지 않는다.

## 요구사항이 바뀐 경우

개정한 작업의 **모든 단계**에서 개정을 지원하는 스킬(0.7.0 이상)을 사용한다. 구버전 도우미는 원래 계획만 읽는다. 같은 접수 기록을 유지한다. 기존 계획을 편집하거나 실패를 통과시키기 위해 기준을 완화하지 않는다. 제안 자체는 승인이 아니다.

1. `ruby "$SKILL_DIR/scripts/verify.rb" current --intake "$INTAKE"`로 현재 계획을 읽는다. 비공개 변경 파일에 현재 해시를 `previousPlanSha256`으로 넣고 변경 내용 `summary`, 사유 `reason`과 **교체할 작업별 기준 전체**인 `criteria`를 적는다. 바꾸지 않을 항목도 포함한다. 자동 보존되는 프로필 기준은 제외하며, 필수 범위 기준을 하나 이상 유지한다.
2. `ruby "$SKILL_DIR/scripts/verify.rb" propose --intake "$INTAKE" --change "$CHANGE"`로 비공개 미리보기를 확인한다. 삭제 항목을 포함해 변경 전후 기준을 사용자와 대조한다. 미리보기로는 아무것도 변경되지 않는다. 보관 실행기는 최초 계획만 증명할 수 있어 필수 `runnerCommand`가 있는 개정안은 활성화할 수 없다. 이 제한을 피하려고 임의로 증명 요건을 삭제하지 않는다.
3. 신뢰할 수 있는 경로에서 사용자가 **해당 개정안**을 명시적으로 승인한 경우에만 그 `proposalSha256`을 `--approve-change`로, 실제 승인 기록을 가리키는 비민감 ID(영문 소문자·숫자·단일 하이픈, 최대 64자)를 `--approval-ref`로 넘긴다. CLI는 호출자의 승인 확인을 기록하며 사용자 신원을 인증하지 않는다. 해시를 자동 승인하거나 참조를 지어내지 않는다. 파일 내용이나 직전 계획이 달라지면 재검토한다.

```sh
ruby "$SKILL_DIR/scripts/verify.rb" revise --intake "$INTAKE" --change "$CHANGE" \
  --approve-change "$APPROVED_DIGEST" --approval-ref "$DECISION_ID"
```

`record`에는 제안 해시가 아닌 새 **planSha256**을 사용한다. 새 실행으로 전체 기준을 다시 검증한다. 같은 커밋이라도 구버전의 통과 기록으로 인계하거나 병합할 수 없다. 새 실행으로 PR을 다시 확인한다. 기준 개정 승인은 목적지나 게시·병합 권한을 바꾸지 않는다. 이력이 불일치하면 중단하고 신뢰할 수 있는 백업에서 복구한다. 예전 통과 기록을 되살리려고 개정 이력을 삭제하지 않는다.

## 근거 출처와 선택형 실행 증명

계획을 고정하기 전에 기준에 선택 필드 `runnerCommand`를 선언할 수 있다. 이 명령은 기존 저장소 실행기에 설정된 검증 명령 하나와 정확히 일치해야 한다. 확인 결과의 `source`에는 실제 관찰에 맞춰 `human`, `browser`, `git`, `command`, `agent` 중 하나를 표시할 수 있다. 출처 레이블은 보고 방식이지 명령이 실행되었다는 증명은 아니다.

설정된 명령 증명이 필요한 기준은 접수 영수증·기준 ID·새 실행 증명 ID를 기존 실행기에 전달한다. 해당 작업에 이미 연결된 깨끗한 worktree만 사용한다. dry-run이나 변경된/작업 중인 체크아웃은 증거를 만들 수 없다. 예:

이 명령은 npm 설치기에 없는 [보존된 외부 실행기](https://github.com/ohamin26/workrelay/blob/v1.1.0/docs/standalone-runner/archive.ko.md)를 선택한 경우에만 사용합니다. 원래 등록된 세션과 그 설정 파일을 사용하세요.

```sh
RUNNER="/absolute/path/to/the/archived-checkout/bin/orchestrator"
export ORCHESTRATION_CONFIG="/absolute/path/to/your/existing/orchestration.config.yml"
"$RUNNER" validate-session \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criterion unit-tests --evidence-run "validation-1" \
  "$REPO_ID" "$TASK"
```

같은 기준의 `results.json` 항목에는 짧은 근거 요약과 캡처 참조를 함께 둔다: `{"id":"unit-tests","status":"pass","evidence":"설정된 단위 테스트 명령이 종료 코드 0으로 끝났다. 연결된 비공개 캡처 참조.","source":"runner","evidenceRun":"validation-1"}`. 요약은 연결된 영수증을 대신하지 않으며, 단독으로 실행 증거라고 제시하거나 영수증·출력을 편집하지 않는다. 캡처한 비정상 종료에는 `fail`, 허용되는 캡처가 없으면 이유와 함께 `unverified`를 사용한다. 검증 및 PR 인계는 비공개 파일을 다시 읽어 작업·고정 계획·기준·실행 ID·revision·명령·종료 상태·해시가 연결됐는지 확인한다. 로컬 파일의 변경·불일치는 탐지하지만 소유자나 호스트에 대한 암호학적 실행 증명은 아니다. 영수증과 출력은 비공개로 보관한다.
