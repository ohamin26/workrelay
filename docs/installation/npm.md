# Install and update WorkRelay

[English](npm.md) | [한국어](npm.ko.md)

<a id="npm-설치기-하나의-스킬-세-가지-설치-선택"></a>

Install and sign in to Codex or Claude Code separately. WorkRelay adds a skill to the selected apps. Even if you install both, only the app you message runs the task.

WorkRelay 2.0.0 requires Node.js 22 or later and npm. It supports macOS and glibc-based Linux on arm64 and x64. The installer selects the bundled native lock module for your OS and CPU.

Starting with 2.0.0, the Node runtime replaces the Ruby scripts and supports automatic recovery and independent verification through `supervise`. Install Ruby separately if your own validator uses it. [1.2.0 guide](https://github.com/ohamin26/workrelay/tree/v1.2.0)

## Install from a terminal

<a id="터미널에서-설치"></a>

Install from npm with this command. To replace an existing installation, first follow the [upgrade steps](#upgrade-a-prior-npm-installation).

```sh
npx workrelay@2.0.0 init
```

Choose **1. Codex / 2. Claude Code / 3. Both** (shown as `둘 다` in the terminal). Skip the menu with `--agent codex`, `--agent claude-code`, or `--agent both`.

| Choice | Default skill directory | Invoke in a new conversation |
|---|---|---|
| Codex | `~/.codex/skills/workrelay` | `$workrelay …` |
| Claude Code | `~/.claude/skills/workrelay` | `/workrelay …` |
| Both | Both directories above | Only the host you message runs the task |

The installer honors custom `CODEX_HOME` and `CLAUDE_CONFIG_DIR`. The skill is bundled and is not fetched from GitHub. Installation does not require npm login or GitHub CLI. A PR handoff requires Git, authenticated `gh`, and destination access.

## Build and install from source

Build on macOS or Linux with the same OS and CPU architecture as the destination. You need Node.js 22 or later with npm, the Node headers and a C compiler. On macOS, install Command Line Tools if the compiler is missing. If the build cannot find `node_api.h`, set `WORKRELAY_NODE_INCLUDE` to the directory containing it. WorkRelay runs on Node. Install any other tools your validator needs separately.

If you already have the repository, go to its root and skip the clone step.

```sh
git clone https://github.com/ohamin26/workrelay.git
cd workrelay
```

Build the archive from the repository root.

```sh
npm ci --ignore-scripts &&
npm run build &&
WORKRELAY_BUILD_DIR=$(mktemp -d) &&
npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR" &&
WORKRELAY_VERSION=$(node -p "require('./packages/workrelay/package.json').version") &&
WORKRELAY_TARBALL="$WORKRELAY_BUILD_DIR/workrelay-$WORKRELAY_VERSION.tgz" &&
printf '%s\n' "$WORKRELAY_TARBALL"
```

Keep the archive path and the source commit from `git rev-parse HEAD`. This archive targets the OS and CPU you built it on. The installed skill includes `runtime/workrelay.cjs`, `runtime/flock.node`, and `runtime/NOTICE.txt`.

For an existing installation, go to [backup and replacement](#upgrade-a-prior-npm-installation) now. For a fresh installation, run this command in the same terminal. To skip the menu, append `--agent codex`, `--agent claude-code`, or `--agent both` to `init`.

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

[Check the installation](quickstart.md) · [Configure supervision and validation](../../skills/workrelay/references/supervision.md)

## Reinstall or replace a GitHub beta

<a id="재설치와-베타에서-교체"></a>

Reinstalling the same version leaves identical files unchanged. If the target contains edits, extra files, or a different or partial installation, WorkRelay stops without overwriting it. A GitHub CLI beta can differ because its `SKILL.md` includes source metadata. Do not force-replace a working beta. To migrate, pause ongoing work, back up the skill directory outside the host's search path, and then install. Keep profiles, task records, worktrees, and logs in place.

## Upgrade a prior npm installation

The installer stops when the files differ. Keep the old directory intact. Stop WorkRelay jobs and check that the provider processes have exited. Leave profiles, checkouts, records and logs in place.

To upgrade with the npm 2.0.0 package, download it to a temporary directory first. If you built from source, set `WORKRELAY_TARBALL` to the absolute path of that archive and skip this step.

```sh
WORKRELAY_BUILD_DIR=$(mktemp -d) &&
npm pack --ignore-scripts --pack-destination "$WORKRELAY_BUILD_DIR" workrelay@2.0.0 &&
WORKRELAY_TARBALL="$WORKRELAY_BUILD_DIR/workrelay-2.0.0.tgz"
```

This Bash example backs up the existing skill outside the search path before installing the archive. **Set `AGENT` on the first line to `codex` or `claude-code`.** To upgrade both, run it once per host and check each installation.

```bash
AGENT=codex
(
set -eu
case "$AGENT" in
  codex) TARGET="${CODEX_HOME:-$HOME/.codex}/skills/workrelay" ;;
  claude-code) TARGET="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/workrelay" ;;
  *) exit 1 ;;
esac
BACKUP_ROOT="$HOME/.workrelay-backups"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$BACKUP_ROOT/workrelay-$AGENT-$STAMP"

# Refuse links, missing installs, or a reused backup location.
case "${WORKRELAY_TARBALL:-}" in
  /*) test -f "$WORKRELAY_TARBALL" ;;
  *) echo 'Set WORKRELAY_TARBALL to the absolute path of the archive.' >&2; exit 1 ;;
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
    FAILED="$BACKUP_ROOT/workrelay-$AGENT-failed-$STAMP"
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
if ! npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent "$AGENT"; then
  restore_previous || echo "Inspect the preserved original at $BACKUP." >&2
  exit 1
fi
if ! test -d "$TARGET" || test -L "$TARGET" || ! test -f "$TARGET/SKILL.md" || test -L "$TARGET/SKILL.md"; then
  restore_previous || echo "Inspect the preserved original at $BACKUP." >&2
  exit 1
fi
printf 'New skill: %s\nBackup: %s\n' "$TARGET" "$BACKUP"
)
```

To reinstall the Ruby edition, follow the [1.2.0 installation guide](https://github.com/ohamin26/workrelay/blob/v1.2.0/docs/installation/npm.md).

### Roll back or resume a task

Verify the new install in a fresh conversation and retain the previous skill while any task still depends on it. To roll back the installation, stop running WorkRelay work, move the new skill out of the host's search path and restore the saved skill directory. Restore the previous command paths in any automation you changed. Keep the task records that already exist.

| Task state | How to proceed |
|---|---|
| Shared intake and plan, with no pending supervision or remote action | Use a compatible runtime. Preserve the original request, task ID, intake and plan. Validate the bound route and record a full verification with a fresh run ID if you had to seal the route. |
| A supervised task | [Check the latest status](../task-resume/usage.md#status). If the supervisor exited, use `supervise resume` with the same provider and validator. Restart and repair counts carry over. |
| PR creation or merge was submitted but the outcome is unconfirmed | Use the compatible runtime's `handoff`, `finish`, or `merge` without publication or merge approval flags to check the existing remote attempt. Keep its task, run and destination bindings. |
| Runtime rejects the record format or remote history cannot be confirmed | Stop writes. Keep the original records and recover the compatible runtime before proceeding. |

Rolling back the skill directory does not roll back a task. A Ruby installation may reject records owned by the Node supervisor. Keep both skill backups available outside their hosts' search paths, and confirm that every host and script that shares a task uses a compatible build before writing. [Execution routing and checkpoints](../../skills/workrelay/references/execution.md)

## Migrate scripts that call WorkRelay directly

Set `SKILL_DIR` to the installed skill directory. Replace direct Ruby calls using this table. `manage.rb`, `supervise.rb` and `finish.rb` were available in later source builds only, after npm 1.2.0. Check paths, IDs and approval flags with each command’s `--help`.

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

The npm archive supports macOS arm64 and x64, and glibc Linux arm64 and x64. A source-built archive works on the OS and CPU it was built for.
