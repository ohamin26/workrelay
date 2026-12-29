# WorkRelay

**English** · [한국어](https://github.com/ohamin26/workrelay/blob/main/packages/workrelay/README.ko.md)

WorkRelay is a skill for **Codex and Claude Code**. Save a task, pick up where you left off, and open a PR for the commit that passed verification.

## Install

Use Node.js 22+ and npm on macOS or glibc Linux (arm64 or x64).

```sh
npx workrelay@2.0.0 init
```

Choose **Codex**, **Claude Code**, or **Both** (`둘 다`).

[Check the installation](https://github.com/ohamin26/workrelay/blob/main/docs/installation/quickstart.md) · [Back up and update](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md#upgrade-a-prior-npm-installation)

<details>
<summary>Install without the menu or use a local package</summary>

Run one command for the tools you use.

```sh
npx workrelay@2.0.0 init --agent codex
npx workrelay@2.0.0 init --agent claude-code
npx workrelay@2.0.0 init --agent both
```

For a local package, set `WORKRELAY_TARBALL` to the absolute path of your `.tgz` file. [Build from source](https://github.com/ohamin26/workrelay/blob/main/docs/installation/npm.md#build-and-install-from-source)

```sh
npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init
```

</details>

## Start a task

Open a **new conversation** in your project and try one of these requests.

**Codex**

```text
$workrelay Review this README for unclear installation steps. Keep it intact and cite each relevant paragraph. For now, only record the request.
```

**Claude Code**

```text
/workrelay Review this README for unclear installation steps. Keep it intact and cite each relevant paragraph. For now, only record the request.
```

Choose a private folder for the task record. Check that it says to leave the README unchanged. The review starts with your next request.

## Request a PR handoff

Replace `OWNER/REPO` with your repository. You need Git, an authenticated GitHub CLI (`gh`), and write access.

```text
Write the review in REVIEW.md. Check that the README is unchanged and each finding cites a paragraph. Open a PR against main in OWNER/REPO. Do not merge it.
```

Merging and releasing each require separate approval. [Check the PR](https://github.com/ohamin26/workrelay/blob/main/docs/pr-handoff/usage.md)

## Resume an interrupted task

- Save a checkpoint before you leave. In a **new chat**, give the task ID and records folder. Ask to resume from the last checkpoint. Keep your original request since only its hash is saved by default.
- **Started with `supervise run`** — Check `supervise status` first. Use `supervise resume` only if WorkRelay exited. [Recovery guide](https://github.com/ohamin26/workrelay/blob/main/docs/task-resume/usage.md)

## Examples from the project

[Installation review](https://github.com/ohamin26/workrelay/pull/38) · [Verified commit](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0) · [Mobile browser tests](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587)

[All guides](https://github.com/ohamin26/workrelay/blob/main/docs/README.md) · [GitHub](https://github.com/ohamin26/workrelay) · [Report an issue](https://github.com/ohamin26/workrelay/issues)

## License

MIT. See the included `LICENSE` file. The optional external pstack tool is not bundled and remains under its own license.
