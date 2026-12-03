# 개발 브랜치 이름

[English](branch-naming.md) | [한국어](branch-naming.ko.md)

WorkRelay에 기여할 때는 **`<변경 유형>/<짧은 설명>`**을 쓴다. 변경 목적을 기준으로 고르며, 작성자가 사람인지 어떤 에이전트인지는 이름에 넣지 않는다.

| 유형 | 쓰는 경우 | 예시 |
|---|---|---|
| `feature` | 새 기능 또는 기존 기능 확장 | `feature/resume-session` |
| `fix` | 잘못된 동작 수정 | `fix/missing-pr-link` |
| `refactor` | 외부 동작을 유지하는 구조 개선 | `refactor/session-registry` |
| `docs` | 문서만 변경 | `docs/profile-guide` |
| `test` | 테스트 추가·개선 | `test/cleanup-guard` |
| `ci` | CI·배포 자동화 설정 | `ci/verify-pull-request` |
| `chore` | 개발 환경·저장소 운영·기타 유지보수 | `chore/issue-13-branch-naming` |

설명은 영문 소문자·숫자를 단일 하이픈으로 연결한다. 이슈 번호는 선택 사항이다. `feat/`, `codex/`, `worktree/`는 이 저장소의 새 개발 브랜치에 쓰지 않는다. **커밋과 PR 제목의 유형은 이 브랜치 규칙의 대상이 아니다.**

## 직접 만들거나 실행기로 만들 때

Git에서 직접 만들 때는 `git switch -c feature/resume-session`을 사용한다. [실행기 예제 설정](../../examples/orchestration.config.yml)은 `naming.branchTemplate: "{{typedTask}}"`를 사용한다.

```sh
# example-web은 설정에 등록한 저장소 ID다.
orchestrator orchestrate example-web feature-resume-session main --no-attach
orchestrator validate-session example-web feature-resume-session
```

같은 작업이 Git에서는 `feature/resume-session`, 세션·worktree·프롬프트에서는 `feature-resume-session`으로 식별된다. 새 규칙으로 작업을 시작할 때 지원하지 않는 유형은 거부한다. Git에서 직접 만든 브랜치는 이 저장소의 PR 검사에서 이름을 확인한다.

다른 프로젝트의 기존 설정을 자동으로 변경하지 않는다. 기존 세션이 있다면 **원래 설정 파일과 브랜치 템플릿 그대로** 검증·정리를 마친 후 새 템플릿과 해당 cleanup 접두사 목록을 함께 적용한다. 기존 브랜치를 변경하거나 삭제할 필요는 없다.
