# 중단된 작업과 GitHub PR 다시 찾기

작업이 중단되면 새 `orchestrate` 세션을 만들기 전에 기존 작업 ID로 `resume-session`을 실행한다. 이 명령은 이전 채팅을 복원하거나 에이전트를 백그라운드에서 다시 시작하지 않는다. **같은 worktree와 브랜치를 식별하고 GitHub에서 PR의 현재 상태를 확인**한다.

## 1. 먼저 조회한다

다음은 설정에 `example-web`이 등록된 경우의 예다. `OWNER/REPO`에는 실제 제출 대상 저장소를 넣는다. 작업을 시작할 때와 같은 설정·저장소 ID·작업 슬러그·에이전트를 사용한다.

```sh
orchestrator resume-session --target OWNER/REPO example-web feature-resume-session
```

현재 구현은 `github.com`의 동일 저장소 안에서 만드는 PR을 대상으로 한다. 작업 중인 worktree와 세션 메타데이터가 남아 있어야 하며, `origin`의 fetch·push 대상이 모두 지정한 저장소와 일치해야 한다. 시작 시 base에는 GitHub의 실제 브랜치 이름(예: `main`)을 지정한다. 태그·커밋·`origin/main`에서 시작한 작업의 PR 목적지는 추측하지 않는다. GitHub CLI는 `gh api --paginate --slurp`를 지원하고, 대상 저장소를 조회할 수 있도록 인증되어 있어야 한다.

| 결과(`status`) | 다음 행동 |
|---|---|
| `remote_head_missing` | 로컬 worktree는 찾았지만 원격 작업 브랜치가 없다. 변경과 제출 권한을 확인한 뒤 기존 브랜치를 직접 푸시한다. 새 작업을 만들지 않는다. |
| `no_pr` | 원격 브랜치는 있지만 일치하는 PR은 없다. 제출할 준비가 됐다면 아래의 명시적 게시 절차를 사용한다. |
| `created` / `open` | `prUrl`의 PR 하나를 사용한다. 로컬에 URL을 기록하기 전에 중단됐더라도 원격을 조회해 복구한다. |
| `head_changed` | 로컬·원격·검증 버전이 다르다. 새 버전을 검증하기 전에는 게시나 머지를 진행하지 않는다. |
| `merged` / `closed` | 기존 PR이 병합됐거나 미병합 종료됐다. `prHead`와 `localHead`가 다르면 로컬의 후속 커밋까지 병합된 것은 아니다. 대체 PR을 자동으로 열지 않는다. |
| `ambiguous` / `blocked` | 후보가 여럿이거나 인증·원격 상태 등을 확인할 수 없다. `nextAction`을 확인한다. 조회 실패는 PR이 없다는 뜻이 아니다. |

GitHub를 조회한 결과는 JSON으로 출력하고 세션 메타데이터 옆의 `*.json.resume`에 원자적으로 저장한다. 조회 모드는 원격을 변경하지 않지만 이 로컬 기록은 갱신한다. 옵션·설정 오류 또는 worktree 소유 관계 불일치로 원격 조회 전에 멈춘 경우에는 오류 메시지와 0이 아닌 종료 코드를 확인한다. 로컬 기록이 있어도 PR 존재 여부는 다시 원격에서 확인한다.

## 2. 재개 중 PR을 제출해야 할 때만 게시한다

검증과 푸시는 이 명령이 하지 않는다. **이미 검증을 마친 정확한 40자리 커밋 SHA**를 확보하고, 해당 커밋이 지정된 원격 브랜치에 반영됐는지 확인한다. 검증 기록의 SHA를 아래 변수에 전달한다. 현재 HEAD를 읽는 것만으로 검증을 대신하지 않는다. PR 본문 파일은 작업 트리 밖에 두거나 이미 커밋된 파일을 쓰고, 공개 대상과 내용을 먼저 확인한다.

```sh
orchestrator resume-session --target OWNER/REPO \
  --verified-head "$VERIFIED_SHA" --open-pr \
  --title "검증한 변경 요약" --body-file "$REVIEWED_PR_BODY" \
  example-web feature-resume-session
```

일치하는 PR이 이미 있으면 재사용한다. 생성 직전 같은 저장소·작업 브랜치에 다른 base를 대상으로 한 PR이 발견되면 새 PR을 만들지 않는다. 생성 요청의 응답을 못 받았을 때도 두 번째 생성 요청을 보내지 않고 원격을 다시 읽는다. GitHub의 PR 생성 API는 HEAD를 잠그는 기능이 없어 외부 동시 push를 원자적으로 차단하지는 못한다. 생성 전후에 재조회하며, 그 사이 변경이 확인되면 새 코드를 검증된 것으로 보고하지 않는다. **이 명령은 머지하지 않는다.** WorkRelay 자체 개발의 검증 후 머지는 [별도의 머지 절차](../github-project/workflow.md)를 따른다.

[이슈 #2의 인수 기준](acceptance.md) · [실행기 사용법](../worktree-runner/usage.md)
