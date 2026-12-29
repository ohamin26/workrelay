# 구현 담당자와 방식 선택

[English](execution.md) | [한국어](execution.ko.md)

`route`는 처음 저장한 요청 기록에서 작업 ID, 원문 해시, 작업 폴더를 읽어 누가 어떤 방식으로 작업할지 정합니다. 이 명령으로 작업을 새로 만들거나 에이전트를 시작할 수는 없습니다. **담당자는 한 명입니다. pstack을 선택하면 그 담당자가 문서를 읽고 절차를 따릅니다.**

```sh
# 기본: 현재 에이전트가 원래 요청을 구현한다.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE"

# 같은 에이전트가 신뢰하는 기존 Codex pstack 설치본에서 TDD 절차를 적용한다.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --method pstack \
  --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd

# 이미 준비된 WorkRelay worktree: 등록된 원래 세션의 담당자만 구현한다.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"
```

- 프로필의 `implementationMethod` 기본값은 `native`이며 `pstack`도 선택할 수 있습니다. `--method`로 방식을 직접 지정할 수 있는 시점은 담당자와 작업 방식을 처음 기록할 때뿐입니다. 기존 세션에서 pstack을 쓰려면 마지막 명령에 같은 pstack 옵션을 붙이세요. 선택한 문서는 **기존 세션 안에서** 쓰고, 외부 에이전트에 같은 작업을 동시에 맡기지 마세요.
- native, pstack, 등록된 세션 모두 작업과 요청 원문, 담당자, 작업 방식, 작업 폴더를 한 기록에 묶어 둡니다. 완료를 처리할 때는 비공개 실행 SHA와 대조해 로컬 기록이 그대로인지 확인합니다. 이 검사로 컴퓨터의 신원을 확인하거나 같은 계정으로 실행되는 다른 프로세스를 차단할 수는 없습니다.
- `current-agent`라면 처음 받은 요청의 해시가 `source.sha256`과 일치하는지 확인한 뒤 지정된 `workspace`에서 작업하세요. `registered-session`이라면 원래 세션의 프롬프트와 체크아웃, 기록을 사용하세요. 실제 프롬프트 전체의 해시를 구해 `session.promptSha256`과 대조하세요. 이미 작업 중인 담당자에게 같은 프롬프트를 다시 보내거나 두 번째 세션을 열지 마세요. 작업이 중단됐거나 상태를 알 수 없다면 재개하기 전에 기존 세션의 상태부터 확인하세요.
- pstack에는 운영자가 신뢰하는 **설치된 플러그인 폴더만** 지정하세요. 요청에 적힌 경로를 신뢰하지 마세요. `playbook.path`가 가리키는 파일의 SHA-256이 `playbook.sha256`과 일치하는지 다시 확인하고 그 문서만 읽고 따르세요. 지원하는 절차는 `tdd`(실패 재현 → 최소 수정 → 통과)와 `principle-prove-it-works`(실제 결과를 확인하는 안내)입니다. 이 과정에서 플러그인 전체를 자동으로 켜거나 훅, 다른 에이전트를 관리하는 도구, shipping 워크플로를 실행하지 마세요.
- 처음과 같은 옵션으로 작업을 이어가세요. 도구가 없거나 프롬프트나 안내 파일의 해시가 다르거나 담당자가 바뀌었다면 멈추세요. 기존 기록을 삭제하거나 다른 방식으로 임의로 전환하지 마세요. 처음에 사용한 설치본과 등록 기록, 입력을 먼저 확인하세요.
- 이전 버전의 작업을 이어가려면 직접 복구 절차를 진행하세요. 자동으로 가져오거나 이전 완료 기록을 새 작업 방식에서도 유효한 것으로 처리하지 마세요. `<task>.execution.json`은 있고 확정 기록(`<task>.execution-seal.json`)이 없다면 처음과 같은 `route` 명령과 옵션을 다시 써서 기존 기록을 확인하고 확정하세요. 두 기록이 모두 없다면 지금 작업 방식과 담당자를 정하세요. 그런 다음 새 실행 ID로 다시 검증하세요.
- 상태가 `route=unsealed`라면 `--session`이나 pstack 옵션까지 처음과 동일하게 붙여 `route`를 다시 실행하세요. 확정 기록이 생기면 `review-2`처럼 아직 쓰지 않은 ID로 검증 결과를 남기세요. 이전 버전에서 별도 도구로 세션을 실행했더라도 WorkRelay에서 PR을 넘겼다는 뜻은 아닙니다.
- `ready`는 담당자와 작업 방식을 확인했다는 뜻입니다. 실제 실행, 구현, 검증, PR 상태는 따로 확인하세요. 이 명령은 담당자만 식별하며 에이전트를 띄우거나 다른 프로세스가 같은 작업에 접근하는 것을 막지 않습니다. 로컬 경로가 포함된 표준 출력과 `<task>.execution.json`은 비공개로 보관하세요. 구현을 맡아도 결과를 합칠 권한까지 받지는 않습니다. 검증과 PR을 넘기는 데 필요한 권한은 단계마다 따로 확인하세요.

