# npm installer: one skill, three installation choices

[English](npm.md) | [한국어](npm.ko.md)

<a id="npm-설치기-하나의-스킬-세-가지-설치-선택"></a>

The published WorkRelay `1.2.0` release requires Node.js 22 or later with npm and Ruby. For the Node runtime in this repository, build a local package for your platform. Both installers add the same skill to the selected host. Install and authenticate the host separately. [Build and install from source](#build-and-install-from-source) · [WorkRelay 1.2.0 documentation](https://github.com/ohamin26/workrelay/tree/v1.2.0)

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

## Build and install from source

Build on macOS or Linux with the same CPU architecture as the destination. Building requires Node.js 22 or later with npm, the Node headers and a C compiler for the native lock module. On macOS, install the Command Line Tools if the compiler is missing. The installed WorkRelay runtime uses Node. Provide any interpreter or tools required by your separate validator.

Run these commands from the repository root. The installer prompts for a host. To skip the prompt, add `--agent codex`, `--agent claude-code`, or `--agent both`.

```sh
npm ci --ignore-scripts &&
npm run build &&
WORKRELAY_BUILD_DIR=$(mktemp -d) &&
npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR" &&
WORKRELAY_VERSION=$(node -p "require('./packages/workrelay/package.json').version") &&
WORKRELAY_TARBALL="$WORKRELAY_BUILD_DIR/workrelay-$WORKRELAY_VERSION.tgz" &&
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

Keep the absolute tarball path and its source commit for upgrades and rollback. The archive includes `runtime/workrelay.cjs`, `runtime/flock.node`, and `runtime/NOTICE.txt` in the skill directory. The local archive and the published Ruby release may carry the same version number. Use the exact archive or release you intend to install.

## Reinstall or replace a GitHub beta

<a id="재설치와-베타에서-교체"></a>

Reinstalling the same version leaves identical files unchanged. If the target contains edits, extra files, or a different or partial installation, WorkRelay stops without overwriting it. A GitHub CLI beta can differ because its `SKILL.md` includes source metadata. Do not force-replace a working beta. To migrate, pause ongoing work, back up the skill directory outside the host's search path, and then install. Keep profiles, task records, worktrees, and logs in place.

## Upgrade a prior npm installation

Installing a newer package does **not** overwrite a different installed skill. For example, the package command includes its version, but the initializer safely stops when a 1.0.2 skill is already in the target directory. Do not delete that directory or retry with force.

Keep a private backup of each host's skill outside its search path. Before switching both hosts or shared automation, stop their WorkRelay jobs and check that running children have exited. Keep profiles, checkouts and task records in place. Verify the command paths used by scheduled jobs and direct automation before resuming shared tasks.

The Bash example upgrades Codex at its configured path using the local Node tarball. Set `WORKRELAY_TARBALL` to its absolute path. For Claude Code, use the configured `CLAUDE_CONFIG_DIR` or its default `~/.claude` and select `--agent claude-code`.

```bash
set -eu
TARGET="${CODEX_HOME:-$HOME/.codex}/skills/workrelay"
BACKUP_ROOT="$HOME/.workrelay-backups"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$BACKUP_ROOT/workrelay-$STAMP"

# Refuse links, missing installs, or a reused backup location.
case "${WORKRELAY_TARBALL:-}" in
  /*) test -f "$WORKRELAY_TARBALL" ;;
  *) echo 'Set WORKRELAY_TARBALL to the absolute path of the local archive.' >&2; exit 1 ;;
esac
case "$TARGET" in
  /*) ;;
  *) echo 'The configured skill directory must be absolute.' >&2; exit 1 ;;
esac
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
if ! npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent codex; then
  restore_previous || echo "Inspect the preserved original at $BACKUP." >&2
  exit 1
fi
if ! test -d "$TARGET" || test -L "$TARGET" || ! test -f "$TARGET/SKILL.md" || test -L "$TARGET/SKILL.md"; then
  restore_previous || echo "Inspect the preserved original at $BACKUP." >&2
  exit 1
fi
printf 'New skill: %s\nBackup: %s\n' "$TARGET" "$BACKUP"
```

For the published 1.2.0 package, follow its versioned upgrade procedure. [Release installation guide](https://github.com/ohamin26/workrelay/blob/v1.2.0/docs/installation/npm.md)

### Roll back or resume a task

Verify the new install in a fresh conversation and retain the previous skill while any task still depends on it. To roll back the installation, stop running WorkRelay work, move the new skill out of the host's search path and restore the saved skill directory. Restore the previous command paths in any automation you changed. Keep the task records that already exist.

| Task state | How to proceed |
|---|---|
| Shared intake and plan, with no pending supervision or remote action | Use a compatible runtime. Preserve the original request, task ID, intake and plan. Validate the bound route and record a full verification with a fresh run ID if you had to seal the route. |
| Running or awaiting a decision | Resume with the same compatible supervisor, provider and recorded options. Supply the matching wait ID and approval reference when required. Preserve the existing repair count. |
| PR creation or merge was submitted but the outcome is unconfirmed | Use the compatible runtime's `handoff`, `finish`, or `merge` without publication or merge approval flags to check the existing remote attempt. Keep its task, run and destination bindings. |
| Runtime rejects the record format or remote history cannot be confirmed | Stop writes. Keep the original records and recover the compatible runtime before proceeding. |

Rolling back the skill directory does not roll back a task. A Ruby installation may reject records owned by the Node supervisor. Keep both skill backups available outside their hosts' search paths, and confirm that every host and script that shares a task uses a compatible build before writing. [Execution routing and checkpoints](../../skills/workrelay/references/execution.md)

## Migrate scripts that call WorkRelay directly

Set `SKILL_DIR` to the root of the installed Node skill. Replace the Ruby invocation as shown and keep the original arguments, including paths, IDs, and separate approval flags.

| Prior entry point | Installed Node command |
|---|---|
| `ruby "$SKILL_DIR/scripts/intake.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" intake` |
| `ruby "$SKILL_DIR/scripts/request.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" request` |
| `ruby "$SKILL_DIR/scripts/destination.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" destination` |
| `ruby "$SKILL_DIR/scripts/route.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" route` |
| `ruby "$SKILL_DIR/scripts/verify.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" verify` |
| `ruby "$SKILL_DIR/scripts/feedback.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" feedback` |
| `ruby "$SKILL_DIR/scripts/status.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" status` |
| `ruby "$SKILL_DIR/scripts/checkpoint.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" checkpoint` |
| `ruby "$SKILL_DIR/scripts/manage.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" manage` |
| `ruby "$SKILL_DIR/scripts/supervise.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" supervise` |
| `ruby "$SKILL_DIR/scripts/handoff.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" handoff` |
| `ruby "$SKILL_DIR/scripts/finish.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" finish` |
| `ruby "$SKILL_DIR/scripts/merge.rb"` | `node "$SKILL_DIR/runtime/workrelay.cjs" merge` |

Check each updated command in an isolated installation before switching active work. Keep trusted external validators and frozen runner commands as approved. If an external validator uses Ruby, continue to supply its interpreter. Live verification still requires macOS isolation. Linux supervision with automatic live verification runs the full independent check after the worker exits. [Supervision and validator protocol](../../skills/workrelay/references/supervision.md)

## Maintainers: local package test

After installing the development dependencies and building, run the installation checks from the repository root. The tests use temporary homes for Codex, Claude Code and both, and check recovery from the installed runtime.

```sh
npm run test:workrelay-package
node --test tests/qualification/install.test.cjs
```

Keep test homes and records separate from your active installation. The local build produces a tarball. Publishing is a separate procedure. [Release guide](../self-hosting/rollout.md)

## Compatibility

macOS and Linux have installation and regression checks in CI. The Node archive includes a platform-specific native module, so use an archive built for the destination OS and CPU architecture.
