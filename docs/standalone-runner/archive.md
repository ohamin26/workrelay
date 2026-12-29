# Archived standalone runner: use and upgrade

[English](archive.md) | [한국어](archive.ko.md)

For WorkRelay itself, start with the [current npm installation guide](../installation/npm.md). This page is for projects already using `orchestrator`, the separate tool for Git worktrees and tmux sessions. Its archived source is tagged [`standalone-runner-v0.1.0`](https://github.com/ohamin26/workrelay/tree/standalone-runner-v0.1.0) at [commit `9e6631f`](https://github.com/ohamin26/workrelay/commit/9e6631f90e9f2d15bdaf795be2c0362c1798d733).

## Use an existing runner

Keep the existing installation, registration, linked worktree, configuration, prompts, and logs. If the tool is unavailable, follow your project's recovery procedure and keep the original session. Using a registered session grants no permission to move files, clean, commit, push, or merge. WorkRelay's intake and PR destination are set separately.

1. Pass the original registration file to `node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"`.
2. Before creating the verification plan, set a criterion that specifies the configured command. Run it from the registered linked worktree with no uncommitted changes. Use the criterion ID from the plan, a new unique run ID, and the original repository and task. The archived CLI is `bin/orchestrator`, and the configured validation script is `orchestration/validate-session.sh`.

```sh
RUNNER="/absolute/path/to/the/archived-checkout/bin/orchestrator"
export ORCHESTRATION_CONFIG="/absolute/path/to/your/existing/orchestration.config.yml"
"$RUNNER" validate-session \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criterion unit-tests --evidence-run "validation-1" \
  "$REPO_ID" "$TASK"
```

Dry runs and commands different from the configuration cannot be used as verification evidence. Keep the receipt and output private. The archived tool supports only the original plan. Use current verification for [revised criteria](../verification-evidence/usage.md).

To test compatibility, use temporary worktrees, settings, and logs. From the WorkRelay repository root, run `npm ci --ignore-scripts`, `npm run build`, then `npm run test:runner-compat -- "$RUNNER"`. The tests need Ruby and the [pinned fixture commit](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3) in local Git history.

## Upgrade or retire the old helper safely

1. Stop running commands. Save a byte-for-byte backup of the configuration and keep the exact source checkout, tag, and commit.
2. Compare files before making changes. Keep local edits, symlinks, and existing data out of any automatic replacement. Test one task with its original registration and configured command.
3. To roll back, restore the backed-up code and configuration. Keep registered worktrees, prompts, logs, and newer records in place. Moving sessions to another tool requires a separate migration.
