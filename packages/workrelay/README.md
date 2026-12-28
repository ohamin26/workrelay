# WorkRelay

**English** · [한국어](https://github.com/ohamin26/workrelay/blob/main/packages/workrelay/README.ko.md)

WorkRelay is a skill for **Codex and Claude Code**. It turns a chat message or file into a task with concrete checks, keeps a record you can return to, and helps you open a pull request for the exact commit that passed. You can start without a GitHub issue or project board.

## Install

WorkRelay 2.0.0 requires Node.js 22 or later and npm. It supports macOS and glibc-based Linux on arm64 and x64. Run this command in a terminal.

```sh
npx workrelay@2.0.0 init
```

Choose **1. Codex / 2. Claude Code / 3. Both** (`둘 다`). Install once per user. Installation requires neither npm login nor GitHub CLI.

To skip the menu, run one of these commands.

```sh
npx workrelay@2.0.0 init --agent codex
npx workrelay@2.0.0 init --agent claude-code
npx workrelay@2.0.0 init --agent both
```

The installer leaves identical files in place and stops when an existing skill differs. Back up an earlier installation before replacing it. [Upgrade and rollback](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md#upgrade-a-prior-npm-installation)

If you built from source, set `WORKRELAY_TARBALL` to the absolute path of the archive and run this command. [Build from source](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md#build-and-install-from-source)

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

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

If you started the task with `supervise run`, check `supervise status` first. If the supervisor also exited, follow the [recovery guide](https://github.com/ohamin26/workrelay/blob/main/docs/task-resume/usage.md) and use `supervise resume`. WorkRelay checks saved results before sending work and proceeds to any outstanding validation when it can confirm a completed turn.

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
