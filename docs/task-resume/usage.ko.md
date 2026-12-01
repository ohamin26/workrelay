# 중단된 작업을 재개하고 GitHub PR 찾기

[English](usage.md) | [한국어](usage.ko.md)

작업이 중단되면 새 `orchestrate` 세션을 만들기 **전에** 기존 작업 슬러그로 `resume-session`을 실행합니다. 이 명령은 이전 대화를 복원하거나 백그라운드에서 에이전트를 다시 시작하지 않습니다. 기존 worktree와 브랜치를 식별한 뒤 GitHub에서 현재 PR 상태를 확인합니다.

## 1. 기존 작업 조회

아래 예에서는 설정에 `example-web`이 등록되어 있다고 가정합니다. `OWNER/REPO`를 실제 제출 저장소로 바꿉니다. 작업을 시작했을 때와 같은 설정·저장소 ID·작업 슬러그·에이전트를 사용하세요.

```sh
orchestrator resume-session --target OWNER/REPO example-web feature-resume-session
```

현재 구현은 `github.com`의 동일 저장소 내 PR을 대상으로 합니다. 기존 worktree와 세션 메타데이터가 남아 있어야 하며 `origin`의 fetch·push URL이 모두 지정한 저장소와 일치해야 합니다. 작업 시작 시 base에는 `main` 같은 실제 GitHub 브랜치를 지정합니다. 태그·커밋·`origin/main`은 PR 목적지를 식별하지 않습니다. GitHub CLI가 `gh api --paginate --slurp`를 지원하고 해당 저장소를 조회하도록 인증되어 있어야 합니다.

| 결과(`status`) | 다음 행동 |
|---|---|
| `remote_head_missing` | 로컬 worktree는 있지만 원격 작업 브랜치가 없습니다. 변경과 게시 권한을 확인하고 기존 브랜치를 푸시합니다. 새 작업은 만들지 않습니다. |
| `no_pr` | 원격 브랜치는 있지만 일치하는 PR이 없습니다. 제출할 준비가 됐다면 아래 게시 절차를 사용합니다. |
| `created` / `open` | `prUrl`에 있는 PR 하나를 사용합니다. URL을 로컬에 기록하기 전에 멈췄다면 원격을 조회해 복구합니다. |
| `head_changed` | 로컬·원격·검증 revision이 다릅니다. 새 revision을 검증하기 전까지 게시·머지를 진행하지 않습니다. |
| `merged` / `closed` | 기존 PR이 병합됐거나 미병합 종료됐습니다. `prHead`와 `localHead`가 다르면 로컬 후속 커밋은 포함되지 않았습니다. 대체 PR을 자동으로 열지 않습니다. |
| `ambiguous` / `blocked` | 후보가 여럿이거나 인증·원격 상태를 확인할 수 없습니다. `nextAction`을 확인하세요. 조회 실패는 PR이 없다는 뜻이 아닙니다. |

GitHub 조회 결과는 JSON으로 출력하고 세션 메타데이터 옆의 `*.json.resume`에 원자적으로 저장합니다. 조회 모드는 원격을 바꾸지 않지만 이 로컬 기록은 갱신합니다. 옵션·설정 오류나 worktree 소유 관계 불일치로 원격 조회 전에 멈췄다면 오류 메시지와 0이 아닌 종료 코드를 확인하세요. 로컬 기록이 있어도 PR 존재 여부는 원격에서 다시 확인합니다.

## 2. 필요할 때만 PR 제출

이 명령은 변경사항을 검증하거나 푸시하지 않습니다. **이미 검증을 마친 커밋의 정확한 40자리 SHA**를 확보하고 지정한 원격 브랜치에 있는지 확인하세요. 아래에 검증 기록의 SHA를 전달합니다. 현재 HEAD를 읽기만 해서는 검증을 대신할 수 없습니다. PR 본문은 작업 트리 밖에 두거나 이미 커밋된 파일을 사용하고, 공개 범위와 내용을 먼저 검토하세요.

```sh
orchestrator resume-session --target OWNER/REPO \
  --verified-head "$VERIFIED_SHA" --open-pr \
  --title "검증한 변경 요약" --body-file "$REVIEWED_PR_BODY" \
  example-web feature-resume-session
```

일치하는 PR이 이미 있으면 재사용합니다. 같은 저장소·작업 브랜치에 다른 base를 대상으로 한 PR이 있으면 새 PR을 만들지 않습니다. 생성 응답이 유실돼도 두 번째 생성 요청을 보내지 말고 GitHub를 다시 조회하세요. GitHub PR 생성 API는 조회와 생성 사이의 외부 push를 원자적으로 막지 못합니다. 명령은 생성 전후로 재조회하며 그 사이 변경이 확인되면 새 코드를 검증된 것으로 보고하지 않습니다. **이 명령은 머지하지 않습니다.** WorkRelay 자체 개발 PR은 별도의 [저장소 머지 정책](../github-project/workflow.md)을 따릅니다.

[이슈 #2 인수 기준](acceptance.md) · [실행기 사용법](../worktree-runner/usage.ko.md)
