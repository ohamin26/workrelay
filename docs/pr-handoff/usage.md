# Hand Off a Verified Commit as a PR

[English](usage.md) | [한국어](usage.ko.md)

<a id="검증된-커밋을-pr로-인계하기"></a>

Look up the PR first. A `handed_off` result with `prUrl` confirms an open PR that matches the selected repository, branches, and verified commit.

<a id="무엇을-준비하나"></a>

## Prerequisites

- [A repository and base branch explicitly selected by the user](../portable-intake/usage.md)
- The unique latest verification that matches the current plan and the commit to submit. Set `RUN` to the ID of that run with state `completed` and every required check passed.
- A clean Git checkout (`SUBMIT_CHECKOUT`), work branch (`WORK_BRANCH`), and authenticated GitHub CLI with `gh api --paginate --slurp` support.

<a id="조회--필요할-때만-생성"></a>

## Query first; create only if needed

Set `SKILL_DIR` to the installed skill and `INTAKE` to the request record.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" handoff --intake "$INTAKE" --run "$RUN" --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

Use the URL if a matching PR exists. If the remote work branch is missing, verify the user's push request, actual permissions, repository visibility, both `origin` URLs, the branch, and the verified SHA. Push normally to the work branch. Avoid direct pushes to the default branch and force-pushes.

If the branch exists without a PR, confirm permission to create it and review the public title and body. Keep the body in a separate file outside the private records directory and omit raw logs and private records.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" handoff --intake "$INTAKE" --run "$RUN" --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH" --publish --title "$REVIEWED_TITLE" --body-file "$REVIEWED_PR_BODY"
```

## After supervised verification

When [`supervise status`](../task-resume/usage.md#status) reports `verified`, use its `run` ID and the original provider, `codex` or `claude`. `finish` checks the final independent verification against the commit to submit.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" finish --intake "$INTAKE" --provider "$PROVIDER" \
  --run "$RUN" --checkout "$SUBMIT_CHECKOUT" --branch "$WORK_BRANCH"
```

Continue to use `finish --provider "$PROVIDER"` in place of `handoff`. Add `--publish` with the reviewed title and body only after permission.

<a id="다시-실행할-때"></a>

## Resume safely

If PR creation loses its response or returns `unconfirmed`, repeat the lookup without `--publish` using the same task and branch. Keep records until you can confirm a single matching open PR. Drafts and closed PRs do not count. Reuse that PR for the same task and investigate if it disappears before taking further action.

<details>
<summary>Verification records, registered sessions, and WorkRelay development</summary>

- A newer or same-second valid run blocks an earlier pass. Record a strictly later passing run. Preserve unreadable or unorderable records and investigate before proceeding.
- The helper supports branches in the same repository on github.com. If only a file hash was verified, record a new verification for the actual 40-character commit SHA. A registered session must use its original linked worktree. [Execution reference](../../skills/workrelay/references/execution.md)
- For WorkRelay's own development, use `Closes #ISSUE_NUMBER` when the PR finishes the issue and `Refs #ISSUE_NUMBER` when release or follow-up work remains. [Repository PR and board policy](../github-project/workflow.md)

</details>
