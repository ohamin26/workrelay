# 구현 담당자와 방식 선택

[English](execution.md) | [한국어](execution.ko.md)

`route`는 저장된 요청에서 담당자와 작업 방식을 정합니다. 지금 대화 중인 에이전트 한 명이 작업하는 `native`가 기본값입니다. `ready`가 나와도 실제 작업이나 검증이 끝났다는 뜻은 아닙니다. 검증과 PR을 넘길 권한은 각 단계에서 확인하세요.

```sh
# 기본: 현재 에이전트가 원래 요청을 구현한다.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE"

# 같은 에이전트가 신뢰하는 기존 Codex pstack 설치본에서 TDD 절차를 적용한다.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --method pstack \
  --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd

# 이미 준비된 WorkRelay worktree: 등록된 원래 세션의 담당자만 구현한다.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"
```

방식은 처음에만 `--method`로 바꿀 수 있습니다. 다시 시작할 때는 처음과 같은 옵션을 쓰세요. 원문, 담당자, 프롬프트, 도구가 기록과 다르면 멈추고 확인하세요. 기존 기록을 지우거나 다른 방식으로 임의로 전환하지 마세요. 로컬 경로가 담긴 출력과 `<task>.execution.json`은 비공개로 보관하세요.

<details>
<summary>pstack이나 기존 세션을 쓰는 경우</summary>

- `current-agent`라면 원문 해시를 `source.sha256`과 대조하고 지정된 `workspace`에서 작업하세요.
- `registered-session`이라면 원래 세션의 프롬프트, 체크아웃, 기록을 사용하세요. 프롬프트 전체의 해시가 `session.promptSha256`과 일치해야 합니다. 기존 상태를 확인하기 전에는 새 세션을 열거나 프롬프트를 다시 보내지 마세요.
- pstack은 운영자가 신뢰하는 기존 설치본만 사용하세요. `playbook.path`의 SHA-256을 `playbook.sha256`과 대조하고 해당 문서만 따르세요. `tdd`와 `principle-prove-it-works`를 지원합니다. 등록된 세션 안에서 같은 옵션을 쓰고, 플러그인 전체나 훅, 다른 에이전트 또는 shipping 워크플로를 띄우지 마세요.

WorkRelay는 같은 작업, 원문, 담당자, 방식, 폴더가 연결된 기록을 비공개 실행 SHA로 확인합니다. 이 검사는 로컬 기록의 일치 여부만 봅니다. 컴퓨터의 신원을 증명하거나 같은 계정의 다른 프로세스를 차단하지는 않습니다.

</details>

<details>
<summary>이전 버전에서 작업 기록을 가져오는 경우</summary>

`<task>.execution.json`만 있고 확정 기록(`<task>.execution-seal.json`)이 빠졌거나 `route=unsealed`라면 처음과 같은 `route` 명령을 실행하세요. `--session`이나 pstack 옵션도 그대로 쓰세요. 두 기록이 모두 없다면 이번에 담당자와 방식을 정하세요. 이전 완료 기록은 이어 쓰지 말고 `review-2`처럼 쓰지 않은 ID로 검증하세요. 예전 별도 도구에서 세션을 실행한 기록만으로 WorkRelay의 PR 제출이 끝난 것으로 처리하지 마세요.

</details>

로컬 Codex나 Claude Code 실행을 명시적으로 승인받았다면 설정을 마친 뒤 [자동 복구](supervision.ko.md)를 따로 시작할 수 있습니다.

<a id="request-recovery"></a>

## 원본 요청 복구

기본값은 원문 해시만 저장합니다. **사용자가 허용하고 안전하게 보관할 수 있는 요청만** 줄바꿈까지 원본 그대로 넘기세요. 대화 전체, 인증 정보, 민감한 정보, 터미널 로그는 저장하지 마세요. 요청 본문은 명령줄 인자로 넘기지 마세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" request retain --intake "$INTAKE" --chat < "$PRIVATE_INPUT"
# 파일 접수라면 --chat과 표준 입력 대신 --file "$INPUT" 사용
node "$SKILL_DIR/runtime/workrelay.cjs" request recover --intake "$INTAKE"
```

요청 방식과 SHA-256이 일치해 `retained`가 나오면 요청 기록 옆에 비공개 평문 `TASK.request.txt`(0600)가 새로 생깁니다. 기존 파일은 덮어쓰지 않습니다. 새 세션에서 `matched`일 때만 원문 파일을 비공개로 읽으세요. `unavailable` 또는 `mismatch`이면 멈추고 사용자나 승인받은 보관처에서 원문을 다시 받으세요. 내용은 추측하지 말고 게시 승인과 별도로 확인하세요. 기록은 버전 관리 밖에 두고 보관 기간이 끝나면 사본을 지우세요. 해시는 남습니다.

<a id="task-checkpoints"></a>

## 작업 체크포인트

멈추기 전 진행 상황을 비공개 파일(UTF-8 JSON, 권한 0600)에 저장하세요. 작업 ID를 정확히 적고 빈 목록도 표시하세요. 대화 원문, 인증 정보, 터미널 로그는 넣지 마세요. 검증 전이라면 `lastRun`에는 `null`을 넣고 `lastCheck`에 확인한 내용이나 검사하지 않았다는 사실을 적으세요.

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

복구 결과가 `recovered`라면 접수 기록 옆의 비공개 `TASK.checkpoint.json`에서 `notes`를 읽으세요. 원래 요청, 작업 폴더, 브랜치, PR을 확인하세요. 기록이 없거나 다른 작업의 기록이거나 계획·담당 방식·검증 결과가 달라졌다면 담당자와 먼저 확인하세요. 체크포인트는 최신 요약만 바꿉니다. 추가 요구사항의 승인, 실제 작업 재시작, 검증 통과, 게시 승인은 각 단계에서 따로 확인하세요.
