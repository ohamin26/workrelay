# 명시적으로 승인하고 검증한 PR만 머지하기

[English](usage.md) | [한국어](usage.ko.md)

WorkRelay로 PR을 연 뒤 머지하려면 별도 승인이 필요합니다. 승인할 때는 저장소, PR, 검증한 커밋을 지정하세요. PR 상태를 확인할 때와 실제로 머지할 때의 명령은 [머지와 작업 재개 방법](../../skills/workrelay/references/merge.ko.md)에서 확인할 수 있습니다.

| 상황 | 처리 |
|---|---|
| 사용자가 PR 제출만 요청 | 열린 PR의 주소를 전달하고 작업을 마칩니다. |
| 리뷰 도중 PR 커밋이 추가됨 | 새 HEAD를 다시 검증하고 PR을 공유합니다. 새 HEAD를 머지하려면 다시 승인받아야 합니다. |
| WorkRelay 자체 개발 PR | [이 저장소의 사전 위임 조건](../github-project/workflow.md)이 충족되면 재질문 없이 검증한 HEAD만 squash 머지합니다. 외부 PR이나 다른 저장소에는 이 권한이 없습니다. |
| 응답을 받지 못했거나 작업을 다시 시작함 | PR과 대상 브랜치를 다시 조회합니다. GitHub에서 실제 머지 커밋의 SHA를 확인한 뒤에 완료로 기록합니다. |

## 읽기 전용 조회와 승인된 머지

`SKILL_DIR`에는 WorkRelay 스킬을 설치한 폴더를 지정하세요. 비공개 기록을 준비하고 **PR을 열 때 쓴 작업 폴더와 브랜치**를 사용하세요. 커밋하지 않은 변경이 없어야 합니다. 아래 첫 명령은 GitHub에서 PR 상태를 조회합니다. 열린 PR이 머지 승인을 기다리는 중이면 `approval_required`가 나옵니다.

`RUN`에는 사용할 검증 실행 ID를 직접 넣으세요. WorkRelay가 해당 작업을 잠근 상태에서 기록을 확인합니다. 선택한 기록이 가장 최근의 기록으로 하나만 확인되고, 현재 계획과 검증 대상에 맞으며, 모든 필수 기준을 통과해야 합니다. 그 뒤에 정상적으로 저장한 기록이 있거나 같은 초에 남긴 정상 기록이 또 있으면, 검증한 버전이 같아도 이전 통과 기록은 쓸 수 없습니다. 시각이 명확히 더 늦은 새 통과 기록을 남기세요. 기록 형식이 잘못됐거나 순서를 확인할 수 없는 문제는 검증을 새로 실행해도 해결되지 않습니다. 이 경우 기록을 수정하거나 지우지 말고 원인부터 확인하세요. 조건을 모두 충족한 뒤에도 별도의 머지 승인이 필요합니다. [자세한 머지 규칙](../../skills/workrelay/references/merge.ko.md)을 참고하세요.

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

정확한 저장소, PR, 검증한 커밋에 대해 신뢰할 수 있는 별도 승인을 받은 다음, 승인에 포함된 값을 설정하세요. 지금 PR을 조회해 얻은 값만으로 승인 여부를 판단할 수 없습니다. 아래 머지 명령은 한 번만 실행하세요.

```sh
APPROVED_PR_URL="https://github.com/OWNER/REPO/pull/123"
APPROVED_FULL_SHA="0123456789abcdef0123456789abcdef01234567"
node "$SKILL_DIR/runtime/workrelay.cjs" merge --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH" \
  --approve-pr "$APPROVED_PR_URL" --approve-head "$APPROVED_FULL_SHA"
```

예시의 URL과 SHA는 각각 검토한 실제 값으로 바꾸세요. 응답을 받지 못했거나 결과가 확실하지 않으면, 먼저 읽기 전용 명령으로 GitHub의 머지 결과를 확인하세요. 이때 머지 명령을 다시 실행하지 마세요.

## 지원 범위

`merge`는 github.com에서 작업 브랜치와 대상 브랜치가 같은 저장소에 있는 경우에 squash 머지를 지원합니다. 대상 브랜치에는 리뷰 스레드를 모두 해결하고 최신 대상 브랜치 기준으로 필수 검사를 통과하도록 요구하는 규칙 세트(ruleset)가 활성화돼 있어야 합니다. 로그인한 계정에서 이 규칙들이 활성화돼 있고 우회할 수 있는 계정이나 앱이 없다는 점을 확인할 수 있어야 합니다.

브랜치 보호가 없거나 기존 방식의 브랜치 보호(classic branch protection)가 단독으로 또는 규칙 세트와 함께 적용돼 있으면 `merge`로 머지할 수 없습니다. 머지 큐가 켜져 있거나 리뷰 정보를 전부 조회할 수 없는 경우도 마찬가지입니다. 이때도 WorkRelay로 검증한 커밋의 PR을 열고 공유할 수 있습니다.

GitHub API에 머지할 HEAD를 지정할 수 있습니다. 같은 요청에 대상 브랜치의 커밋까지 지정하는 기능은 없습니다. 머지하는 동안 다른 운영자가 PR의 대상 브랜치를 변경하거나 그 브랜치의 커밋 이력 또는 보호 설정을 바꾸지 않도록 미리 조율하세요. 자세한 내용은 [GitHub 머지 API 문서](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request)를 참고하세요.
