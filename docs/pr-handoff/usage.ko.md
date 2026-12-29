# 검증한 커밋으로 PR 열기

[English](usage.md) | [한국어](usage.ko.md)

<a id="검증된-커밋을-pr로-인계하기"></a>

**PR을 열었다면 `status`가 `handed_off`인지, `prUrl`이 실제 PR 주소인지 확인하세요.** WorkRelay는 GitHub에서 열린 PR을 조회해 저장소와 대상 브랜치, 작업 브랜치, 검증한 커밋이 모두 일치하는지 확인합니다. 푸시가 성공해도 확인을 마치기 전에는 PR이 준비됐다고 볼 수 없습니다.

## 무엇을 준비하나

1. [요청을 기록할 때나 그 이후에](../portable-intake/usage.ko.md) 사용자가 `OWNER/REPO`와 대상 브랜치를 직접 선택해야 합니다. 프로필의 추천값만으로 결정하지 마세요. GitHub 이슈는 없어도 됩니다.
2. [검증 결과](../verification-evidence/usage.ko.md)에서 최신 실행 ID를 골라 `RUN`에 넣으세요. 현재 계획과 제출할 커밋에 맞는 최신 기록이 하나로 확정돼야 하고, 상태가 `completed`이며 필수 항목이 모두 `pass`여야 합니다. 그 뒤에 실패했거나 같은 시각에 다른 기록이 남았다면, 다시 검증해 시각이 더 늦은 기록을 남기세요. 손상됐거나 순서를 확인할 수 없는 기록은 덮어쓰거나 지우지 말고 원인을 확인하세요.
3. `SUBMIT_CHECKOUT`에는 커밋하지 않은 변경이 없는 Git 저장소의 최상위 폴더를, `WORK_BRANCH`에는 작업 브랜치를 지정하세요. github.com에서 작업 브랜치와 대상 브랜치가 같은 저장소에 있는 PR을 지원합니다. 커밋은 40자리 SHA를 사용하세요. 파일만 검사했다면 실제로 제출할 커밋 전체를 다시 검증하세요.

처음 요청을 받은 폴더와 PR을 올릴 저장소는 달라도 됩니다. 기존에 등록한 세션을 쓰고 있다면 해당 저장소와 브랜치에 연결한 원래 worktree를 사용하세요. [기존 작업 방식 확인하기](../../skills/workrelay/references/execution.ko.md)

## `supervise`로 작업했다면

[`supervise status`](../task-resume/usage.ko.md#status)에서 `state`가 `verified`인지 확인하세요. `RUN`에는 응답의 `run` 값을, `PROVIDER`에는 처음 사용한 `codex` 또는 `claude`를 넣으세요. Git과 로그인한 GitHub CLI(`gh`)가 필요합니다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" finish --intake "$INTAKE" --provider "$PROVIDER" \
  --run "$RUN" --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

`finish`는 최종 독립 검증 기록과 제출할 커밋이 일치하는지 확인합니다. 중간 검사를 통과했거나 상태 파일에 `verified`가 남아 있는 것만으로는 부족합니다. 이후 예시의 `handoff` 자리에 `finish --provider "$PROVIDER"`를 넣어 실행하세요. 두 명령 모두 기본적으로 기존 PR을 조회합니다.

## 조회 → 필요할 때만 생성

직접 검증한 작업은 아래 명령으로 먼저 조회하세요. `gh api --paginate --slurp`를 지원하는 GitHub CLI에 로그인하고 `SKILL_DIR`에 WorkRelay를 설치한 스킬 폴더를 지정하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" handoff --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

조건이 맞는 PR이 열려 있다면 그대로 사용하세요. 두 명령 모두 브랜치를 푸시하지 않습니다. 원격 작업 브랜치가 없다면 푸시 권한과 저장소 공개 범위부터 확인하세요. 그런 다음 `origin`의 fetch와 push 주소, 작업 브랜치, 검증한 SHA를 확인하고 해당 커밋을 작업 브랜치에 푸시하세요. 기본 브랜치에 직접 푸시하거나 강제로 푸시하지 마세요.

원격 브랜치는 있는데 PR이 없다면 PR을 열 권한을 확인하고 제목과 본문을 검토한 뒤 `--publish`를 붙이세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" handoff --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH" \
  --publish --title "$REVIEWED_TITLE" --body-file "$REVIEWED_PR_BODY"
```

본문은 비공개 기록 폴더 밖에 별도 텍스트 파일로 준비하세요. WorkRelay는 민감한 정보를 자동으로 가리거나 검증 기록을 본문에 붙이지 않습니다. 원문 로그나 비공개 파일을 그대로 복사하지 마세요. 기존 PR의 본문은 바뀌지 않습니다.

WorkRelay 자체 개발에서는 [저장소의 PR 규칙](../github-project/workflow.ko.md)을 따르세요. PR로 이슈의 모든 작업을 마치면 `Closes #번호`, 배포나 후속 작업이 남았다면 `Refs #번호`를 씁니다.

## 다시 실행할 때

- PR 생성 도중 응답이 끊겼다면 **같은 작업과 브랜치**로 `--publish`를 빼고 다시 조회하세요. `unconfirmed`가 나오면 기존 시도 기록을 보존하고 GitHub에서 확인하세요. 다른 브랜치로 중복 PR을 열지 마세요.
- 커밋과 대상이 일치하는 열린 PR이 하나로 확인돼야 완료로 처리할 수 있습니다. 초안은 제외하세요. 조회에 실패했다면 원격 상태부터 다시 확인하세요.
- 같은 작업을 다시 검증했다면 기존 PR을 사용하세요. 새로 검증한 커밋으로 작업 브랜치를 업데이트할 수 있습니다. 이전 PR이 보이지 않으면 원인을 먼저 확인하세요.
- GitHub는 브랜치 이름으로 PR을 만듭니다. 그 사이에 브랜치가 바뀔 수 있어 WorkRelay가 PR을 만든 뒤 다시 한 번 커밋을 대조합니다. 이후 머지 등 다른 작업을 하기 전에도 최신 상태를 확인하세요.
- 검증 기록은 비공개로 보관하고 확인한 PR 주소를 공유하세요.

[WorkRelay 스킬](../../skills/workrelay/SKILL.ko.md) · [예전 `orchestrator`와의 호환성](../standalone-runner/archive.ko.md)
