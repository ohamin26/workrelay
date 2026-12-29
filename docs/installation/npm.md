# Install and update WorkRelay

[English](npm.md) | [한국어](npm.ko.md)

<a id="npm-설치기-하나의-스킬-세-가지-설치-선택"></a>

<a id="compatibility"></a>

**WorkRelay 2.0.0** · Node.js 22+ and npm · macOS or glibc Linux (arm64, x64)

[Update](#upgrade-a-prior-npm-installation) · [Roll back](#roll-back-or-resume-a-task) · [Build from source](#build-and-install-from-source)

## Install from a terminal

<a id="터미널에서-설치"></a>

```sh
npx workrelay@2.0.0 init
```

Choose an app from the menu, or append `--agent codex`, `--agent claude-code`, or `--agent both` to skip it.

| Choice | Default skill directory | Invoke in a new conversation |
|---|---|---|
| Codex | `~/.codex/skills/workrelay` | `$workrelay …` |
| Claude Code | `~/.claude/skills/workrelay` | `/workrelay …` |
| Both | Both directories above | The app you message runs the task |

Sign in to Codex or Claude Code and [check the installation](quickstart.md) in a **new chat**. The installer respects `CODEX_HOME` and `CLAUDE_CONFIG_DIR`.

Installation requires neither an npm login nor GitHub CLI. To [open a PR](../pr-handoff/usage.md), you need Git, authenticated GitHub CLI (`gh`), and write access.

<a id="재설치와-베타에서-교체"></a>
<a id="reinstall-or-replace-a-github-beta"></a>

## Upgrade a prior npm installation

The installer leaves identical files in place and stops on changed, extra, or missing files. Follow these steps for an earlier version or a GitHub beta.

**1. Stop active work.** Confirm that WorkRelay and its agent processes have exited. Keep the old skill intact and leave profiles, repositories, records, and logs in place.

**2. Download the package.** For a local build, set `WORKRELAY_TARBALL` to the absolute archive path and skip to step 3.

```sh
WORKRELAY_BUILD_DIR=$(mktemp -d) &&
npm pack --ignore-scripts --pack-destination "$WORKRELAY_BUILD_DIR" workrelay@2.0.0 &&
WORKRELAY_TARBALL="$WORKRELAY_BUILD_DIR/workrelay-2.0.0.tgz"
```

**3. Back up and replace the skill.** The script moves the old folder to `~/.workrelay-backups` and tries to restore it if installation fails.

<details>
<summary>Bash script for backup and installation</summary>

Set `AGENT` on the first line to `codex` or `claude-code`. Run this in the **same terminal as step 2**. To update both, check the first installation before running it again for the other app.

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

</details>

**4. [Verify the installation](quickstart.md) in a new chat.** Keep the backup until all work started with the old version is complete.

### Roll back or resume a task

Stop active work, move the new skill outside `skills`, and restore the backup to its original path. Revert any changes to command paths in your automation.

**Restoring a skill leaves task records unchanged.** An older version may reject newer records. Check compatibility in every app and script that shares the task before writing to those records.

| Task state | How to proceed |
|---|---|
| Shared intake and plan, with no pending supervision or remote action | Use a compatible runtime. Preserve the original request, task ID, intake and plan. Validate the bound route and record a full verification with a fresh run ID if you had to seal the route. |
| A supervised task | [Check the latest status](../task-resume/usage.md#status). If the supervisor exited, use `supervise resume` with the same provider and validator. Restart and repair counts carry over. |
| PR creation or merge was submitted but the outcome is unconfirmed | Use the compatible runtime's `handoff`, `finish`, or `merge` without publication or merge approval flags to check the existing remote attempt. Keep its task, run and destination bindings. |
| Runtime rejects the record format or remote history cannot be confirmed | Stop writes. Keep the original records and recover the compatible runtime before proceeding. |

[Previous versions](../README.md#previous-versions) · [Execution and checkpoints](../../skills/workrelay/references/execution.md) · [Automatic recovery](../../skills/workrelay/references/supervision.md)

## Build and install from source

Match the target OS and CPU architecture. You need Node headers and a C compiler. On macOS, install Command Line Tools. If the build cannot find `node_api.h`, set `WORKRELAY_NODE_INCLUDE` to its directory.

Skip this step if you already have the repository.

```sh
git clone https://github.com/ohamin26/workrelay.git
cd workrelay
```

Build in the repository root. Save the printed path and the commit from `git rev-parse HEAD`.

```sh
npm ci --ignore-scripts &&
npm run build &&
WORKRELAY_BUILD_DIR=$(mktemp -d) &&
npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR" &&
WORKRELAY_VERSION=$(node -p "require('./packages/workrelay/package.json').version") &&
WORKRELAY_TARBALL="$WORKRELAY_BUILD_DIR/workrelay-$WORKRELAY_VERSION.tgz" &&
printf '%s\n' "$WORKRELAY_TARBALL"
```

[Back up an existing installation](#upgrade-a-prior-npm-installation) before replacing it. For a fresh installation, run this in the same terminal.

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

## Maintainers: local package test

After building, run these checks at the repository root. They test installation and recovery in temporary home directories for Codex, Claude Code, and both together.

```sh
npm run test:workrelay-package
node --test tests/qualification/install.test.cjs
```

[Release checks](../self-hosting/rollout.md)

<a id="migrate-scripts-that-call-workrelay-directly"></a>

<details>
<summary>Update automation that calls Ruby scripts directly</summary>

Set `SKILL_DIR` to the installed skill folder. Only source builds after npm 1.2.0 included `manage.rb`, `supervise.rb`, and `finish.rb`. Check paths, IDs, and approval flags with each command’s `--help`.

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

Test each change in a separate environment. Keep the approved validators and commands, including Ruby if your validator needs it. [Live verification](../../skills/workrelay/references/supervision.md) requires macOS isolation. On Linux, WorkRelay runs the full independent check after the agent exits.

</details>
