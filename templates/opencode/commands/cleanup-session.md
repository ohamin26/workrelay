---
description: Safely clean up an orchestration session
agent: build
---

Clean up an orchestration session after the human has reviewed the diff, validation summary, and integration/discard decision.

User arguments:

```text
$ARGUMENTS
```

## Required syntax

```text
/cleanup-session [--keep-session] [--keep-branch] [--keep-prompts] [--remove-branch] [--force] [--agent <agent>] <repo> <task-slug>
```

Examples:

```text
/cleanup-session example-web feature-reservation-flow
/cleanup-session --keep-session example-web feature-reservation-flow
/cleanup-session --keep-branch example-web feature-reservation-flow
/cleanup-session --keep-prompts example-web feature-reservation-flow
```

`--agent` is optional and defaults to `opencode`.

## Option meaning

- `--keep-session`: remove the worktree without killing the tmux session.
- `--keep-branch`: keep the local branch after worktree handling. Cleanup only deletes the recorded session branch when the workspace configuration permits it. Keep the original naming configuration when cleaning up a legacy session.
- `--keep-prompts`: keep generated `prompts/<repo>/<task-slug>.md` and `prompts/<repo>/<task-slug>.context.md`. By default cleanup deletes them because they are session-scoped artifacts.
- `--remove-branch`: deprecated compatibility option. Branch deletion is already the default.
- `--force`: remove a dirty worktree. Use only when the human intentionally discards local changes.
- `--agent`: select a future supported agent adapter. Defaults to `opencode`.

There is intentionally no `--legacy-no-metadata` or equivalent escape hatch. Cleanup must fail closed when session metadata is missing or mismatched; metadata-less legacy sessions require manual inspection before any manual cleanup.

## Execution rules

1. Parse `$ARGUMENTS` using the required syntax above. If `--agent` is omitted, use `opencode`.
2. If any required field is missing, stop and show the required syntax. Do not guess.
3. Do not infer the repo from free-form text.
4. Before using `--force`, explicitly state that dirty worktree changes may be discarded.
5. Do not read `.env*`, `*.pem`, API keys, tokens, certificates, keystores, `google-services.json`, `GoogleService-Info.plist`, or provisioning profiles.
6. Do not commit, push, merge, cherry-pick, patch, or squash.
7. Run cleanup through the orchestrator with an explicit `ORCHESTRATION_CONFIG` value.
8. Do not invent or pass unsupported legacy/no-metadata cleanup flags.

## Command to run

Before cleanup, discover the config path explicitly by walking upward from the current working directory until `orchestration.config.yml` is found. If no config is found, stop and explain that the command must be run from inside a workspace with `orchestration.config.yml`.
Use the discovered path as `<config-path>` below. Do not rely on implicit config discovery for global commands.

After parsing the arguments, run this shell command with proper quoting and only the options the user explicitly provided:

```bash
ORCHESTRATION_CONFIG="<config-path>" {{ORCHESTRATOR_COMMAND}} cleanup-session [--keep-session] [--keep-branch] [--keep-prompts] [--remove-branch] [--force] [--agent <agent>] <repo> <task-slug>
```

Then report:

- cleanup exit status
- whether the worktree was removed or refused
- whether the tmux session was killed or kept
- whether the local branch was deleted or preserved
- whether generated prompt/context files were deleted or preserved
