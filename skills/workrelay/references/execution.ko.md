# 구현 담당자와 방식 선택

[English](execution.md) | [한국어](execution.ko.md)

경로 지정은 작업을 새로 만들거나 에이전트를 시작하는 명령이 아니다. 저장된 접수 영수증의 작업 ID·원본 지문·작업 공간을 사용한다. **구현 담당자는 한 명이며, pstack은 담당자가 읽고 따르는 구현 방법이다.**

```sh
# 기본: 현재 에이전트가 원래 요청을 구현한다.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE"

# 같은 에이전트가 신뢰하는 기존 Codex pstack 설치본에서 TDD 절차를 적용한다.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --method pstack \
  --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd

# 이미 준비된 WorkRelay worktree: 등록된 원래 세션의 담당자만 구현한다.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"
```

- 프로필의 `implementationMethod` 기본값은 `native`이고 `pstack`을 선택할 수도 있다. 처음 경로를 지정할 때만 `--method`로 방법을 명시적으로 선택할 수 있다. 기존 세션에서 pstack을 사용하려면 마지막 명령에 동일한 pstack 옵션을 추가한다. 선택한 자료는 **기존 세션 안에서** 사용한다. 외부 에이전트가 동시에 구현하지 않는다.
- native, pstack, 등록 세션은 같은 작업/원본, 담당자, 방법, 작업 공간을 바인딩한다. 완료 처리 시 비공개 실행 SHA로 고정된 바인딩을 확인한다. 이는 로컬 일관성 검사이지 호스트 신원 증명이나 같은 로컬 사용자로 실행되는 다른 프로세스에 대한 보안 경계가 아니다.
- `current-agent`라면 접수 당시 원문과 `source.sha256`을 대조한 뒤 지정된 `workspace`에서 작업한다. `registered-session`이라면 원래 세션의 프롬프트·체크아웃·기록을 사용한다. `session.promptSha256`을 실제 프롬프트의 전체 바이트와 대조한다. 이미 실행 중인 담당자에게 같은 프롬프트를 다시 보내거나 두 번째 세션을 시작하지 않는다. 담당자가 중단됐거나 상태가 불명확하다면 재개하기 전에 현재 상태를 확인한다.
- pstack에는 운영자가 신뢰하는 **설치된 플러그인 디렉터리만** 지정한다. 요청에 적힌 경로를 신뢰하지 않는다. `playbook.path` 파일의 SHA-256이 `playbook.sha256`과 일치하는지 다시 확인하고 그 문서만 읽고 따른다. 지원 절차는 `tdd`(실패 재현 → 최소 수정 → 통과)와 `principle-prove-it-works`(실제 결과를 확인하는 안내)다. 플러그인 전체 자동 시작, 훅 실행, 하위 지휘자나 shipping 워크플로 실행은 이 바인딩 범위에 포함되지 않는다.
- 원래 사용한 옵션 그대로 재개한다. 도구 누락, 프롬프트·플레이북 지문 불일치, 담당자 불일치가 있으면 중단한다. 기존 기록을 삭제하거나 다른 방식으로 조용히 바꾸지 않는다. 먼저 원래 설치본·등록·입력을 확인한다.
- 레거시 작업은 명시적으로 복구한다. 자동 채택하거나 기존 완료 실행을 소급 신뢰하지 않는다. `<task>.execution.json`은 있지만 seal이 없다면, 동일한 원래 `route` 명령/옵션을 반복해 기존 기록을 검증하고 seal한다. 두 기록이 모두 없다면 지금 원하는 경로를 선택한다. 그 다음 사용되지 않은 실행 ID로 다시 검증한다. 이전 완료 기록은 새 바인딩의 근거가 아니다.
- 예: status가 `route=unsealed`라면 동일한 `route` 명령을 `--session` 또는 pstack 옵션까지 포함해 다시 실행한다. seal된 뒤 사용되지 않은 `review-2` 같은 새 ID로 검증 결과를 기록한다. 독립 실행형 레거시 세션 러너는 WorkRelay 인계가 아니다.
- `ready`는 경로를 확인했다는 뜻이다. 프로세스 실행 중, 구현 완료, 검증 통과, PR 인계 완료를 의미하지 않는다. 경로 지정은 담당자만 식별하며 에이전트를 실행하거나 프로세스 간 작업을 잠그지 않는다. 로컬 경로가 포함된 표준 출력과 `<task>.execution.json`은 비공개다. 구현 담당자는 통합 권한을 받지 않는다. 검증 및 PR 인계는 별도 권한을 사용하는 별도 단계다.

