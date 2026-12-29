# 개발 브랜치 이름

[English](branch-naming.md) | [한국어](branch-naming.ko.md)

WorkRelay의 브랜치 이름은 **`<변경 유형>/<짧은 설명>`** 형식으로 짓는다. 작업 목적에 맞춰 유형을 고르고, 작업자나 에이전트의 이름은 넣지 않는다.

| 유형 | 쓰는 경우 | 예시 |
|---|---|---|
| `feature` | 새 기능 또는 기존 기능 확장 | `feature/resume-session` |
| `fix` | 잘못된 동작 수정 | `fix/missing-pr-link` |
| `refactor` | 동작은 유지하면서 코드 구조 개선 | `refactor/session-registry` |
| `docs` | 문서만 변경 | `docs/profile-guide` |
| `test` | 테스트 추가·개선 | `test/cleanup-guard` |
| `ci` | CI·배포 자동화 설정 | `ci/verify-pull-request` |
| `chore` | 개발 환경·저장소 운영·기타 유지보수 | `chore/issue-13-branch-naming` |

설명에는 영문 소문자와 숫자를 쓰고 단어 사이는 하이픈 하나로 구분한다. 이슈 번호는 넣어도 된다. `feat/`, `codex/`, `worktree/`는 이 저장소의 새 개발 브랜치에 쓰지 않는다. **커밋 메시지와 PR 제목에는 이 규칙을 적용하지 않는다.**

## 브랜치 만들기

예를 들어 작업 재개 기능을 개발한다면 `git switch -c feature/resume-session`으로 브랜치를 만든다. 이 저장소에 PR을 열면 CI가 브랜치 이름을 검사한다.

외부 도구로 관리하는 세션에는 이 규칙을 적용하지 않는다. 예전에 만든 세션을 계속 쓰려면 [기존 `orchestrator` 사용법](../standalone-runner/archive.ko.md)을 참고한다.
