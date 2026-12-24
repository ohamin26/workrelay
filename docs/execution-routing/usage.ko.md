# 기존 프로젝트에서 WorkRelay 실행 방식 선택하기

[English](usage.md) | [한국어](usage.ko.md)

기본 에이전트로 충분한 작업이라면 OMX·pstack·Git 없이 시작할 수 있습니다. 프로젝트에서 이미 쓰는 worktree·프롬프트·로그가 있다면 그 구성을 그대로 둡니다. 먼저 [접수 기록](../portable-intake/usage.ko.md)을 한 번 만들고, [배포 스킬의 실행 경로 명령과 예시](../../skills/workrelay/references/execution.ko.md)에 따라 **누가, 어디서, 어떤 방식으로** 작업할지 정합니다.

| 상황 | 구현 담당자 | 그대로 사용하는 것 |
|---|---|---|
| 프로필 기본값 `native` | 현재 에이전트 | 접수 원본과 선택한 작업 공간 |
| `pstack` 선택 | 현재 에이전트 | 같은 접수 원본과 선택한 설치본의 스킬 하나 |
| `--session` 지정 | 기존 세션에 등록된 담당자 | 기존 브랜치·worktree·프롬프트·로그. pstack을 추가해도 담당자는 바뀌지 않음 |

## 기존 접수에 실행 방식 연결

모든 방식에서 **같은 접수 기록**을 사용합니다. `route`는 구현 담당자를 연결할 뿐 에이전트를 실행하지 않습니다. 예시 절대 경로를 실제 경로로 바꾸세요.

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

`--skill`은 `principle-prove-it-works`도 허용합니다. pstack을 기존 세션에서 쓰려면 `--session "$SESSION_METADATA"`와 같은 `--method pstack --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd` 옵션을 함께 전달합니다. 접수 본문에 적힌 경로를 신뢰하지 마세요. 연결만 확인하며 담당자를 시작하거나 지휘하지 않습니다.

바인딩 및 레거시 복구(기존 미봉인 경로와 경로 기록이 없는 경우의 차이)는 [실행 참조](../../skills/workrelay/references/execution.ko.md)를 참고하세요. 독립 실행형 레거시 세션 러너는 WorkRelay 인계가 아닙니다.

## pstack 선택

현재 어댑터는 Codex용 pstack 포트의 [플러그인 명세](https://github.com/michael-denyer/pstack-claude/blob/main/.codex-plugin/plugin.json)와 선택한 `skills/<name>/SKILL.md`를 확인합니다. 같은 이름의 Unix 실행 파일을 찾거나 패키지를 설치하지 않습니다. 플러그인 버전과 선택 문서의 해시를 기록하지만, 이는 설치본 출처에 대한 **서명 검증이 아닙니다**. 지정한 설치 경로나 스킬이 없으면 다른 방식으로 대체하지 않고 실패합니다.

## 기존 오케스트레이터 세션 재사용

`workspace.mode=worktree`로 설정하고 `workspace.path`에 실제 worktree 경로를 지정합니다. 기존 실행기의 원본 로컬 등록 JSON(권한 `0600`)을 `--session`에 전달합니다. WorkRelay는 실행기 설정과 기록 경로, Git 연결 worktree·브랜치, 기존 프롬프트의 요청 지문을 대조합니다. 실행기에 등록된 요청이 일치하거나 원래 프롬프트 파일 자체를 접수 입력으로 사용해야 합니다.

기존 사용자 소유 파일·디렉터리를 제자리에서 사용합니다. 새 세션처럼 보이도록 등록 정보나 프롬프트를 복사하지 않고 로그 본문도 읽지 않습니다.

## 권한 경계

이 경로는 준비된 경로를 확인할 뿐, 기존 호스트 권한을 회수하거나 새 샌드박스를 만들지 않습니다. 구현 담당자에게 커밋·푸시·PR·머지·릴리스 권한을 부여하지 않습니다. 샌드박스와 인증정보 제한은 호스트에서 유지하세요. 결과를 게시하려면 구현 후 [검증](../verification-evidence/usage.ko.md)과 [PR 인계](../pr-handoff/usage.ko.md)를 진행합니다.

스킬 `0.4.0`은 방법 선택 필드가 없던 알파의 접수 기록을 `native`로 읽습니다. 새 프로필에서 방법 필드를 쓰려면 더 최신 스킬이 필요합니다. 스킬 버전과 GitHub 릴리스 태그는 별개입니다.