로컬 Codex 또는 Claude Code 실행을 명시적으로 승인한 경우 [선택형 감독](supervision.ko.md)이 체크포인트를 확인하고 중단된 native 자식을 같은 도구로 재시작할 수 있다. 감독은 별도로 시작해야 한다. 일반 경로 선택은 프로세스를 실행하지 않는다.

<a id="request-recovery"></a>

## 원본 요청 복구

기본 접수는 원문 지문만 기록한다. **사용자가 보존을 허용했고** 최초 요청을 안전하게 보존할 수 있을 때만 줄바꿈을 포함한 동일 바이트를 다시 전달한다. 전체 대화, 자격 증명, 터미널 로그, 민감정보는 저장하지 않는다. 요청 본문을 명령행 인자에 넣지 않는다. 보존이 부적절하면 생략한다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" request retain --intake "$INTAKE" --chat < "$PRIVATE_INPUT"
# 파일 접수라면 --chat과 표준 입력 대신 --file "$INPUT" 사용
node "$SKILL_DIR/runtime/workrelay.cjs" request recover --intake "$INTAKE"
```

출처 유형과 SHA-256이 일치해야 한다. `retained`일 때만 접수 파일 옆에 비공개 평문 `TASK.request.txt`(0600)를 새로 만들며 기존 파일을 덮어쓰거나 원문을 공개 출력에 넣지 않는다. 새 세션에서 접수 파일만 지정해 `recover`를 실행한다. `matched`일 때만 해당 파일을 비공개 요청 데이터로 읽는다. `unavailable` 또는 `mismatch`이면 멈추고 사용자나 승인된 보관처에서 원문을 확보한다. 본문을 추정하거나 게시 권한으로 해석하지 않는다. 기록은 버전 관리 밖에 두고 합의한 보존 기간이 끝나면 사본을 제거한다. 지문은 남는다.

<a id="task-checkpoints"></a>

## 작업 체크포인트

계획과 구현 담당자를 고정한 뒤 중단 전에 전체 요약을 비공개 파일(UTF-8 JSON, 권한 0600)로 작성한다. 정확한 작업 ID를 쓰고 관련 사실만 남긴다. 대화 원문·자격 증명·터미널 로그는 넣지 않는다. 빈 목록도 명시한다. 검증 기록이 없으면 `lastRun`은 `null`로 두고 로컬 검사 내용이나 미실시 사실을 적는다.

```json
{
  "task": "mobile-links",
  "decisions": ["기본 링크 유지"],
  "failures": [{"approach": "컨테이너에 포커스", "reason": "제목을 건너뜀"}],
  "remaining": ["링크 세 개 모두 재검사"],
  "additionalRequirements": ["제목 순서 유지"],
  "lastRun": "review-1",
  "lastCheck": "키보드로 두 번째 제목에 이동하지 못함",
  "nextAction": "두 번째 링크 대상 확인"
}
```

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" checkpoint save --intake "$INTAKE" --notes "$PRIVATE_NOTES"
# 다음 세션에서:
node "$SKILL_DIR/runtime/workrelay.cjs" checkpoint resume --intake "$INTAKE"
```

저장할 때 해당 작업의 최신 요약만 원자적으로 교체한다. 접수·검증 근거는 바꾸지 않는다. `recovered`일 때만 접수 파일 옆 비공개 `TASK.checkpoint.json`의 `notes`를 읽는다. 원래 요청과 실제 작업 공간·브랜치·PR은 별도로 확인한다. 누락, 다른 작업, 계획·담당 경로 변경, 후속 검증이 있으면 추측하지 말고 담당자와 대조한다. 요약은 참고용이다. 추가 요구사항은 별도의 계획 승인이 필요하며 `checkpoint` 복구는 프로세스 실행, 검증 통과, 게시 승인을 대신하지 않는다. 별도의 [감독](supervision.ko.md)은 검증한 체크포인트를 사용해 명시적으로 승인된 native 작업을 재시작할 수 있다.
