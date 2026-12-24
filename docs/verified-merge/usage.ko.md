# 명시적으로 승인하고 검증한 PR만 머지하기

[English](usage.md) | [한국어](usage.ko.md)

WorkRelay의 PR 인계는 머지 승인이 아닙니다. 별도 승인은 대상 저장소·PR·승인 범위인 커밋을 구체적으로 지정해야 합니다. [배포 스킬의 머지 명령과 재개 절차](../../skills/workrelay/references/merge.ko.md)는 조회와 실제 머지를 구분합니다.

| 상황 | 처리 |
|---|---|
| 사용자가 PR 제출만 요청 | 열린 PR을 인계하고 멈춥니다. 머지를 시도하지 않습니다. |
| 리뷰 도중 PR 커밋이 추가됨 | 기존 승인은 새 HEAD에 적용되지 않습니다. 새 버전을 다시 검증하고 인계합니다. |
| WorkRelay 자체 개발 PR | [이 저장소의 사전 위임 조건](../github-project/workflow.md)이 충족되면 재질문 없이 검증한 HEAD만 squash 머지합니다. 외부 PR이나 다른 저장소에는 이 권한이 없습니다. |
| 응답이 유실되거나 작업 재개 | PR과 대상 브랜치를 다시 조회합니다. 실제 원격 머지 SHA를 확인한 뒤에만 완료 처리합니다. |

## 읽기 전용 조회와 승인된 머지

`SKILL_DIR`에는 설치한 Node 스킬 경로를 지정합니다. 비공개 기록과 인계 때 사용한 **동일한 깨끗한 체크아웃·브랜치**를 사용합니다. 첫 명령은 원격 상태를 조회합니다. 별도 머지 승인을 기다리는 열린 PR은 `approval_required`로 반환됩니다.

`RUN`은 명시적으로 지정하며 도우미가 실행을 대신 고르지 않습니다. 공유 작업별 잠금 아래에서 선택한 실행이 유일한 최신 검증 기록이고 현재 계획·리비전에 부합하며 모든 필수 기준을 통과해야 합니다. 더 최근이거나 같은 초인 정상 기록은 같은 리비전이어도 오래된 통과 실행을 막으며, 기록 시각이 명확히 더 늦은 통과 실행으로 자격을 회복할 수 있습니다. 형식이 잘못됐거나 순서를 정할 수 없는 기록은 새 실행으로 해결되지 않으므로 보존·조사하고 직접 수정·삭제하지 않습니다. 자격은 머지 승인이 아닙니다. [자세한 머지 규칙](../../skills/workrelay/references/merge.ko.md)을 참고하세요.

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

정확한 저장소·PR·검증 커밋에 대해 별도의 신뢰된 승인을 받은 다음에만 승인에서 확인한 값을 설정합니다. 현재 PR을 조회해 얻은 값을 동의로 간주하지 않습니다. 명시적 명령은 한 번만 실행합니다.

```sh
APPROVED_PR_URL="https://github.com/OWNER/REPO/pull/123"
APPROVED_FULL_SHA="0123456789abcdef0123456789abcdef01234567"
node "$SKILL_DIR/runtime/workrelay.cjs" merge --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH" \
  --approve-pr "$APPROVED_PR_URL" --approve-head "$APPROVED_FULL_SHA"
```

URL과 SHA 예시는 자리표시자입니다. 각각 독립적으로 검토한 실제 값으로 바꾸세요. 응답이 유실되거나 결과가 불명확하면 승인 명령을 다시 실행하지 마세요. 읽기 전용 조회로 재개해 GitHub 원격 결과를 먼저 대조합니다.

## 지원 범위

선택형 머지 도우미는 GitHub.com의 동일 저장소에서 squash 머지를 지원하며, 대상 브랜치에 리뷰 대화 해결을 요구하는 PR 규칙과 엄격한 최신 필수 검사 규칙이 있는 활성 ruleset이 필요합니다. 인증된 계정은 필요한 규칙과 우회 대상이 없음을 확인할 수 있어야 합니다.

브랜치 보호가 없거나 기존 classic branch protection이 적용되거나 겹치는 경우, 머지 큐가 켜진 경우, 리뷰 정보를 전부 조회할 수 없는 경우에는 직접 머지하지 않습니다. 이 제한은 **선택형 머지 도우미에만** 적용되며, WorkRelay의 기본 결과인 검증된 PR 인계는 계속 가능합니다.

GitHub 머지 요청은 예상 HEAD를 고정할 수 있지만 예상 base를 동시에 고정하지는 못합니다. 머지 중 다른 운영자가 PR 대상을 바꾸거나 base 이력을 다시 쓰거나 보호 설정을 바꾸지 않도록 조율하세요. 자세한 내용은 [GitHub 머지 API 입력·응답](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request)을 참고하세요.
