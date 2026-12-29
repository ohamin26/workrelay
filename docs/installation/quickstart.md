# Installation troubleshooting

[English](quickstart.md) | [한국어](quickstart.ko.md)

<a id="설치-확인과-문제-해결"></a>

[Install WorkRelay 2.0.0](npm.md) · [Update](npm.md#upgrade-a-prior-npm-installation) · [Previous versions](../README.md#previous-versions)

## Confirm installation

Try the [first request](../../README.md#2-send-your-first-request) in a **new chat**. Start with `$workrelay` in Codex or `/workrelay` in Claude Code. Check that the record includes the request and the requirement to keep the original intact.

<details>
<summary>Check the installation path in a terminal</summary>

Run the snippet for your app. If you installed both, check each path separately.

```sh
# Codex
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/workrelay"
```

```sh
# Claude Code
SKILL_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/workrelay"
```

The following command should print the path to `SKILL.md`.

```sh
ls "$SKILL_DIR/SKILL.md"
```

</details>

<a id="check-the-local-node-installation"></a>
<a id="check-the-node-runtime"></a>

<details>
<summary>Test WorkRelay without calling a model</summary>

Run this in the terminal where you set `SKILL_DIR` above.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise --help &&
DEMO_DIR="$(mktemp -d)" &&
mkdir -m 700 "$DEMO_DIR/records" &&
cp "$SKILL_DIR/assets/document-review.example.json" "$DEMO_DIR/profile.json" &&
printf '%s\n' 'Review the README without changing it.' | \
  node "$SKILL_DIR/runtime/workrelay.cjs" intake \
    --profile "$DEMO_DIR/profile.json" --task readme-check --chat
```

Expect `run`, `resume`, and `status` in the help text, then `"task": "readme-check"` and `"type": "chat"` in the JSON. This previews a request in a temporary folder without saving a task or contacting GitHub.

</details>

## Common problems

| Symptom | What to check |
|---|---|
| Skill missing in chat | Check that the app and terminal agree on `CODEX_HOME` or `CLAUDE_CONFIG_DIR`, then start a new chat. |
| `npx: command not found` | Install Node.js 22+ with npm. Check `node --version` and `npx --version` in a new terminal. |
| Existing files differ | [Back up the installed skill before replacing it](npm.md#upgrade-a-prior-npm-installation). |
| Missing `runtime/workrelay.cjs` | If you see `scripts/intake.rb`, you have an [older version](../README.md#previous-versions). [Update](npm.md#upgrade-a-prior-npm-installation) to use Node.js commands. |
| Cannot load `flock.node` | Check `node -p "process.platform + '/' + process.arch"` against the [supported platforms](npm.md#compatibility). Local builds must match your OS and CPU. |
| An old task fails to open | Preserve its records and [restore the previous installation](npm.md#roll-back-or-resume-a-task). |

[Start a task](../portable-intake/usage.md) · [Resume a task](../task-resume/usage.md) · [Choose a tool](../execution-routing/usage.md) · [Claude Code skills reference](https://code.claude.com/docs/en/skills#choose-where-skills-load)
