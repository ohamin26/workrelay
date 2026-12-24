# WorkRelay

**English** · [한국어](https://github.com/ohamin26/workrelay/blob/main/packages/workrelay/README.ko.md)

WorkRelay helps you turn a chat or file request into a clear task, verify the result against observable criteria, and hand off a pull request. You can start without a GitHub issue or project board.

## A real PR: do the install instructions work?

- **Request:** Update the English and Korean install guides for WorkRelay 1.0.2. The change should touch documentation only.
- **Check:** The installer was tested with an empty home directory for each choice: Codex, Claude Code, and both. Each installed the skill only where requested. Running the installer again left the files unchanged.
- **Result:** [PR #38](https://github.com/ohamin26/workrelay/pull/38) changed four documentation files and no code. Open [the verified commit, `f17e087`](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0), to see exactly what was submitted for review.

For a feature rather than a docs change, see the [mobile browser case (in Korean)](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587): the checks covered touch and keyboard focus, and the feature PR pointed to the commit that passed.

## Install

The local WorkRelay package requires Node.js 22 or later with npm on the same OS and CPU architecture used to build it. It supports macOS and Linux. Set `WORKRELAY_TARBALL` to the absolute path of the tarball you built. Install the host you plan to use before running the initializer. [Build and package from source](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md#build-and-install-from-source)

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

Choose **1. Codex**, **2. Claude Code**, or **3. Both** (shown as `둘 다` in the terminal). Installation is per user, so you do not need to repeat it for each project. It does not require npm login, GitHub CLI, or GitHub credentials.

To choose without the interactive menu:

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent codex
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent claude-code
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init --agent both
```

The installer leaves an identical existing skill unchanged. It refuses to overwrite a different or partial installation. Back up the existing skill before an upgrade. The already published npm 1.2.0 package uses Ruby and has its own installation instructions. [Upgrade and rollback](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md#upgrade-a-prior-npm-installation) · [WorkRelay 1.2.0](https://github.com/ohamin26/workrelay/tree/v1.2.0)

## Start a task

Open the project you want to work in, start a **new conversation** in your chosen agent, and paste the matching example below. The prompt belongs in the chat—not in your terminal.

**Codex**

```text
$workrelay Review this README's setup instructions. Do not edit the original. For every missing step, cite the paragraph that supports the finding. First record the request only; do not open a pull request.
```

**Claude Code**

```text
/workrelay Review this README's setup instructions. Do not edit the original. For every missing step, cite the paragraph that supports the finding. First record the request only; do not open a pull request.
```

The example stops after intake. Before doing the work, agree on the project folder, a private location for task records, the observable completion criteria, and what must not change. Installing WorkRelay does not authorize it to edit, publish, commit, or open a pull request.

## Resume an interrupted task

Ask WorkRelay to save the decisions, failed approaches, last check and next action in a private checkpoint. In the next conversation, give the same task ID and records location and ask to recover the checkpoint. [Task checkpoints](https://github.com/ohamin26/workrelay/blob/main/skills/workrelay/references/execution.md#task-checkpoints)

Intake stores a fingerprint by default. To recover a non-sensitive request later, explicitly permit retention while the original is available. You can confirm the repository and base branch later without granting permission to publish or merge.

## Hand off a result

When you are ready for implementation, specify the deliverable, what must remain unchanged, and the repository and base branch for the pull request. For example:

```text
Keep the original README unchanged and create a separate review report. Check that every finding cites its source paragraph, then open a pull request against OWNER/REPO's main branch. Do not merge it.
```

Replace `OWNER/REPO` with the destination you chose. Opening a pull request requires Git, authenticated GitHub CLI (`gh`), and access to that repository. A PR handoff is separate from merge approval.

For troubleshooting and beta replacement, see the [installation guide](https://github.com/ohamin26/workrelay/blob/main/docs/installation/quickstart.md) and [npm installation guide](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md). Read the [full documentation](https://github.com/ohamin26/workrelay/blob/main/docs/README.md), browse the [GitHub repository](https://github.com/ohamin26/workrelay), or [report an issue](https://github.com/ohamin26/workrelay/issues).

## License

MIT. See the included `LICENSE` file. The optional external pstack tool is not bundled and remains under its own license.
