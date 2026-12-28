# Hand Off a Verified Commit as a PR

[English](usage.md) | [한국어](usage.ko.md)

<a id="검증된-커밋을-pr로-인계하기"></a>

**Done means:** query GitHub and confirm a URL for the same open PR that matches the selected repository, base branch, work branch, and verified commit. Only a `handed_off` result is complete. A local worktree, passing checks, successful push, closed PR, or URL stored locally is not proof of handoff.

<a id="무엇을-준비하나"></a>

## Prerequisites

1. Select `OWNER/REPO` and the target branch explicitly [at intake or in a later confirmation](../portable-intake/usage.md). Do not substitute a suggested profile default. The request can come from chat or a file; a GitHub issue number is not required.
2. Explicitly select the run ID from [verification results](../verification-evidence/usage.md); the helper does not choose a run for you. Under the per-task lock, it requires the unique most recent verification record, matching the current plan and submission revision, with every required criterion passed and state `completed`. A newer or tied, valid peer record—including a failed or incomplete run—blocks an older pass even at the same revision; a strictly later passing run can restore eligibility. Same-second timestamps are ties. An unreadable, malformed, or unorderable peer record is not resolved by another run: preserve and inspect records; do not edit or delete them. This is local eligibility, not authorization. `RUN` is the explicitly selected ID.
3. Provide the root of a clean Git checkout for the result and the work branch. The input directory itself does not have to be a Git repository. The current GitHub adapter supports PRs in the same repository on github.com and a full 40-character Git commit SHA. If only a file hash was verified, first confirm that the exact file is in the submission commit, then record a new verification run for that commit. Do not relabel a file hash as a commit SHA.

The intake's source workspace and submission checkout are separate; do not assume they are the same. For a registered-session route, the checkout must be the original registered linked worktree for the configured repository and branch. Before GitHub handoff, the helper rechecks the pinned execution SHA and route binding. For legacy recovery, see the [execution reference](../../skills/workrelay/references/execution.md).

## After supervised verification

Check for `state: verified` in [`supervise status`](../task-resume/usage.md#status). Set `RUN` to the returned `run` ID and `PROVIDER` to the original `codex` or `claude`. You need Git and authenticated GitHub CLI (`gh`).

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" finish --intake "$INTAKE" --provider "$PROVIDER" \
  --run "$RUN" --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

`finish` checks the final independent verification record against the commit you intend to submit. An intermediate pass or saved status alone cannot qualify a PR. For this workflow, keep using `finish --provider "$PROVIDER"` in place of `handoff` in the examples below. Both commands look up existing PRs by default.

<a id="조회--필요할-때만-생성"></a>

## Query first; create only if needed

Use Git and an authenticated GitHub CLI with `gh api --paginate --slurp` support. Set `SKILL_DIR` to the installed Node skill. Begin with a read-only query.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" handoff --intake "$INTAKE" --run "$RUN" --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

If a matching open PR exists, hand off that PR. The helper does not push if the remote work branch does not exist. **Only after confirming the user's publication request, repository visibility, actual access rights, both `origin` fetch and push URLs, the work branch, and the verified SHA**, push that commit normally to the named work branch. Do not push directly to the default branch, force-push, or automatically re-verify.

If the remote branch exists but has no PR, create one with a reviewed public title and body. `--publish` requests creation of this PR; it does not grant blanket authority from a profile.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" handoff --intake "$INTAKE" --run "$RUN" --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH" --publish --title "$REVIEWED_TITLE" --body-file "$REVIEWED_PR_BODY"
```

Prepare the body in a separate plain-text file outside the private records directory. Do not copy intake/verification files or raw logs. The command does not automatically edit, anonymize, or attach verification evidence to the PR body. It does not overwrite the body of an existing PR. For WorkRelay’s own development, use `Closes #ISSUE_NUMBER` when the PR completes the issue and `Refs #ISSUE_NUMBER` when publication or follow-up work remains. Follow the [project board and verified-merge policy](../github-project/workflow.md). General users finish handoff without a board, issue, or merge.

<a id="다시-실행할-때"></a>

## Resume safely

- Query again with the same task and branch. If a create response was lost, use the command without `--publish` to reconcile the existing attempt with the remote PR. If the command returns `unconfirmed`, preserve the attempt record and inspect the PR on GitHub before taking further action.
- A SHA mismatch, wrong destination, ambiguous candidate, draft or closed PR, or query failure is not a completed handoff. If access cannot be confirmed, do not create another PR. Do not switch branches to create a duplicate.
- Reuse the same PR URL on later verification runs for the same task. You may update an existing work branch with a newly verified commit, but do not open a replacement PR if the previously handed-off PR cannot be found.
- GitHub's create request accepts a branch, not a SHA. PR creation and a change to the remote HEAD cannot be locked into one operation. The helper therefore rechecks the remote ref and PR details rather than treating the create response as success. If the state changes during this check or cannot be queried, do not hand off.
- Keep detailed verification evidence private. On success, hand off the local record and output URL. GitHub cannot guarantee the PR remains open or at the same HEAD after the observation; query it again before subsequent work.

[WorkRelay skill](../../skills/workrelay/SKILL.md) · [Archived standalone-runner compatibility](../standalone-runner/archive.md)
