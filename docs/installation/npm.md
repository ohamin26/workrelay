# npm installer: one skill, three installation choices

[English](npm.md) | [한국어](npm.ko.md)

<a id="npm-설치기-하나의-스킬-세-가지-설치-선택"></a>

The official [npm package](https://www.npmjs.com/package/workrelay/v/1.0.1) is version `1.0.1`. Requirements: Node.js 22 or later (including `npx`) and Ruby. WorkRelay installs the same skill for Codex and Claude Code; it does not install or sign you in to either host.

## Install from a terminal

<a id="터미널에서-설치"></a>

```sh
npx workrelay@1.0.1 init
```

Choose **1. Codex / 2. Claude Code / 3. Both** (shown as `둘 다` in the terminal). Skip the menu with `--agent codex`, `--agent claude-code`, or `--agent both`.

| Choice | Default skill directory | Invoke in a new conversation |
|---|---|---|
| Codex | `~/.codex/skills/workrelay` | `$workrelay …` |
| Claude Code | `~/.claude/skills/workrelay` | `/workrelay …` |
| Both | Both directories above | Only the host you message runs the task |

The installer honors custom `CODEX_HOME` and `CLAUDE_CONFIG_DIR`. The skill is bundled and is not fetched from GitHub. Installation does not require npm login or GitHub CLI. A PR handoff requires Git, authenticated `gh`, and destination access.

## Reinstall or replace a GitHub beta

<a id="재설치와-베타에서-교체"></a>

Reinstalling the same version leaves identical files unchanged. If the target contains edits, extra files, or a different or partial installation, WorkRelay stops without overwriting it. A GitHub CLI beta can differ because its `SKILL.md` includes source metadata. Do not force-replace a working beta. To migrate, pause ongoing work, back up the skill directory outside the host's search path, and then install. Keep profiles, task records, worktrees, and logs in place.

## Maintainers: local package test

Run from the repository root in Bash. This uses a temporary home and offline npm cache.

```bash
set -eu
LAB=$(mktemp -d)
VERSION=$(node -p "require('./packages/workrelay/package.json').version")
npm run pack:workrelay -- --out-dir "$LAB"
(
  export HOME="$LAB/home" CODEX_HOME="$LAB/home/.codex" CLAUDE_CONFIG_DIR="$LAB/home/.claude"
  export npm_config_cache="$LAB/npm-cache" npm_config_userconfig="$LAB/empty.npmrc"
  mkdir -p "$HOME"
  cd "$HOME"
  npm exec --offline --yes --package="$LAB/workrelay-$VERSION.tgz" -- workrelay init --agent both
)
```

Run `npm run test:workrelay-package` to test host selection, reinstall, conflict handling, and initial use. Packing is not publishing. The maintainer [release guide](../self-hosting/stable/release.md) is Korean-only.

## Compatibility

Validated on macOS and Linux CI; Windows has not been validated.
