# Installation troubleshooting

[English](quickstart.md) | [한국어](quickstart.ko.md)

<a id="설치-확인과-문제-해결"></a>

Start with [choosing an edition and installing](../../README.md#1-install). The npm 1.2.0 release and the local Node build share installation paths and chat commands. Their terminal commands differ.

## Confirm installation

Run **one** of these snippets in a terminal. If you installed both, check each path separately.

```sh
# Codex
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/workrelay"
```

```sh
# Claude Code
SKILL_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/workrelay"
```

Then check for the skill file.

```sh
ls "$SKILL_DIR/SKILL.md"
```

If the file exists, start a **new conversation** and try the [first request](../../README.md#2-send-your-first-request). Begin with `$workrelay` in Codex or `/workrelay` in Claude Code. Check that the response captures the request and the requirement to leave the original intact.

## Check the local Node installation

In the same terminal, run the commands below. If you installed `workrelay@1.2.0` from npm, use the [versioned guide](https://github.com/ohamin26/workrelay/blob/v1.2.0/docs/installation/quickstart.md).

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise --help &&
DEMO_DIR="$(mktemp -d)" &&
mkdir -m 700 "$DEMO_DIR/records" &&
cp "$SKILL_DIR/assets/document-review.example.json" "$DEMO_DIR/profile.json" &&
printf '%s\n' 'Review the README without changing it.' | \
  node "$SKILL_DIR/runtime/workrelay.cjs" intake \
    --profile "$DEMO_DIR/profile.json" --task readme-check --chat
```

Look for `run`, `resume`, and `status` in the help text, then `"task": "readme-check"` and `"type": "chat"` in the JSON. This previews intake in a temporary directory. Without `--record`, it saves no task record. It makes no model calls or GitHub requests.

## Common problems

| Symptom | What to check |
|---|---|
| `npx: command not found` | Install Node.js 22 or later with npm. In a new terminal, check `node --version` and `npx --version`. |
| Existing files differ and installation stops | [Back up the previous installation](npm.md#upgrade-a-prior-npm-installation) before replacing it, including a [GitHub beta](npm.md#reinstall-or-replace-a-github-beta). |
| Skill missing in chat | Check that the app and terminal agree on `CODEX_HOME` or `CLAUDE_CONFIG_DIR`, then start a new conversation. |
| `ruby: command not found` | The npm 1.2.0 release uses Ruby. Check `ruby --version` in the app's environment. |
| Missing `runtime/workrelay.cjs` | If you see `scripts/intake.rb`, you have the Ruby edition. [Build and install from source](npm.md#build-and-install-from-source) for Node commands. |
| Cannot load `flock.node` | Check `node -p "process.platform + '/' + process.arch"` and use an archive built on the matching platform. |
| An old task fails to open after an upgrade | Preserve its records and [restore the previous installation](npm.md#roll-back-or-resume-a-task). |

[Record a request](../portable-intake/usage.md) · [Resume a task](../task-resume/usage.md) · [Existing runner and pstack](../execution-routing/usage.md) · [Claude Code skills reference](https://code.claude.com/docs/en/skills#choose-where-skills-load)