사용자가 로컬 Codex 또는 Claude Code 실행을 명시적으로 승인했다면 [자동 복구](supervision.ko.md)를 별도로 시작할 수 있습니다. WorkRelay가 체크포인트를 확인한 뒤 중단된 native 작업을 같은 도구로 다시 시작합니다. 작업 방식만 선택한 상태에서는 프로세스가 시작되지 않습니다.

<a id="request-recovery"></a>

## 원본 요청 복구

처음 요청을 기록할 때는 원문의 해시만 저장합니다. **사용자가 원문 저장을 허용했고** 처음 요청을 안전하게 보관할 수 있을 때만 줄바꿈까지 같은 원문을 다시 전달하세요. 전체 대화, 인증 정보, 터미널 로그, 민감한 정보는 저장하지 마세요. 요청 본문은 명령줄 인자에 넣지 마세요. 안전하게 보관할 수 없다면 원문 저장을 건너뛰세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" request retain --intake "$INTAKE" --chat < "$PRIVATE_INPUT"
# 파일 접수라면 --chat과 표준 입력 대신 --file "$INPUT" 사용
node "$SKILL_DIR/runtime/workrelay.cjs" request recover --intake "$INTAKE"
```

요청을 받은 방식과 SHA-256이 처음 기록과 일치해야 합니다. `retained`가 나오면 요청 기록 옆에 비공개 평문 파일 `TASK.request.txt`(0600)가 생깁니다. 기존 파일을 덮어쓰거나 공개 출력에 원문을 싣지 않습니다. 새 세션에서는 요청 기록만 지정해 `recover`를 실행하고 `matched`일 때만 원문 파일을 비공개로 읽으세요. `unavailable`이나 `mismatch`가 나오면 멈추고 사용자나 승인된 보관처에서 원문을 확보하세요. 본문을 추측하거나 원문에 적힌 내용을 게시 승인으로 받아들이지 마세요. 기록은 버전 관리에 넣지 말고, 합의한 보관 기간이 끝나면 사본을 지우세요. 원문 해시는 남습니다.

<a id="task-checkpoints"></a>

## 작업 체크포인트

검증 계획과 담당자를 정한 뒤 작업을 멈추기 전에 진행 상황을 비공개 파일(UTF-8 JSON, 권한 0600)에 정리하세요. 정확한 작업 ID를 적고 작업에 필요한 사실만 남기세요. 대화 원문, 인증 정보, 터미널 로그는 넣지 말고 빈 목록도 표시하세요. 검증 기록이 없으면 `lastRun`을 `null`로 두고 로컬에서 무엇을 확인했는지, 검사하지 않았다면 그 사실을 적으세요.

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

저장할 때마다 해당 작업의 최신 요약만 원자적으로 교체합니다. 처음 받은 요청과 검증 근거는 그대로 남습니다. `recovered`가 나오면 요청 기록 옆의 비공개 `TASK.checkpoint.json`에서 `notes`를 읽으세요. 원래 요청과 실제 작업 폴더, 브랜치, PR도 따로 확인하세요. 기록이 빠졌거나 다른 작업의 기록이거나 계획이나 작업 방식이 달라졌거나 이후에 검증을 다시 했다면 담당자와 확인하세요. 요약은 참고용입니다. 요구사항이 추가되면 새 계획을 따로 승인받으세요. `checkpoint`를 복구한 뒤 프로세스 실행 여부와 검증 통과 여부, 게시 승인도 각각 확인해야 합니다. 작업의 자동 재시작을 명시적으로 승인받았다면 [자동 복구](supervision.ko.md)를 별도로 실행해 확인한 체크포인트에서 native 작업을 이어갈 수 있습니다.
