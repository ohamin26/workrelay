# WorkRelay

[English](README.md) | [한국어](README.ko.md)

WorkRelay is a reusable skill for **Codex and Claude Code**. It turns a chat or file request into explicit acceptance criteria, records verification evidence, and hands a verified commit off as a pull request (PR). You can start with a project folder and a chat request; a GitHub Issue or Project board is not required.

## A real PR: do the install instructions work?

- **Request:** Update the English and Korean install guides for WorkRelay 1.0.2. The change should touch documentation only.
- **Check:** The installer was tested with an empty home directory for each choice: Codex, Claude Code, and both. Each installed the skill only where requested. Running the installer again left the files unchanged.
- **Result:** [PR #38](https://github.com/ohamin26/workrelay/pull/38) changed four documentation files and no code. Open [the verified commit, `f17e087`](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0), to see exactly what was submitted for review.

For a feature rather than a docs change, see the [mobile browser case (in Korean)](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587): the checks covered touch and keyboard focus, and the feature PR pointed to the commit that passed.

<a id="1-내-환경에-설치"></a>

## 1. Install

The published WorkRelay 1.2.0 package uses Ruby and requires Node.js 22 or later with npm. Run the versioned command in a terminal.

```sh
npx workrelay@1.2.0 init
```

Choose **1. Codex**, **2. Claude Code**, or **3. Both** (shown as `둘 다` in the terminal). The installer adds the skill to your user environment, so you do not repeat this for each project. You do not need to log in to npm or install GitHub CLI just to install WorkRelay.

For unattended installation, add `--agent codex`, `--agent claude-code`, or `--agent both`.

The current source builds a Node-only WorkRelay runtime for macOS and Linux. Build and install the local package for your OS and CPU architecture to use the Node commands in this repository. Existing registry installs can use the matching release documentation. [Build and install from source](docs/installation/npm.md#build-and-install-from-source) · [WorkRelay 1.2.0](https://github.com/ohamin26/workrelay/tree/v1.2.0)

[Installation and troubleshooting](docs/installation/quickstart.md) · [Choose a host and replace an existing beta](docs/installation/npm.md) · [npm package](https://www.npmjs.com/package/workrelay) · [Latest GitHub release](https://github.com/ohamin26/workrelay/releases/latest)

<a id="2-첫-작업-요청"></a>

## 2. Send your first request

Open the project you want to work in, start a **new conversation**, and paste the matching example into the chat—not the terminal. It asks the agent to record the request without changing files or opening a PR.

**Codex**

```text
$workrelay Review the installation instructions in this README. Do not change the original. Make each finding cite the paragraph it refers to. For now, only record the request; do not open a PR.
```

**Claude Code**

```text
/workrelay Review the installation instructions in this README. Do not change the original. Make each finding cite the paragraph it refers to. For now, only record the request; do not open a PR.
```

Tell WorkRelay which project folder to use, where to keep private task records, and what observable result counts as complete. The current skill works without tmux, OMX, or the archived standalone runner. A review plan or a successful local check is not a PR or release.

### Resume an interrupted task

Try: “Save the decisions, failed approaches, last check and next action in a private checkpoint.” In the next conversation, give the same task ID and records location and ask to [recover the checkpoint](skills/workrelay/references/execution.md#task-checkpoints).

For a checkpointed local task, [optional supervision](skills/workrelay/references/supervision.md) can restart an interrupted Codex or Claude Code child, run an approved validator in the background and ask for a decision when automatic repair stops. This requires a separate trusted validator and an explicit launch.

Intake stores a fingerprint by default. To recover a non-sensitive request later, explicitly permit retention while the original is available. You can confirm the repository and base branch later without granting permission to publish or merge.

## 3. Request a PR handoff

When you are ready for implementation, specify the desired artifact, what must remain unchanged, and the destination repository and base branch. For example:

```text
Keep the original README unchanged and create a separate review report. Verify that every finding cites the source paragraph, then open a PR to OWNER/REPO's main branch. Do not merge it.
```

Replace `OWNER/REPO` with your chosen repository. Opening a PR requires Git, an authenticated GitHub CLI (`gh`), and access to that repository. A PR handoff is not permission to merge or release.

[Installation troubleshooting](docs/installation/quickstart.md) · [Set up a task profile](docs/portable-intake/usage.md) · [Optional existing-runner compatibility and upgrade](docs/standalone-runner/archive.md) · [All documentation](docs/README.md)

## Contribute

Use the repository's [fork-and-PR contribution workflow](docs/github-project/workflow.md). WorkRelay's own source repository accepts changes through owner-reviewed pull requests; MIT licensing does not grant write access.

## License

WorkRelay is distributed under the [MIT License](LICENSE). The optional external tool pstack is not bundled and remains under its own license.
