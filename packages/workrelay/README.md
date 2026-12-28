# WorkRelay

**English** · [한국어](https://github.com/ohamin26/workrelay/blob/main/packages/workrelay/README.ko.md)

WorkRelay is a skill for **Codex and Claude Code**. It turns a chat message or file into a task with concrete checks, keeps a record you can return to, and helps you open a pull request for the exact commit that passed. You can start without a GitHub issue or project board.

## Install

This guide covers the **Node package built from source**. If you installed `workrelay@1.2.0` from npm, see the [1.2.0 guide](https://github.com/ohamin26/workrelay/tree/v1.2.0).

Use Node.js 22 or later with npm on the same OS and CPU architecture used to build this package. It supports macOS and Linux. Set `WORKRELAY_TARBALL` to the absolute path of the tarball you built. Install the host you plan to use before running the initializer. [Build and package from source](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md#build-and-install-from-source)

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

Choose **1. Codex**, **2. Claude Code**, or **3. Both** (shown as `둘 다` in the terminal). Installation is per user, so you do not need to repeat it for each project. It does not require npm login, GitHub CLI, or GitHub credentials.

To skip the menu, run just one of these commands.

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent codex
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent claude-code
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent both
```

The installer leaves an identical existing skill unchanged. It refuses to overwrite a different or partial installation. Back up the existing skill before an upgrade. [Upgrade and rollback](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md#upgrade-a-prior-npm-installation)

## Start a task

Open your project, start a **new conversation** and paste the matching example into the chat.

**Codex**

```text
$workrelay Review this README's installation instructions. Keep the original intact and cite the paragraph behind each finding. For now, just record the request. Do not open a PR.
```

**Claude Code**

```text
/workrelay Review this README's installation instructions. Keep the original intact and cite the paragraph behind each finding. For now, just record the request. Do not open a PR.
```

This example stops after intake. Specify the project folder and a private location for task records, then check that keeping the original intact is one of the requirements. No tmux or OMX setup is needed.

### Resume an interrupted task

Before closing a conversation, ask WorkRelay to save a checkpoint.

> Save the decisions, failed attempts, last check and next step. Tell me the task ID and where you saved the records.

In a new conversation, give the same task ID and records location and ask to continue. Keep the original request, too. By default, intake saves only its hash.

If you started the task with `supervise run` in the **local Node build**, check `supervise status` first. If the supervisor also exited, follow the [recovery guide](https://github.com/ohamin26/workrelay/blob/main/docs/task-resume/usage.md) and use `supervise resume`. WorkRelay checks saved results before sending work and proceeds to any outstanding validation when it can confirm a completed turn.

## Request a PR handoff

Specify the repository and base branch. Replace `OWNER/REPO` with the repository you chose.

```text
Do the review and put the findings in REVIEW.md. Check that the README is unchanged and every finding cites the relevant paragraph. Then open a PR against main in OWNER/REPO. Do not merge it.
```

Opening a PR requires Git, an authenticated GitHub CLI (`gh`), and repository access. See [PR handoff](https://github.com/ohamin26/workrelay/blob/main/docs/pr-handoff/usage.md) to check that the PR points to the verified commit. Merging and publishing a release require separate approval.

## Examples from the project

For [PR #38](https://github.com/ohamin26/workrelay/pull/38), we checked the WorkRelay 1.0.2 installation instructions in fresh home directories for Codex, Claude Code, and both together. Reinstalling left the files unchanged. The [verified commit](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0) changed only the four guides.

The [mobile browser test (in Korean)](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587) covered touch and keyboard focus and checked that the PR pointed to the tested commit.

For troubleshooting and beta replacement, see the [installation guide](https://github.com/ohamin26/workrelay/blob/main/docs/installation/quickstart.md) and [npm installation guide](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md). Read the [full documentation](https://github.com/ohamin26/workrelay/blob/main/docs/README.md), browse the [GitHub repository](https://github.com/ohamin26/workrelay), or [report an issue](https://github.com/ohamin26/workrelay/issues).

## License

MIT. See the included `LICENSE` file. The optional external pstack tool is not bundled and remains under its own license.
