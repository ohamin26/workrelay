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

설명에는 영문 소문자와 숫자를 쓰고 단어 사이는 하이픈 하나로 구분한다. 이슈 번호는 넣어도 된다. `feat/`, `codex/`, `worktree/`는 이 저장소의 새 개발 브랜치에 쓰지 않는다. 새 기능을 추가할 때는 브랜치에 `feature/`, 커밋과 PR 제목에 `feat:`를 쓴다.

## 브랜치 만들기

예를 들어 작업 재개 기능을 개발한다면 `git switch -c feature/resume-session`으로 브랜치를 만든다. 이 저장소에 PR을 열면 CI가 브랜치 이름을 검사한다.

외부 도구로 관리하는 세션에는 이 규칙을 적용하지 않는다. 예전에 만든 세션을 계속 쓰려면 [기존 `orchestrator` 사용법](../standalone-runner/archive.ko.md)을 참고한다.

<a id="commit-titles"></a>

## 커밋 메시지와 PR 제목

새 커밋의 첫 줄과 PR 제목은 [Conventional Commits](https://www.conventionalcommits.org/ko/v1.0.0/) 형식으로 쓴다. 각 커밋에는 해당 변경의 유형을, PR에는 작업 전체를 대표하는 유형을 붙인다. 콜론 뒤에는 한 칸을 띄우고 변경 내용을 요약한다.

- `feat: 작업 재개 기능 추가`
- `fix(cli): 오류 메시지에 누락된 옵션 이름 표시`
- `feat(api)!: 세션 생성 시 프로젝트 이름을 필수로 변경`

WorkRelay에서 허용하는 유형은 `feat`, `fix`, `docs`, `refactor`, `test`, `ci`, `chore`, `build`, `perf`, `style`, `revert`다. 범위를 표시하려면 유형 뒤에 `(cli)`처럼 공백 없이 적는다. 기존 버전과 호환되지 않는 변경은 콜론 앞에 `!`로 표시할 수 있다.

PR을 열기 전에 제목과 새 커밋을 한 번에 확인할 수 있다.

```sh
node scripts/check-commit-titles.cjs origin/main HEAD "feat: 작업 재개 기능 추가"
```
