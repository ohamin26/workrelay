# Resume an interrupted task and find its GitHub PR

[English](usage.md) | [한국어](usage.ko.md)

When work is interrupted, run `resume-session` with the existing task slug **before** creating another `orchestrate` session. This command does not restore the previous conversation or restart an agent in the background. It identifies the same worktree and branch, then checks the PR's current state on GitHub.

## 1. Inspect the existing task

The example assumes `example-web` is registered in your configuration. Replace `OWNER/REPO` with the intended submission repository. Use the same configuration, repository ID, task slug, and agent as when the work started.

```sh
orchestrator resume-session --target OWNER/REPO example-web feature-resume-session
```

The current implementation targets PRs in the same repository on `github.com`. The worktree and session metadata must still exist, and both the fetch and push URL for `origin` must match the selected repository. Set the initial base to an actual GitHub branch, such as `main`; a tag, commit, or `origin/main` does not identify the PR destination. The GitHub CLI must support `gh api --paginate --slurp` and be authenticated to inspect the selected repository.

| Result (`status`) | Next action |
|---|---|
| `remote_head_missing` | The local worktree exists, but its remote task branch does not. Check the changes and publication authorization, then push that existing branch. Do not create a new task. |
| `no_pr` | The remote branch exists, but no matching PR was found. If the changes are ready to submit, use the explicit publication flow below. |
| `created` / `open` | Continue with the single PR in `prUrl`. If the process stopped before saving its URL locally, inspect the remote and recover it. |
| `head_changed` | Local, remote, and verified revisions differ. Do not publish or merge until the new revision has been verified. |
| `merged` / `closed` | The existing PR was merged or closed without merging. If `prHead` differs from `localHead`, local follow-up commits were not included. Do not automatically open a replacement PR. |
| `ambiguous` / `blocked` | Several candidates exist, or authentication/remote state could not be confirmed. Read `nextAction`. A lookup failure does not mean that no PR exists. |

The GitHub lookup emits JSON and atomically updates `*.json.resume` next to the session metadata. Read-only mode does not change the remote, but it does update this local record. If option/config errors or worktree ownership mismatches stop the command before the remote lookup, inspect the error and non-zero exit code. Even when a local record exists, PR existence is checked again remotely.

## 2. Publish a PR only when needed

This command does not verify changes or push them. Obtain the exact 40-character SHA of a commit that has **already been verified**, and confirm it is present on the specified remote branch. Pass that recorded SHA below; merely reading the current HEAD is not verification. Keep the PR body outside the working tree or use a committed file, and review its contents and audience first.

```sh
orchestrator resume-session --target OWNER/REPO \
  --verified-head "$VERIFIED_SHA" --open-pr \
  --title "Summary of verified changes" --body-file "$REVIEWED_PR_BODY" \
  example-web feature-resume-session
```

An existing matching PR is reused. If another PR for the same repository and task branch targets a different base, the command will not create a new one. If a creation response is lost, do not issue a second create request; read GitHub again. GitHub's PR creation API cannot atomically prevent an external push between checks. The command rechecks before and after creation; if a change is detected in that interval, do not report the new code as verified. **This command never merges.** For WorkRelay's own development PRs, see the separate [repository merge policy](../github-project/workflow.md).

[Issue #2 acceptance criteria (Korean)](acceptance.md) · [Orchestrator usage](../worktree-runner/usage.md)
