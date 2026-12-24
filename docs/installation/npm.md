# npm installer: one skill, three installation choices

[English](npm.md) | [한국어](npm.ko.md)

<a id="npm-설치기-하나의-스킬-세-가지-설치-선택"></a>

To install WorkRelay release `1.2.0`, use the versioned command below. Requirements: Node.js 22 or later (including `npx`) and Ruby. WorkRelay installs the same skill for Codex and Claude Code; it does not install or sign you in to either host.

## Install from a terminal

<a id="터미널에서-설치"></a>

```sh
npx workrelay@1.2.0 init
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

## Upgrade a prior npm installation

Installing a newer package does **not** overwrite a different installed skill. For example, the package command includes its version, but the initializer safely stops when a 1.0.2 skill is already in the target directory. Do not delete that directory or retry with force.

Upgrade one host at a time and keep a private backup outside its skill search path. The following Bash example upgrades Codex's default path; for Claude Code, replace `~/.codex/skills/workrelay` with `~/.claude/skills/workrelay` and `codex` with `claude-code`. Custom `CODEX_HOME` or `CLAUDE_CONFIG_DIR` installations require their corresponding configured path instead. Stop the host's active WorkRelay work first.

```bash
set -eu
TARGET="$HOME/.codex/skills/workrelay"
BACKUP_ROOT="$HOME/.workrelay-backups"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$BACKUP_ROOT/workrelay-$STAMP"

# Refuse links, missing installs, or a reused backup location.
test -d "$TARGET"
test ! -L "$TARGET"
test -f "$TARGET/SKILL.md"
test ! -L "$TARGET/SKILL.md"
test ! -e "$BACKUP"
test ! -L "$BACKUP"
if test -L "$BACKUP_ROOT" || { test -e "$BACKUP_ROOT" && ! test -d "$BACKUP_ROOT"; }; then
  echo "Backup path is not a real directory: $BACKUP_ROOT" >&2
  exit 1
fi
mkdir -m 700 -p "$BACKUP_ROOT"
test -d "$BACKUP_ROOT"
test ! -L "$BACKUP_ROOT"
chmod 700 "$BACKUP_ROOT"
mv "$TARGET" "$BACKUP"

# Restore the exact prior directory if installation fails.
restore_previous() {
  if test -e "$TARGET" || test -L "$TARGET"; then
    FAILED="$BACKUP_ROOT/workrelay-failed-$STAMP"
    if test -e "$FAILED" || test -L "$FAILED"; then
      echo "Original remains at $BACKUP; partial installation remains at $TARGET. Resolve these paths manually." >&2
      return 1
    fi
    mv "$TARGET" "$FAILED" || return 1
  fi
  mv "$BACKUP" "$TARGET" || return 1
  echo "Upgrade failed; original installation restored at $TARGET. The backup path $BACKUP is no longer present." >&2
  if test -n "${FAILED:-}"; then
    echo "Partial new installation preserved at $FAILED" >&2
  fi
}
if ! npx --yes workrelay@1.2.0 init --agent codex; then
  restore_previous || echo "Inspect the preserved original at $BACKUP." >&2
  exit 1
fi
if ! test -d "$TARGET" || test -L "$TARGET" || ! test -f "$TARGET/SKILL.md" || test -L "$TARGET/SKILL.md"; then
  restore_previous || echo "Inspect the preserved original at $BACKUP." >&2
  exit 1
fi
printf 'New skill: %s\nBackup: %s\n' "$TARGET" "$BACKUP"
```

Use the exact version you intend to install in both the package command and release reference. This move-and-install procedure is reversible on the same filesystem: to roll back after checking the new version, move the new target aside and restore the saved directory. Do not remove the backup until the new installation is confirmed in a fresh conversation and no prior task depends on its version. The installer refuses collisions by design.

When upgrading a task begun with a `0.5.0` skill, preserve its original intake, profile, and frozen plan. The current skill requires an explicit execution-route binding: if the task has no sealed route, repeat its original `route.rb --intake ...` command and options to validate/seal it, then record a fresh verification run with a new run ID. Older completion runs do not qualify under the new route binding; do not rewrite the request or plan to make an old run appear current. See [execution routing](../execution-routing/usage.md) and the [execution reference](../../skills/workrelay/references/execution.md).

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

Run `npm run test:workrelay-package` to test host selection, reinstall, conflict handling, and initial use. Packing is not publishing. Maintainers: follow the [release guide](../self-hosting/rollout.md) ([한국어](../self-hosting/rollout.ko.md)).

## Node migration candidate for maintainers

The published release still requires Ruby. Build the private candidate on the target OS and CPU using Node.js 22 and the development dependencies. From the repository root, run the following commands to test Codex, Claude Code, and both together in temporary homes. The test also interrupts and resumes an installed supervisor.

```sh
npm run build
node --test tests/qualification/install.test.cjs
```

Keep the test homes and task records separate from your active installation. See the [candidate checks and remaining migration criteria](../../tests/qualification/README.ko.md) (Korean).

## Compatibility

Validated on macOS and Linux CI; Windows has not been validated.
