# Choose a WorkRelay execution route for an existing project

[English](usage.md) | [한국어](usage.ko.md)

The default agent is enough for many tasks; you do not need OMX, pstack, or Git just to begin. If a project already uses worktrees, prompts, or logs, keep that setup. First create one [intake record](../portable-intake/usage.md), then use the [shipped execution-route commands and examples](../../skills/workrelay/references/execution.md) to decide **who works, where, and how**.

| Situation | Implementer | What stays in use |
|---|---|---|
| Profile uses the default `native` method | Current agent | Intake source and selected workspace |
| Select `pstack` | Current agent | Same intake source and one skill from the selected installation |
| Specify `--session` | Implementer registered in the existing session | Original task branch, worktree, prompt, and logs. Adding pstack does not change the implementer. |

## Route the existing intake

Use the **same recorded intake** for every route; `route` selects/binds an implementer but does not launch one. Replace the example absolute paths with your actual paths.

```sh
SKILL_DIR="/path/to/skills/workrelay"
INTAKE="/path/to/private/records/TASK.intake.json"

# Current agent, using the selected workspace and original request.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE"

# Same agent, following one skill from an already-installed, trusted Codex pstack plugin.
TRUSTED_PLUGIN_DIR="/path/to/installed/pstack-plugin"
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --method pstack \
  --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd

# Bind to the implementer already recorded in this worktree session.
SESSION_METADATA="/path/to/private/session-registration.json"
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"
```

`--skill` also accepts `principle-prove-it-works`. For a pstack-assisted registered session, combine `--session "$SESSION_METADATA"` with the same explicit `--method pstack --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd` options. Do not trust a path from the intake text. The command confirms the binding; it does not start or dispatch the implementer.

For binding and legacy recovery details—including the distinction between an unsealed existing route and no route record—see the [execution reference](../../skills/workrelay/references/execution.md). The standalone legacy session runner is not a WorkRelay handoff.

## Selecting pstack

The current adapter checks the Codex pstack port's [plugin manifest](https://github.com/michael-denyer/pstack-claude/blob/main/.codex-plugin/plugin.json) and the selected `skills/<name>/SKILL.md`. It does not search for a same-named Unix executable or install a package. It records the plugin version and the selected document's hash; this is **not** signature verification of the installation's provenance. If the explicit installation path or selected skill is missing, the route fails closed instead of falling back to another method.

## Reusing an existing orchestrator session

Set `workspace.mode=worktree` and make `workspace.path` point to the actual worktree. Pass the existing runner's original local registration JSON (permissions `0600`) to `--session`. WorkRelay checks the runner configuration and record paths, Git's linked worktree and branch, and the original prompt's request fingerprint. The runner's recorded request must match, or the original prompt file itself must be the intake source.

The original user-owned file and directory are used in place. WorkRelay does not copy registration data or prompts to make the session look new, and it does not read log contents.

## Permission boundary

This route identifies prepared paths. It does not revoke the existing host's permissions or create a new sandbox. It grants no commit, push, PR, merge, or release authority to the implementer. Keep sandboxing and credential restrictions in the host. To publish a result, use [verification](../verification-evidence/usage.md) and [PR handoff](../pr-handoff/usage.md) after implementation.

Skill version `0.4.0` reads intake records from the alpha that had no method field as `native`. New profiles using the method field require a newer skill. The skill version and GitHub release tag are separate.
