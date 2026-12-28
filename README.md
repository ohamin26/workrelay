# WorkRelay

[English](README.md) | [한국어](README.ko.md)

WorkRelay is a skill for **Codex and Claude Code**. It turns a chat message or file into a task with concrete checks, keeps a record you can return to, and helps you open a pull request for the exact commit that passed. You can start without a GitHub issue or project board.

<a id="1-내-환경에-설치"></a>

## 1. Install

Choose an edition first. Both require Node.js 22 or later with npm.

| What you want to do | How to install |
|---|---|
| Start a task from chat or a file and share verified work in a PR | Install Ruby and run `npx workrelay@1.2.0 init` in a terminal. [1.2.0 guide](https://github.com/ohamin26/workrelay/tree/v1.2.0) |
| Restart interrupted work, run an independent validator, automate repairs and resume from saved results | [Build and install the Node package](docs/installation/npm.md#build-and-install-from-source) on macOS or Linux. The `supervise` commands below use this edition. |

Choose **1. Codex / 2. Claude Code / 3. Both** (`둘 다`). Install once per user. To skip the menu, append `--agent codex`, `--agent claude-code`, or `--agent both` to `init`. Installation requires neither npm login nor GitHub CLI.

[Check installation and troubleshoot](docs/installation/quickstart.md) · [Upgrade and roll back](docs/installation/npm.md#upgrade-a-prior-npm-installation) · [npm package](https://www.npmjs.com/package/workrelay) · [GitHub releases](https://github.com/ohamin26/workrelay/releases/latest)

<a id="2-첫-작업-요청"></a>

## 2. Send your first request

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

If you started the task with `supervise run` in the **local Node build**, check `supervise status` first. If the supervisor also exited, follow the [recovery guide](docs/task-resume/usage.md) and use `supervise resume`. WorkRelay checks saved results before sending work and proceeds to any outstanding validation when it can confirm a completed turn.

## 3. Request a PR handoff

Specify the repository and base branch. Replace `OWNER/REPO` with the repository you chose.

```text
Do the review and put the findings in REVIEW.md. Check that the README is unchanged and every finding cites the relevant paragraph. Then open a PR against main in OWNER/REPO. Do not merge it.
```

Opening a PR requires Git, an authenticated GitHub CLI (`gh`), and repository access. See [PR handoff](docs/pr-handoff/usage.md) to check that the PR points to the verified commit. Merging and publishing a release require separate approval.

## Examples from the project

For [PR #38](https://github.com/ohamin26/workrelay/pull/38), we checked the WorkRelay 1.0.2 installation instructions in fresh home directories for Codex, Claude Code, and both together. Reinstalling left the files unchanged. The [verified commit](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0) changed only the four guides.

The [mobile browser test (in Korean)](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587) covered touch and keyboard focus and checked that the PR pointed to the tested commit.

[Installation troubleshooting](docs/installation/quickstart.md) · [Set up a task profile](docs/portable-intake/usage.md) · [Optional existing-runner compatibility and upgrade](docs/standalone-runner/archive.md) · [All documentation](docs/README.md)

## Contribute

Use the repository's [fork-and-PR contribution workflow](docs/github-project/workflow.md). WorkRelay's own source repository accepts changes through owner-reviewed pull requests; MIT licensing does not grant write access.

## License

WorkRelay is distributed under the [MIT License](LICENSE). The optional external tool pstack is not bundled and remains under its own license.
