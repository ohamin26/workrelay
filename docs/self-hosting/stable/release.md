# WorkRelay v1.0.0 installation, upgrade, and rollback

[English](release.md) | [한국어](release.ko.md)

<a id="workrelay-v100-설치업그레이드복귀"></a>


> **Historical release record:** This guide records the original `v1.0.0` release and its exact commands, versions, SHAs, and results. These are not instructions or approval for a later release. Safety gates remain useful, but for a newer version use that version's release docs and explicitly approve the exact artifact.

For current skill installation and optional existing-runner compatibility, use the [current npm install guide](../../installation/npm.md) and [archived standalone runner guide](../../standalone-runner/archive.md). The runner has since been separated; this page's runner-era steps are historical only.

The historical [GitHub v1.0.0 release](https://github.com/ohamin26/workrelay/releases/tag/v1.0.0) and [npm workrelay@1.0.0](https://www.npmjs.com/package/workrelay/v/1.0.0) were published. Check commit, integrity, and installation evidence in [issue #11](https://github.com/ohamin26/workrelay/issues/11).

For normal usage see the [Codex and Claude Code quick start](../../../README.md#1-install). The manual install below is **release validation for the default Codex path**, not the normal installation command for both hosts.

<a id="무엇이-달라지는가"></a>

## What changes

Beta runner/skill behavior and record format were retained. The common skill includes the full MIT license and adds an [npm installer](https://github.com/ohamin26/workrelay/blob/40b445941f90ad739e74f0dd006126e9b4b5c0e1/docs/installation/npm.md). Release units were GitHub `v1.0.0` and npm `workrelay@1.0.0`. Internal skill version (`0.5.0`) and the existing runner package version are separate. Do not identify an installation by the skill's `VERSION` alone. Upgrading from alpha (`0.3.0`) also adds implementer routing and conditional merge helper.

| Tested path | Result and boundary |
|---|---|
| Empty skill directory → candidate | Installed only the skill from tag. Recorded file request, plan, and owner; marked verification `interrupted`. A new process resumed with the same intake/plan and recorded `completed`. Existing record filenames/content stayed unchanged around routing lookup. |
| Alpha → beta → candidate | Completed beta verification with intake/plan made on alpha. Resumed another task interrupted on beta using the same owner on candidate. Original request, profile, and existing records were byte-preserved. |
| Candidate → archived beta → archived alpha | Compared file bytes and executable bits to each original. Restored beta validated a beta task; restored alpha validated a task **started on alpha** using its existing plan. This does not mean alpha supports every record/feature added later on beta. |
| Two external profiles | [Document review](https://github.com/ohamin26/workrelay/issues/9#issuecomment-7297413108) preserved source in a folder without Git and handed off a report PR. [Development task](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587) preserved existing worktree/prompts/logs/pstack and handed off a feature PR. Both used the same unmodified public beta. |

Test environment: macOS, Ruby 4.0.5, Node 22, Git 2.55. Host tools were shared but user homes, skill directories, and records were isolated. This did not test fresh-OS installation or automatic skill discovery in the agent UI. Intake, plans, and records use Ruby standard library. Git and authenticated `gh` are required for GitHub PR handoff. pstack and an existing tmux runner are optional; ordinary tasks do not require OMX. Automatic publishing, general-purpose automatic merge, and every OS/version combination are not guaranteed.

<a id="깨끗한-설치"></a>

## Clean installation

Run in **Bash**. Choose the exact tag and trusted commit first. Values below are for the historical stable release. When checking another version, change both values **together**.

~~~bash
set -eu
umask 077
TAG=v1.0.0
EXPECTED=40b445941f90ad739e74f0dd006126e9b4b5c0e1
SOURCE_URL=https://github.com/ohamin26/workrelay.git
SOURCE=$(mktemp -d)
git clone --quiet --branch "$TAG" --depth 1 "$SOURCE_URL" "$SOURCE"
test "$(git -C "$SOURCE" rev-parse HEAD)" = "$EXPECTED"
test "$(git -C "$SOURCE" rev-parse "refs/tags/$TAG^{commit}")" = "$EXPECTED"
ROOT=${CODEX_HOME:-"$HOME/.codex"}
DEST="$ROOT/skills/workrelay"
mkdir -p "$ROOT/skills"
STAGE=$(mktemp -d "$ROOT/workrelay-stage.XXXXXXXX")
cp -R "$SOURCE/skills/workrelay" "$STAGE/new"
diff -qr "$SOURCE/skills/workrelay" "$STAGE/new"
# If already installed, stop here and use the upgrade procedure.
test ! -e "$DEST" && test ! -L "$DEST" || exit 1
mv "$STAGE/new" "$DEST"
ruby "$DEST/scripts/intake.rb" --help
~~~

For a real first task, follow the [profile/intake example](https://github.com/ohamin26/workrelay/blob/40b445941f90ad739e74f0dd006126e9b4b5c0e1/docs/portable-intake/usage.md). Keep profiles, inputs, and `records/` outside skill installation. Run intake → verification plan → owner lookup. **On resume, do not create another intake or plan.** Re-run `route.rb --intake "$INTAKE"` using original receipt; record results against frozen plan with a new run ID per the [verification guide](https://github.com/ohamin26/workrelay/blob/40b445941f90ad739e74f0dd006126e9b4b5c0e1/docs/verification-evidence/usage.md). If a PR already exists, use [same-PR lookup](https://github.com/ohamin26/workrelay/blob/40b445941f90ad739e74f0dd006126e9b4b5c0e1/docs/pr-handoff/usage.md) to check URL, target, and verified SHA.

<a id="이미-설치한-경우-교체와-복귀"></a>

## Existing installation: upgrade and rollback

1. Finish or stop running verification/handoff/merge actions. Do not run helpers from different versions concurrently. Identify and back up old tag/SHA and private profile/input/record locations. Do not move original runner config, worktree, prompts, or logs.
2. Use the installation example only through **`diff -qr`** to prepare new code. Do not automatically replace a symlink or destination containing local changes/records. One operator performs the two moves on the same filesystem. If interrupted before move two, old installation is at `$STAGE/previous`.

   ~~~bash
   set -eu
   test -d "$DEST" && test ! -L "$DEST" || exit 1
   test ! -e "$STAGE/previous" && test ! -L "$STAGE/previous" || exit 1
   mv "$DEST" "$STAGE/previous"
   mv "$STAGE/new" "$DEST" || { mv "$STAGE/previous" "$DEST"; exit 1; }
   ~~~

3. Resume one existing task with its original intake/plan. Confirm behavior and do-not-change scope. If needed, inspect existing PR **read-only**. Stop if old records changed beyond a new run ID or required behavior is absent. Keep `$STAGE` and old version SHA private.
4. **Rollback:** Ensure helpers stopped, then restore the original directory below. This swaps skill code only; it does not undo records, remote PRs, or merges. Never overwrite newer records with old backup. Recheck a previously working task on the original version. Resume tasks requiring a newer record format only with a supporting version. In a new shell, set `DEST`/`STAGE` to the **absolute paths saved during upgrade**.

   ~~~bash
   set -eu
   test -d "$STAGE/previous" && test ! -L "$STAGE/previous" || exit 1
   test -d "$DEST" && test ! -L "$DEST" || exit 1
   test ! -e "$STAGE/withdrawn" && test ! -L "$STAGE/withdrawn" || exit 1
   mv "$DEST" "$STAGE/withdrawn"
   mv "$STAGE/previous" "$DEST" || { mv "$STAGE/withdrawn" "$DEST"; exit 1; }
   ~~~

<a id="릴리스-담당자-확인"></a>

## Release-owner checks

The original list documents v1.0.0 and is **historical evidence, not standing publication approval**.

1. From the exact clean merge SHA, run both existing npm suites and `npm run test:workrelay-package`. With a local-only (never pushed) candidate tag, test installation/resume/upgrade/rollback above.
2. Build from that same SHA using the [package guide](https://github.com/ohamin26/workrelay/blob/40b445941f90ad739e74f0dd006126e9b4b5c0e1/docs/installation/npm.md). Inspect tarball file list, actual manifest version, and SHA-512 (SRI); record full source SHA in issue #11. Publish the **exact verified .tgz**. Never publish root's existing `worktree-orchestrator` package or a source subdirectory.
3. **Before separate approval, do not publish to npm, create a remote tag, or create any GitHub Release (including drafts).** Approval must name GitHub repository/tag/full SHA and official npm package/version/tarball SRI. Verify npm publisher identity/authority, no version/tag conflicts, and exact MIT license text in source, tarball, and installed skill. Never alter old beta tags. If name, contents, or SHA differ, stop and obtain fresh approval.
4. After approval, publish both artifacts from the same release unit. In a fresh GitHub clone verify tag → approved SHA and stable Release → tag. Compare npm registry version/integrity. If only one side succeeds, do not call the release complete; inspect remote state without deleting or overwriting versions/tags.
5. Only after both sides verify, update README installation instructions to the verified npm version and test from an empty home. Record links, remote SHA, and integrity in issue #11.

**For any future release, replace historical gate results with fresh evidence and explicit approval for the exact artifact.** Follow the current release process, not old issue #11, v1.0.0 command, SHA, or SRI.
