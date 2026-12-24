# Merge only a specifically approved, verified PR

[English](usage.md) | [한국어](usage.ko.md)

A WorkRelay PR handoff is **not** permission to merge. A separate merge authorization must identify the repository, PR, and commit it covers. The [shipped merge commands and resume procedure](../../skills/workrelay/references/merge.md) distinguish read-only status checks from the actual merge.

| Situation | Expected result |
|---|---|
| The user asked only for a PR | Hand off the open PR and stop. Do not attempt a merge. |
| A commit is added while the PR is under review | The earlier authorization no longer covers the new HEAD. Reverify that version and hand it off again. |
| WorkRelay's own development PR | If [this repository's preauthorized conditions](../github-project/workflow.md) are satisfied, squash-merge only the verified HEAD without asking again. This authority does not apply to external PRs or other repositories. |
| A response was lost or the task resumed | Re-read the PR and target branch. Finish only after confirming the actual remote merge SHA. |

## Read-only preflight and authorized merge

Set `SKILL_DIR` to the installed Node skill. Use the private records and the **same clean checkout and branch used for handoff**. The first command queries remote status. An open eligible PR awaiting an explicit merge grant returns `approval_required`.

`RUN` is explicit: the helper does not choose a run. Under the shared per-task lock, merge requires the selected run to be the unique most recent verification record and to match the current plan/revision with every required criterion passed. A newer or same-second valid peer record blocks an older pass even at the same revision; a strictly later passing run can restore eligibility. A malformed or unorderable peer is not resolved by another run: preserve and inspect records rather than editing/deleting them. Eligibility is not merge approval. See the [detailed merge rules](../../skills/workrelay/references/merge.md).

```sh
SKILL_DIR="/path/to/skills/workrelay"
INTAKE="/path/to/private/records/TASK.intake.json"
RUN="verified-run-id"
SUBMIT_CHECKOUT="/path/to/clean/worktree"
WORK_BRANCH="feature/example-change"

# Read-only lookup; safe to repeat when resuming.
node "$SKILL_DIR/runtime/workrelay.cjs" merge --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

Only after a separate trusted grant for this exact repository, PR, and verified commit, set their values from that authorization—not by reading the current PR and treating it as consent. Then run the explicit operation once:

```sh
APPROVED_PR_URL="https://github.com/OWNER/REPO/pull/123"
APPROVED_FULL_SHA="0123456789abcdef0123456789abcdef01234567"
node "$SKILL_DIR/runtime/workrelay.cjs" merge --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH" \
  --approve-pr "$APPROVED_PR_URL" --approve-head "$APPROVED_FULL_SHA"
```

The sample URL/SHA are placeholders; replace both with the independently reviewed values. Never repeat the authorized command after a lost response or inconclusive result. Resume with the read-only lookup and reconcile against GitHub first.

## Supported scope

The optional merge helper supports squash merges on GitHub.com in the same repository, and requires an active target-branch ruleset with a PR rule requiring resolved review threads and strict, up-to-date required checks. The authenticated account must be able to read the required rules and verify that there are no bypass actors.

Do not directly merge if the branch has no protection, classic branch protection applies or overlaps, a merge queue is enabled, or review data cannot be enumerated completely. These constraints apply **only to the optional merge helper**; they do not prevent the default WorkRelay outcome—handing off a verified PR.

GitHub lets the merge request pin the expected HEAD but does not provide an option to pin the expected base at the same time. Coordinate so that another operator does not retarget the PR, rewrite base history, or change protection while the merge is in progress. See the [GitHub merge API inputs and response](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request).
