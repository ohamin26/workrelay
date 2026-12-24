# Separately approved merge of a handed-off PR

[English](merge.md) | [한국어](merge.ko.md)

<a id="인계한-pr의-별도-머지-승인"></a>

**If you were authorized only to submit the PR, stop here.** A successful handoff, green CI, authenticated account, profile, or current PR body is not merge approval. The integration owner—not the implementation owner—uses the following commands.

<a id="조회와-재개"></a>

### Inspect and resume

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" merge --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

Keep the private handoff records and clean checkout unchanged (work branch, commit, and origin must match). This form **does not write to the remote**. An open PR awaiting approval stops at `approval_required`. For an already-merged PR, the command does not merely print the old receipt: it checks the remote PR's HEAD and merge state, the actual merge SHA, and the target-branch history, then records the result locally. `verifiedHead` is the verified work commit; `mergeSha` is the resulting commit GitHub merged. With squash merges, they usually differ.

The explicitly supplied `RUN` must still be the unique most recent verification record for the task. Under the shared per-task lock, merge checks that it matches the current plan and revision and that all required criteria passed. A newer or tied, valid peer record (including a failed or incomplete run) blocks an older pass even at the same revision; a strictly later passing run can restore eligibility. Same-second timestamps are ties. An unreadable, malformed, or unorderable peer record is not resolved by another run: preserve and inspect records; do not edit or delete them. A new passing run and handoff restore eligibility only, not merge approval. The helper never selects a run for you.

<a id="승인한-경우만"></a>

### Only with approval

Independently confirm the **full URL of the approved PR and its verified 40-character HEAD** through a trusted channel. Do not automatically populate them from current remote values. If standing delegation applies to development in the repository itself, verify that policy's repository, contributor, target branch, checks, and review conditions, then apply it only to the specific PR.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" merge --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH" \
  --approve-pr "$APPROVED_PR_URL" --approve-head "$APPROVED_FULL_SHA"
```

These arguments specify an independently confirmed approval; they do not authenticate the approver. Only **ordinary squash merges in the same GitHub.com repository** are supported. Verify that GitHub reports required checks passed, reviews and threads resolved, the verified HEAD includes the latest base, and branch protection has no bypass. Merge queues, scheduling auto-merge, administrator bypass, and changing protection settings are unsupported.

**Write precondition:** GitHub rejects a merge if the SHA changed, but the request cannot simultaneously pin the PR's base branch and protection rules. Use the approval options only when an operator can prevent concurrent changes to the PR's base branch, base history, or protection rules during the merge. If that coordination cannot be guaranteed, stop after inspection and PR handoff.

<a id="멈췄을-때"></a>

### When a merge stops

| Observation | Next action |
|---|---|
| HEAD changed | Do not reuse approval arguments. Verify the new commit and hand it off again as a new run for the same PR before confirming approval. |
| Check failed, pending, or skipped; unresolved review; protection rules cannot be inspected | Investigate. Do not relax checks or branch protection to make them pass. |
| Latest verification record is unclear | A newer or tied valid peer record blocks the selected run; a strictly later passing run can supersede it. A malformed or unorderable peer is not fixed by a new run: preserve and inspect records instead of editing/deleting them. |
| `unconfirmed` or interrupted during transmission | **Inspect without approval options.** The task is not complete until GitHub confirms the merge. If a per-task transmission-attempt record exists, do not send another request. If the PR is still open, the owner must inspect GitHub history and the failure before deciding how to recover. Do not delete records to enable an automatic retry. |

Before transmission is scheduled, a changed HEAD can be handled by restarting with new verification and handoff. **After** scheduling, this workflow does not automatically issue a new write—even if a final check blocked transmission or the server clearly rejected it. First inspect the open PR and current HEAD remotely. If a merge is still required, an operator must decide on a fresh verification, handoff, and separately approved protected GitHub operation, then inspect the result.

Verification, handoff, and merge helpers from the same version share a per-task local lock. Do not run a verifier from an earlier version concurrently or manually edit its records.

Before attempting a remote change, the helper writes a private `<task>.merge-attempt.json`. A result confirmed by GitHub is saved as `<task>.<run>.merge.json`. Because another owner may have merged the same PR, the result record is **not proof of who performed the merge**.
