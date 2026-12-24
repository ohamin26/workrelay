# Installation troubleshooting

[English](quickstart.md) | [한국어](quickstart.ko.md)

<a id="설치-확인과-문제-해결"></a>

Start with the [one-line install in the README](../../README.md#1-install). The same skill works in Codex and Claude Code; OMX and pstack are optional and not required for installation.

## Confirm installation

Open a **new conversation** in the selected host and try the [README first-request example](../../README.md#2-send-your-first-request).

| Host | Check the entry point in a terminal | Invoke in a new conversation |
|---|---|---|
| Codex | `ls ~/.codex/skills/workrelay/SKILL.md` | `$workrelay` followed by your request |
| Claude Code | `ls ~/.claude/skills/workrelay/SKILL.md` | `/workrelay` followed by your request |

These paths are defaults; a custom host configuration can use a different directory. File presence confirms installation. A new conversation confirms the host can use the skill. Keep private profiles and records outside the skill directory.

## Common problems

| Symptom | What to do |
|---|---|
| `npx: command not found` | Install Node.js 22 or later (with npm/npx), open a new terminal, and check `node --version` and `npx --version`. |
| A different installation already exists | Do not force-overwrite. Follow [the safe upgrade steps](npm.md#upgrade-a-prior-npm-installation) for a published npm version, or [beta replacement](npm.md#reinstall-or-replace-a-github-beta) for a GitHub CLI beta. |
| Installed, but not visible | Check that you opened the host you installed to, check any custom host directory, and start a new conversation. |
| `ruby: command not found` during intake | Install Ruby and check `ruby --version` in the environment used by the host. Local intake does not require GitHub login. |

## Checking a development installation

If the skill contains `runtime/workrelay.cjs`, it is a [migration candidate](npm.md). Check it with `node "$SKILL_DIR/runtime/workrelay.cjs" supervise --help` in its test home. Before resuming a task across hosts, check that the builds and record formats match. If a runtime rejects another version’s records, preserve them and use the installation that created the task to inspect it.

## Shared behavior and boundaries

- The same skill supports intake, verification records, and PR handoff. A real handoff needs Git, authenticated `gh`, and access to the destination repository. Installing WorkRelay does not authorize publishing work.
- [Connecting a worktree runner and pstack](../execution-routing/usage.md) is optional. The pstack route targets Codex; it does not promise compatibility with a Claude Code pstack plugin.
- Pause in-flight work and preserve records before changing versions. For a user install, follow the [backup-first upgrade and rollback steps](npm.md#upgrade-a-prior-npm-installation). Maintainers: see the paired [release guide](../self-hosting/rollout.md).

Official reference: [Claude Code skill locations and invocation](https://code.claude.com/docs/en/skills#choose-where-skills-load)
