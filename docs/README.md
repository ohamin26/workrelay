# WorkRelay documentation

**English** | [한국어](README.ko.md)

New to WorkRelay? Start with the [installation command and first request](../README.md). If you already use the skill, pick the guide for the next step of your task.

## Install and use the skill

| I want to… | Guide |
|---|---|
| Install for Codex, Claude Code, or both | [npm installer](installation/npm.md) · [Check an installation or troubleshoot](installation/quickstart.md) |
| Start a task from chat or a file and decide where its PR goes | [Profiles and task intake](portable-intake/usage.md) |
| Choose the current agent, pstack, or bind an existing session | [Execution routing](execution-routing/usage.md) |
| Continue after a conversation or supervisor stops | [Resume a task](task-resume/usage.md) · [Run Codex or Claude Code with an independent validator](../skills/workrelay/references/supervision.md) |
| Define success and preserve the evidence | [Verification plans and results](verification-evidence/usage.md) |
| Hand off the exact commit that passed verification | [GitHub PR handoff](pr-handoff/usage.md) |
| Merge a specific PR when separately authorized | [Verified merge](verified-merge/usage.md) |
| Preserve an existing standalone runner | [Archived runner compatibility and upgrade](standalone-runner/archive.md) |

## Project and contributor references

These guides describe the skill, contribution, release workflow, and the optional external runner. You do not need a GitHub Project, tmux, OMX, or the archived runner to use WorkRelay. English guides are the default; select the linked Korean edition at the top of each guide.

- [Architecture review and engine decision](architecture/review.md) · [Phased refactoring plan](architecture/roadmap.md).
- **Design and acceptance:** [PR workflow design](pr-workflow/design.md) · [archived runner guide](standalone-runner/archive.md).
- **Measurement:** [Six balanced rounds of Codex and WorkRelay](benchmark/balanced.md) · [From failed verification to a confirmed PR](benchmark/segments.md) · [Reusing tests and commits](benchmark/recovery.md) · [Independent feedback during a model turn](benchmark/live.md) · [Repair guidance and full task timing](benchmark/repair.md) · [Task automation and verification reliability](benchmark/efficient.md) · [Supervised recovery before and after](benchmark/supervised.md) · [Proxy interventions and elapsed time](benchmark/operator.md) · [Recovery, repair and PR handoff](benchmark/long.md) · [Three Codex workflows on real npm packages](benchmark/projects.md) · [Stale PR checks and short local tasks](benchmark/comparison.md).
- **Contributions:** [issue and PR workflow](github-project/workflow.md) · [branch naming](github-project/branch-naming.md).
- **Release operations:** [current package release checks](self-hosting/rollout.md) · [historical v1.0.0 release record](self-hosting/stable/release.md).

## Adding documentation

Keep project documentation under `docs/<feature>/` and link new guides from this index. Use plain `.md` for the default English guide and `.ko.md` for its Korean edition; link the pair near the top of each page. Keep design rationale, instructions, and verification evidence in their respective guides rather than duplicating them. Private prompts, credentials, local paths and raw execution logs do not belong in the documentation.
