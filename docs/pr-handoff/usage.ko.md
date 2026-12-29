# 검증한 커밋으로 PR 열기

[English](usage.md) | [한국어](usage.ko.md)

<a id="검증된-커밋을-pr로-인계하기"></a>

먼저 PR을 조회하세요. WorkRelay가 `handed_off`와 `prUrl`을 반환하면 대상 저장소와 브랜치, 검증한 커밋이 일치하는 열린 PR을 확인한 것입니다.

<a id="무엇을-준비하나"></a>

## 준비할 것

- [사용자가 정한 저장소와 대상 브랜치](../portable-intake/usage.ko.md)
- 현재 계획과 제출할 커밋에 맞는 최신 검증 기록 하나. 필수 항목이 모두 `pass`이고 상태가 `completed`인 실행 ID를 `RUN`으로 지정하세요.
- 커밋하지 않은 변경이 없는 작업 폴더 `SUBMIT_CHECKOUT`과 작업 브랜치 `WORK_BRANCH`. Git과 로그인한 GitHub CLI(`gh api --paginate --slurp` 지원)도 필요합니다.

<a id="조회--필요할-때만-생성"></a>

## 기존 PR부터 확인하기

`SKILL_DIR`에는 설치한 스킬 폴더를, `INTAKE`에는 요청 기록을 지정하세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" handoff --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

- **조건에 맞는 PR이 있으면** 그 주소를 사용하세요.
- **원격 작업 브랜치가 없다면** 사용자가 푸시를 요청했는지 먼저 확인하세요. 권한, 저장소 공개 범위, `origin`의 fetch·push 주소와 대상 브랜치를 확인하고 검증한 SHA의 커밋만 작업 브랜치에 푸시하세요. 기본 브랜치에 직접 푸시하거나 강제로 푸시하지 마세요.

브랜치는 있지만 PR이 없다면 **PR을 열 권한을 확인**한 뒤 검토한 제목과 본문을 넘기세요. 본문은 비공개 기록 폴더 밖에 별도 파일로 준비하세요. 원본 로그나 비공개 기록을 붙이지 마세요.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" handoff --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH" \
  --publish --title "$REVIEWED_TITLE" --body-file "$REVIEWED_PR_BODY"
```

## `supervise`로 작업했다면

[`supervise status`](../task-resume/usage.ko.md#status)가 `verified`이면 응답의 `run`과 처음 선택한 `codex` 또는 `claude`를 쓰세요. `finish`가 최종 독립 검증과 제출할 커밋을 대조합니다.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" finish --intake "$INTAKE" --provider "$PROVIDER" \
  --run "$RUN" --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

PR을 열 때도 `handoff` 대신 `finish --provider "$PROVIDER"`로 실행하고, 승인받은 경우에만 `--publish`와 제목, 본문을 추가하세요.

## 다시 실행할 때

PR 생성 중 응답이 끊기거나 `unconfirmed`가 나오면 같은 작업 기록과 브랜치로 `--publish` 없이 다시 조회하세요. 저장소, 브랜치, 커밋이 일치하는 열린 PR 하나를 확인할 수 있을 때까지 기록을 보관하세요. 초안이나 닫힌 PR은 완료로 처리하지 않습니다. 같은 작업에는 기존 PR을 쓰고, 검색이 안 된다고 새 PR을 만들지 마세요.

<details>
<summary>검증 기록, 기존 세션, WorkRelay 개발 PR</summary>

- 뒤에 정상적으로 저장한 기록이 있거나 같은 초에 다른 기록이 남으면 이전 통과 기록은 쓸 수 없습니다. 시각이 더 늦은 새 통과 기록을 남기세요. 읽을 수 없거나 순서를 확인할 수 없는 기록은 고치거나 지우지 말고 원인을 확인하세요.
- github.com의 같은 저장소 안에 있는 브랜치를 지원합니다. 파일만 검증했다면 실제 제출할 40자리 커밋 SHA에 대해 새로 검증하세요. 기존 등록 세션은 처음 연결한 worktree를 사용해야 합니다. [작업 방식 참조](../../skills/workrelay/references/execution.ko.md)
- WorkRelay 프로젝트에 기여할 때만 이슈가 끝나는 PR에 `Closes #번호`, 배포나 후속 작업이 남은 경우에 `Refs #번호`를 적습니다. [저장소의 PR 규칙](../github-project/workflow.ko.md)

</details>
