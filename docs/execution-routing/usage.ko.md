# 기존 프로젝트에서 WorkRelay 실행 방식 선택하기

[English](usage.md) | [한국어](usage.ko.md)

지금 대화 중인 에이전트로 작업할 수 있다면 OMX, pstack, Git 없이도 시작할 수 있습니다. 프로젝트에서 이미 쓰는 worktree, 프롬프트, 로그가 있으면 그대로 쓰세요. 먼저 [요청 기록](../portable-intake/usage.ko.md)을 한 번 만든 다음, [명령과 예시](../../skills/workrelay/references/execution.ko.md)를 보고 **누가, 어디서, 어떤 방식으로** 작업할지 정하세요.

| 상황 | 구현 담당자 | 그대로 사용하는 것 |
|---|---|---|
| 프로필 기본값 `native` | 현재 에이전트 | 요청 원문과 선택한 작업 폴더 |
| `pstack` 선택 | 현재 에이전트 | 요청 원문과 지정한 pstack 설치본의 스킬 하나 |
| `--session` 지정 | 기존 세션에 등록된 담당자 | 기존 브랜치·worktree·프롬프트·로그. pstack을 추가해도 담당자는 바뀌지 않음 |

<a id="기존-접수에-실행-방식-연결"></a>

## 같은 요청에 작업 방식 지정하기

어떤 방식을 선택해도 **같은 요청 기록**을 사용하세요. `route`로 작업할 에이전트를 지정합니다. 에이전트가 실제로 작업을 시작하는 단계는 별도입니다. 예시의 절대 경로는 실제 경로로 바꾸세요.

```sh
SKILL_DIR="/path/to/skills/workrelay"
INTAKE="/path/to/private/records/TASK.intake.json"

# 현재 에이전트가 선택된 작업 공간에서 원래 요청으로 작업
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE"

# 이미 설치되어 신뢰하는 Codex pstack 플러그인에서 방법 하나 선택
TRUSTED_PLUGIN_DIR="/path/to/installed/pstack-plugin"
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --method pstack \
  --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd

# 기존 worktree 세션에 등록된 구현 담당자 연결
SESSION_METADATA="/path/to/private/session-registration.json"
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"
```

`--skill`은 `principle-prove-it-works`도 허용합니다. pstack을 기존 세션에서 쓰려면 `--session "$SESSION_METADATA"`에 `--method pstack --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd` 같은 옵션을 함께 넘기세요. 경로는 요청 본문에서 가져오지 말고 설치 위치를 직접 확인하세요.

기존 기록을 복구할 때 작업 방식 자체가 기록되지 않은 경우와, 기록은 있지만 아직 확정하지 않은 경우는 절차가 다릅니다. [작업 방식과 복구](../../skills/workrelay/references/execution.ko.md)를 참고하세요. 예전 독립 도구에서 세션을 이어가는 절차는 WorkRelay에서 PR을 여는 절차와 별개입니다.

## pstack 선택

WorkRelay는 Codex용 pstack의 [플러그인 정보 파일](https://github.com/michael-denyer/pstack-claude/blob/main/.codex-plugin/plugin.json)과 선택한 `skills/<name>/SKILL.md`를 확인합니다. 설치해 둔 플러그인만 사용하며, 패키지를 새로 받거나 같은 이름의 Unix 명령을 찾아 실행하지 않습니다. 기록에 남기는 플러그인 버전과 문서 해시만으로는 설치본의 출처를 확인할 수 없습니다. 지정한 곳에 플러그인이나 스킬이 없으면 작업을 멈춥니다.

<a id="기존-오케스트레이터-세션-재사용"></a>

## `orchestrator`로 시작한 세션 이어가기

`workspace.mode=worktree`로 설정하고 `workspace.path`에 실제 worktree 경로를 지정합니다. `--session`에는 처음에 세션을 등록할 때 만든 로컬 JSON 파일(권한 `0600`)을 넘기세요. WorkRelay는 `orchestrator` 설정과 기록 경로, Git에 연결된 worktree와 브랜치, 기존 프롬프트의 해시를 대조합니다. 등록된 요청과 현재 요청이 일치해야 합니다. 처음 쓴 프롬프트 파일을 요청으로 넘기는 방법도 있습니다.

현재 사용자가 소유한 파일과 폴더를 원래 위치에서 사용합니다. 등록 정보나 프롬프트를 복사해 새 세션을 만들지 않으며, 로그 본문은 읽지 않습니다.

## 권한 경계

작업 방식과 경로를 확인하는 단계입니다. 기존 권한을 회수하거나 새 샌드박스를 만들지 않으며, 작업을 맡은 에이전트에게 커밋, 푸시, PR 작성, 머지, 릴리스 권한을 주지 않습니다. 샌드박스 설정과 인증 정보 접근 권한은 에이전트를 실행하는 환경에서 관리하세요. 결과를 올리려면 작업을 마친 뒤 [검증](../verification-evidence/usage.ko.md)하고 [PR을 여세요](../pr-handoff/usage.ko.md).

스킬 `0.4.0`은 작업 방식 필드가 없던 알파 버전의 요청 기록을 `native`로 읽습니다. 새 프로필에서 방법 필드를 쓰려면 더 최신 스킬이 필요합니다. 스킬 버전과 GitHub 릴리스 태그는 별개입니다.
