# WorkRelay documentation

**English** | [한국어](README.ko.md)

New to WorkRelay? Start with the [installation command and first request](../README.md). If you already use the skill, pick the guide for the next step of your task.

## Install and use the skill

| I want to… | Guide |
|---|---|
| Install for Codex, Claude Code, or both | [npm installer](installation/npm.md) · [Check an installation or troubleshoot](installation/quickstart.md) |
| Start a task from chat or a file and decide where its PR goes | [Profiles and task intake](portable-intake/usage.md) |
| Choose the current agent, pstack, or an existing worktree session | [Execution routing](execution-routing/usage.md) |
| Define success and preserve the evidence | [Verification plans and results](verification-evidence/usage.md) |
| Hand off the exact commit that passed verification | [GitHub PR handoff](pr-handoff/usage.md) |
| Merge a specific PR when separately authorized | [Verified merge](verified-merge/usage.md) |
| Operate the optional runner or resume an interrupted session | [Worktree runner](worktree-runner/usage.md) · [Resume a session](task-resume/usage.md) |

## Project and contributor references

These guides describe the optional worktree runner, design, contribution, and release workflow. You do not need a GitHub Project or the runner to use the portable skill. English guides are the default; select the linked Korean edition at the top of each guide.

- **Design and acceptance:** [PR workflow design](pr-workflow/design.md) · [runner architecture](worktree-runner/overview.md) · [session-resume acceptance criteria](task-resume/acceptance.md).
- **Contributions:** [issue and PR workflow](github-project/workflow.md) · [branch naming](github-project/branch-naming.md).
- **Release operations:** [rollout sequence](self-hosting/rollout.md) · [evidence checklist](self-hosting/checklist.md) · [beta rehearsal](self-hosting/beta/rehearsal.md) · [stable install and rollback](self-hosting/stable/release.md).

## Adding documentation

Keep project documentation under `docs/<feature>/` and link new guides from this index. Use plain `.md` for the default English guide and `.ko.md` for its Korean edition; link the pair near the top of each page. Keep design rationale, instructions, and verification evidence in their respective guides rather than duplicating them. Deployment templates belong in `templates/`; private prompts, credentials, local paths and raw execution logs do not belong in the documentation.
