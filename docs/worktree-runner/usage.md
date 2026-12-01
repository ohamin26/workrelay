# Orchestrator usage

[English](usage.md) | [한국어](usage.ko.md)

```bash
orchestrator orchestrate <repo> <task-slug> --request "<request>"
orchestrator validate-session <repo> <task-slug>
orchestrator cleanup-session <repo> <task-slug>
orchestrator status
orchestrator resume-session --target OWNER/REPO <repo> <task-slug>
```

For workspaces using Codex, set `agents.default: codex` and `agents.allowAutoStart: [codex]` in the workspace config. `orchestrate` prepares a worktree and a tmux session; add `--start-agent` to actually launch Codex in that worktree. A generated prompt's agent field names the selected CLI, not the model or a successful launch. The Codex adapter uses the local Codex model and permission settings. Existing sessions retain their original agent; specify their recorded agent with `--agent` for validation and cleanup.

The shipped example uses typed task slugs such as `feature-resume-session`; see the [branch naming guide (Korean)](../github-project/branch-naming.md) for examples and migration.

Use repo ids from the target project's `orchestration.config.yml`. Generated artifacts stay under the configured workspace roots: worktrees, prompts, logs, docs, and sessions.

To recover an existing branch and PR, see [resume-session](../task-resume/usage.md). GitHub changes require explicit publication options; this command never commits, pushes, or merges.

Cleanup is metadata-gated and deletes only session-owned artifacts recorded in session metadata. Integration, commit, merge, deploy, and final completion decisions remain human-controlled.
