# Choose a WorkRelay execution route for an existing project

[English](usage.md) | [한국어](usage.ko.md)

Use the default `native` route when the current agent can do the work. You can start without OMX, pstack, or Git.

## Route the existing intake

[Record the request once](../portable-intake/usage.md) and replace the example paths below. `route` selects how to work on that same request. It does not launch an agent.

```sh
SKILL_DIR="/path/to/skills/workrelay"
INTAKE="/path/to/private/records/TASK.intake.json"
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE"
```

## Selecting pstack

Pass the path to a trusted, already-installed Codex plugin and the skill you want the current agent to use. Verify the path yourself.

```sh
TRUSTED_PLUGIN_DIR="/path/to/installed/pstack-plugin"
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --method pstack \
  --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd
```

`--skill` also accepts `principle-prove-it-works`. WorkRelay stops if the requested path or skill is missing. The recorded plugin version and document digest cannot authenticate the installation's origin.

## Permission boundary

Keep sandboxing and credential restrictions in the host. `route` grants no commit, push, PR, merge, or release authority. Before publishing, [verify the result](../verification-evidence/usage.md) and [open a PR](../pr-handoff/usage.md).

## Reusing an existing orchestrator session

Use `--session` only with an already registered session. WorkRelay reuses the original implementer, branch, worktree, prompt, and logs, including when pstack is selected. See [execution methods and recovery](../../skills/workrelay/references/execution.md) for registration details and [previous versions and separate tools](../README.md#previous-versions) for archived resources.
