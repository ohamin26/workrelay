# Installation troubleshooting

[English](quickstart.md) | [한국어](quickstart.ko.md)

<a id="설치-확인과-문제-해결"></a>

Choose the published release or the local Node package before installing. Both work with Codex and Claude Code. OMX and pstack are optional. [Install WorkRelay](../../README.md#1-install) · [Build and install from source](npm.md#build-and-install-from-source)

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
| A different installation already exists | Back up the existing skill outside the host's skill search path before replacing it. [Upgrade steps](npm.md#upgrade-a-prior-npm-installation) · [Beta replacement](npm.md#reinstall-or-replace-a-github-beta) |
| Installed, but not visible | Check that you opened the host you installed to, check any custom host directory, and start a new conversation. |
| `ruby: command not found` during intake on published 1.2.0 | Install Ruby and check `ruby --version` in the environment used by the host. Local intake does not require GitHub login. |
| Node runtime fails to load its native module | Check the Node version and the archive's OS and CPU architecture against the host. Use a package built for that host. |

## Check the local Node installation

Set `SKILL_DIR` to the installed skill directory, then run `node "$SKILL_DIR/runtime/workrelay.cjs" supervise --help`. The installed Node package includes both this command and its native lock module. Before resuming a task across hosts, check that their builds and record formats are compatible. If a runtime rejects the records, preserve them and recover the compatible installation. [Rollback and task recovery](npm.md#roll-back-or-resume-a-task)

## Shared behavior and boundaries

- The same skill supports intake, verification records, and PR handoff. A real handoff needs Git, authenticated `gh`, and access to the destination repository. Installing WorkRelay does not authorize publishing work.
- [Connecting a worktree runner and pstack](../execution-routing/usage.md) is optional. The pstack route targets Codex; it does not promise compatibility with a Claude Code pstack plugin.
- Pause in-flight work and preserve records before changing versions. For a user install, follow the [backup-first upgrade and rollback steps](npm.md#upgrade-a-prior-npm-installation). Maintainers: see the paired [release guide](../self-hosting/rollout.md).

Official reference: [Claude Code skill locations and invocation](https://code.claude.com/docs/en/skills#choose-where-skills-load)
