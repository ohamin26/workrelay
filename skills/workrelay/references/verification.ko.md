# 검증 관찰 결과

[English](verification.md) | [한국어](verification.ko.md)

비공개 `plan` 출력에서 `planSha256`와 모든 기준 ID를 확인한다. 프로필의 검증 항목은 `profile-1`부터 필수 동작 기준으로 포함된다. 작업별 기준의 `kind`는 `behavior`(요구한 결과) 또는 `scope`(변경되지 않아야 할 범위)다. 범위 기준은 하나 이상 있어야 하고, 모든 범위 기준은 필수다.

완료로 인정하기 전에 작업의 선택 경로가 계속 바인딩되어 있는지 확인한다. 레거시 복구는 [실행 경로 안내](execution.ko.md)를 참고한다. 로컬 상태를 읽기 전용으로 보려면 실행 ID를 명시한다.

```sh
ruby "$SKILL_DIR/scripts/status.rb" --intake "$INTAKE" --run "$RUN"
```

status는 하위 프로세스 실행·기록 변경·게시를 하지 않는다. 제출 체크아웃, GitHub, 게시 권한은 확인하지 않는다. `state.run=not_verified`는 선택한 기록이 PR 인계를 뒷받침할 수 없다는 뜻이지, 검증 실행에 원래 기록된 상태가 아니다. `allowed`도 로컬 사전 조건만 뜻하며 권한 부여가 아니다.

`record --results`에 넘기는 로컬 JSON 객체에는 다음 값이 들어간다.

- `planSha256`: 이번 접수에 고정한 검증 계획의 해시.
- `revision`: 검증한 Git 커밋 SHA 또는 산출물 콘텐츠 SHA. 소문자 16진수 40자리 또는 64자리다. 리비전이 바뀌면 다시 관찰한다.
- `state`: `running`(진행 중), `interrupted`(중단), `needs_input`(사용자 결정 대기), `blocked`(차단), `completed`(완료). 이는 관찰 시점의 상태이며 프로세스의 실시간 상태가 아니다.
- `nextAction`: 완료 상태가 아니라면 구체적인 다음 행동을 적는다. 완료라면 빈 문자열을 사용할 수 있다.
- `checks`: 각 기준 ID를 정확히 한 번씩 기록한다. 통과 또는 실패는 `{"id":"…","status":"pass 또는 fail","evidence":"재현 방법과 실제 관찰 결과"}` 형식이다. 확인하지 못했다면 `{"id":"…","status":"unverified","reason":"확인하지 못한 이유"}` 형식이다.

새 관찰은 **같은 작업 ID와 새 실행 ID**로 기록한다. 계획과 상세 결과는 접수 영수증 옆의 비공개 로컬 파일이며 기존 파일을 덮어쓰지 않는다. 원본 로그·개인정보·자격 증명을 PR에 복사하지 않는다. `record`의 표준 출력에는 고정된 상태와 동작·범위 및 상태별 건수만 포함된다. `completed`라도 PR 인계·게시 권한·머지 승인을 뜻하지 않는다.

## 근거 출처와 선택형 실행 증명

계획을 고정하기 전에 기준에 선택 필드 `runnerCommand`를 선언할 수 있다. 이 명령은 기존 저장소 실행기에 설정된 검증 명령 하나와 정확히 일치해야 한다. 확인 결과의 `source`에는 실제 관찰에 맞춰 `human`, `browser`, `git`, `command`, `agent` 중 하나를 표시할 수 있다. 출처 레이블은 보고 방식이지 명령이 실행되었다는 증명은 아니다.

설정된 명령 증명이 필요한 기준은 접수 영수증·기준 ID·새 실행 증명 ID를 기존 실행기에 전달한다. 해당 작업에 이미 연결된 깨끗한 worktree만 사용한다. dry-run이나 변경된/작업 중인 체크아웃은 증거를 만들 수 없다. 예:

```sh
RUNNER_DIR="/path/to/the-existing-orchestrator/orchestration"
"$RUNNER_DIR/validate-session.sh" \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criterion unit-tests --evidence-run "validation-1" \
  "$REPO_ID" "$TASK"
```

같은 기준의 `results.json` 항목에는 짧은 근거 요약과 캡처 참조를 함께 둔다: `{"id":"unit-tests","status":"pass","evidence":"설정된 단위 테스트 명령이 종료 코드 0으로 끝났다. 연결된 비공개 캡처 참조.","source":"runner","evidenceRun":"validation-1"}`. 요약은 연결된 영수증을 대신하지 않으며, 단독으로 실행 증거라고 제시하거나 영수증·출력을 편집하지 않는다. 캡처한 비정상 종료에는 `fail`, 허용되는 캡처가 없으면 이유와 함께 `unverified`를 사용한다. 검증 및 PR 인계는 비공개 파일을 다시 읽어 작업·고정 계획·기준·실행 ID·revision·명령·종료 상태·해시가 연결됐는지 확인한다. 로컬 파일의 변경·불일치는 탐지하지만 소유자나 호스트에 대한 암호학적 실행 증명은 아니다. 영수증과 출력은 비공개로 보관한다.
