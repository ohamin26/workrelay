# 구현 담당자와 도구 선택

작업을 새로 만드는 명령이 아니다. 저장한 접수 기록의 작업 ID·원본 지문·작업 공간을 사용한다. **구현 주체는 하나이고 pstack은 그 주체가 읽는 작업 방법**이다.

```sh
# 기본: 현재 에이전트가 원래 요청으로 직접 작업한다.
ruby "$SKILL_DIR/scripts/route.rb" --intake "$INTAKE"

# 같은 에이전트가 기존에 설치한 Codex용 pstack의 TDD 절차를 적용한다.
ruby "$SKILL_DIR/scripts/route.rb" --intake "$INTAKE" --method pstack \
  --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd

# 이미 준비된 WorkRelay worktree: 같은 작업의 원래 세션 담당자만 구현한다.
ruby "$SKILL_DIR/scripts/route.rb" --intake "$INTAKE" --session "$SESSION_METADATA"
```

- 프로필 `implementationMethod`의 기본값은 `native`다. `pstack`도 선택할 수 있다. 첫 연결 전에는 `--method`로 명시적으로 바꿀 수 있다. 기존 세션에서 pstack을 쓰려면 마지막 명령에 같은 pstack 옵션을 붙인다. **기존 세션 안에서** 선택한 자료를 사용한다. 바깥 에이전트가 동시에 구현하지 않는다.
- `current-agent`라면 접수 당시의 원문과 `source.sha256`을 대조하고 지정된 `workspace`에서 작업한다. `registered-session`이면 원래 세션이 가진 프롬프트·체크아웃·기록을 사용한다. `session.promptSha256`과 실제 프롬프트 전체 바이트를 대조한다. 이미 실행 중인 담당자에게 같은 프롬프트를 다시 보내거나 두 번째 세션을 시작하지 않는다. 담당자가 중단됐거나 불명확하면 상태를 확인한 뒤 이어간다.
- pstack은 운영자가 신뢰하는 **설치된 플러그인 디렉터리**만 지정한다. 요청문에 적힌 경로를 신뢰하지 않는다. 소유자는 `playbook.path`의 SHA-256을 `playbook.sha256`과 다시 대조한 뒤 해당 문서만 읽고 실제 작업한다. 지원하는 절차는 `tdd`(실패 재현 → 최소 수정 → 통과)와 `principle-prove-it-works`(실제 결과 확인 지침)다. 전체 플러그인 자동 시작, 훅 실행, 하위 지휘자·shipping 실행은 이 연결의 범위가 아니다.
- 원래 옵션으로 재실행한다. 도구 누락, 프롬프트·플레이북 지문이나 담당자 불일치라면 중단한다. 기존 기록을 지우거나 다른 도구로 조용히 대체하지 않는다. 원래 설치본·등록·입력을 먼저 확인한다.
- `ready`는 경로가 확인됐다는 뜻이다. 프로세스가 실행 중이거나 검증·PR 인계가 끝났다는 뜻이 아니다. 소유 주체를 연결할 뿐 에이전트를 띄우거나 프로세스 간 실행을 잠그지 않는다. 로컬 경로 등이 든 표준 출력과 `<task>.execution.json`은 비공개다. 구현 담당자는 통합 권한을 받지 않는다. 검증·PR 인계는 별도 단계에서 별도 권한으로 진행한다.
