# Merge only a specifically approved, verified PR

[English](usage.md) | [한국어](usage.ko.md)

**Get separate approval for the repository, PR, and verified commit before merging.** If the request was only to open a PR, return the open PR's URL.

## Read-only preflight and authorized merge

Use the same clean checkout and branch used to open the PR. Set `RUN` to the unique latest passing verification that matches the current plan and commit.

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

If the lookup reports `approval_required`, wait for separate approval. Pass the approved PR URL and commit SHA, then run the merge command **once**. If HEAD changes, reverify the commit and get fresh approval.

```sh
APPROVED_PR_URL="https://github.com/OWNER/REPO/pull/123"
APPROVED_FULL_SHA="0123456789abcdef0123456789abcdef01234567"
node "$SKILL_DIR/runtime/workrelay.cjs" merge --intake "$INTAKE" --run "$RUN" \
  --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH" \
  --approve-pr "$APPROVED_PR_URL" --approve-head "$APPROVED_FULL_SHA"
```

If the response is lost, check GitHub with the original lookup before proceeding. Do not repeat the merge command. Finish after confirming the actual remote merge SHA.

## Supported scope

`merge` supports squash merges within the same GitHub.com repository. The target branch needs a ruleset requiring resolved review threads and strict, up-to-date required CI. The signed-in account must be able to confirm there are no bypass actors.

<details>
<summary>When the merge command stops</summary>

- A newer or same-second valid verification blocks an earlier pass. Record a strictly later passing run. Preserve malformed or unorderable records and investigate.
- The helper stops when branch protection is absent, classic branch protection applies, a merge queue is enabled, or review data is incomplete.
- GitHub's API can pin HEAD but cannot also pin the base commit. Coordinate so no one retargets the PR, rewrites base history, or changes protection during the merge. [GitHub merge API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request)

</details>

[Repository-specific approval](../github-project/workflow.md) applies only to WorkRelay's own development. See the [merge reference](../../skills/workrelay/references/merge.md) for detailed checks.
