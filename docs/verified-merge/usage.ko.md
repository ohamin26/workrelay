<a id="명시적으로-승인하고-검증한-pr만-머지하기"></a>

# 검증한 PR의 머지 승인과 확인

[English](usage.md) | [한국어](usage.ko.md)

**머지하기 전에 저장소, PR, 검증한 커밋에 대한 별도 승인을 받으세요.** PR을 여는 것만 요청받았다면 열린 PR의 주소를 전달하면 됩니다.

<a id="읽기-전용-조회와-승인된-머지"></a>

## 상태를 확인한 뒤 머지하기

PR을 열었던 브랜치와 작업 폴더에 커밋하지 않은 변경이 없는지 확인하세요. `RUN`에는 현재 계획과 커밋의 필수 검사를 통과한 최신 검증 ID를 넣으세요.

```sh
SKILL_DIR="/path/to/skills/workrelay"
INTAKE="/path/to/private/records/TASK.intake.json"
RUN="검증-실행-ID"
SUBMIT_CHECKOUT="/path/to/clean/worktree"
WORK_BRANCH="feature/example-change"

# 읽기 전용 조회. 재개할 때 반복해도 안전합니다.
node "$SKILL_DIR/runtime/workrelay.cjs" merge --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

`approval_required`가 나오면 별도 승인을 기다리세요. 승인받은 PR 주소와 커밋 SHA를 아래에 넣고 **한 번만** 실행하세요. HEAD가 바뀌면 다시 검증하고 새로 승인받아야 합니다.

```sh
APPROVED_PR_URL="https://github.com/OWNER/REPO/pull/123"
APPROVED_FULL_SHA="0123456789abcdef0123456789abcdef01234567"
node "$SKILL_DIR/runtime/workrelay.cjs" merge --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH" \
  --approve-pr "$APPROVED_PR_URL" --approve-head "$APPROVED_FULL_SHA"
```

응답을 받지 못했다면 첫 조회 명령으로 GitHub 상태부터 확인하세요. 같은 머지 명령을 다시 보내지 마세요. GitHub에서 실제 머지 커밋의 SHA를 확인한 뒤 완료로 처리하세요.

## 지원 범위

`merge`는 github.com에서 같은 저장소 안의 squash 머지를 지원합니다. 리뷰 스레드 해결과 최신 대상 브랜치 기준의 필수 CI를 요구하는 규칙 세트가 필요하며, 로그인한 계정에서 우회 대상이 없는지도 확인할 수 있어야 합니다.

<details>
<summary>머지 명령이 중단되는 경우</summary>

- 더 최근이나 같은 초에 기록된 다른 정상 실행이 있으면 이전 통과 기록을 쓸 수 없습니다. 보다 늦은 새 통과 기록을 남기세요. 손상됐거나 순서를 확인할 수 없는 기록은 지우거나 수정하지 말고 원인을 확인하세요.
- 브랜치 보호가 없거나 기존 방식의 브랜치 보호(classic branch protection)가 적용되거나 머지 큐가 활성화된 경우는 지원하지 않습니다. 리뷰 정보를 전부 가져올 수 없을 때도 멈춥니다.
- GitHub API는 HEAD를 고정할 수 있어도 대상 브랜치의 커밋을 함께 고정할 수 없습니다. 머지 중에는 PR 대상, 브랜치 이력, 보호 설정을 바꾸지 않도록 조율하세요. [GitHub 머지 API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request)

</details>

WorkRelay 저장소 자체 개발에서만 [사전 위임 조건](../github-project/workflow.ko.md)이 적용됩니다. 일반 사용과 세부 조건은 [머지 참조](../../skills/workrelay/references/merge.ko.md)를 확인하세요.
