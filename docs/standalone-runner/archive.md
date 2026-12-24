# Archived standalone runner: use and upgrade

[English](archive.md) | [한국어](archive.ko.md)

This is a compatibility guide for the optional, external worktree/tmux runner—not a prerequisite for WorkRelay. Basic intake, verification records, and PR handoff use the WorkRelay skill and do not require tmux, OMX, or the legacy session manager. The standalone runner was separated at [`standalone-runner-v0.1.0`](https://github.com/ohamin26/workrelay/tree/standalone-runner-v0.1.0), commit [`9e6631f`](https://github.com/ohamin26/workrelay/commit/9e6631f90e9f2d15bdaf795be2c0362c1798d733). Treat that tag as historical compatibility material; it is not the current WorkRelay release.

## Use an existing runner

If your project already has a configured runner, keep using that installation and its original linked worktree. Do not create a replacement session or move its config, worktree, prompts, or logs as part of a WorkRelay upgrade. The archived CLI entry point is `bin/orchestrator`; the script used for configured validation is `orchestration/validate-session.sh`.

WorkRelay can optionally bind to an existing registered session. For runner evidence, freeze the matching configured command in the criterion before creating the verification plan, then run the runner against the task's bound, clean linked worktree. The command shape is:

```sh
RUNNER="/absolute/path/to/the/archived-checkout/bin/orchestrator"
export ORCHESTRATION_CONFIG="/absolute/path/to/your/existing/orchestration.config.yml"
"$RUNNER" validate-session \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criterion unit-tests --evidence-run "validation-1" \
  "$REPO_ID" "$TASK"
```

Replace the example criterion and evidence-run ID with the frozen criterion ID and a new unique run ID; `REPO_ID` and `TASK` must identify the same configured repository/task registered for the session. Do not substitute a command different from the frozen configuration. A dry run, changed/dirty worktree, or unconfigured command is not accepted as runner evidence. Keep the resulting receipt/output private. See the [verification evidence guide](../verification-evidence/usage.md) for the result format and validation limits.

Registered-session compatibility preserves the existing configured linked worktree and its associated prompts/logs. It does not make the runner the owner of WorkRelay's intake or PR destination, and it does not authorize moving, cleaning, committing, pushing, or merging. If that runner is unavailable, use the original project/operator recovery procedure; do not reconstruct its state from a new session.

For the first binding, pass the original registration file to `node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"`, then run the validation above.

The optional compatibility test uses a temporary worktree, configuration and logs. From the WorkRelay source root, run `npm ci --ignore-scripts`, `npm run build` and `npm run test:runner-compat -- "$RUNNER"`. This test requires Ruby and the [pinned compatibility commit](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3) in your local Git history.

## Upgrade or retire the old helper safely

The npm WorkRelay package and the runner are separate products. The published `workrelay@1.1.0` contains skill version `0.6.0`; the skill's own `skills/workrelay/VERSION` is independent of the npm version. The standalone CLI was removed from the current source checkout; neither the 1.0.3 nor the 1.1.0 npm package contains it. Runner users should keep their existing runner checkout/configuration separate from the skill installation.

This archived evidence producer reads only the original plan. It cannot certify [revised criteria](../verification-evidence/usage.md). Never use the archived helpers to submit an amended task.

Before replacing or retiring an old helper, stop its active commands and preserve a byte-for-byte backup of its configuration plus the exact checkout/tag/commit. Keep existing registered worktrees, prompts, logs, and private WorkRelay records in place. Compare the proposed files before changing anything; do not auto-overwrite local edits, symlinks, or existing data. Validate one existing task using its original registration and frozen command. Rollback means restoring the backed-up helper code/configuration—not deleting/recreating worktrees or overwriting newer records. This guide does not provide a migration that converts runner sessions to a new session manager.

For install/upgrade of the current skill package, follow the [npm installation guide](../installation/npm.md); it has its own backup and no-auto-overwrite safeguards. Do not use the archived runner's version as the WorkRelay npm version.
