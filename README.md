# WorkRelay

[English](README.md) | [한국어](README.ko.md)

WorkRelay is a skill for **Codex and Claude Code**. Save a task, pick up where you left off, and open a PR for the commit that passed verification.

<a id="1-내-환경에-설치"></a>

## 1. Install

Use Node.js 22+ and npm on macOS or glibc Linux (arm64 or x64).

```sh
npx workrelay@2.0.0 init
```

Choose **Codex**, **Claude Code**, or **Both** (`둘 다`).

[Check the installation](docs/installation/quickstart.md) · [Back up and update](docs/installation/npm.md#upgrade-a-prior-npm-installation) · [Build from source](docs/installation/npm.md#build-and-install-from-source)

<a id="2-첫-작업-요청"></a>

## 2. Send your first request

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

## 3. Request a PR handoff

Replace `OWNER/REPO` with your repository. You need Git, an authenticated GitHub CLI (`gh`), and write access.

```text
Write the review in REVIEW.md. Check that the README is unchanged and each finding cites a paragraph. Open a PR against main in OWNER/REPO. Do not merge it.
```

Merging and releasing each require separate approval. [Check the PR](docs/pr-handoff/usage.md)

## Resume an interrupted task

- Save a checkpoint before you leave. In a **new chat**, give the task ID and records folder. Ask to resume from the last checkpoint. Keep your original request since only its hash is saved by default.
- **Started with `supervise run`** — Check `supervise status` first. Use `supervise resume` only if WorkRelay exited. [Recovery guide](docs/task-resume/usage.md)

## Examples from the project

[Installation review](https://github.com/ohamin26/workrelay/pull/38) · [Verified commit](https://github.com/ohamin26/workrelay/commit/f17e087d97ecf3e36de9ada129b4f28a9f340ad0) · [Mobile browser tests](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587)

[Chat and file requests](docs/portable-intake/usage.md) · [All guides](docs/README.md) · [npm](https://www.npmjs.com/package/workrelay) · [Releases](https://github.com/ohamin26/workrelay/releases/latest)

<details>
<summary>Working with an older installation?</summary>

[Previous versions](docs/README.md#previous-versions) · [Existing `orchestrator` sessions](docs/standalone-runner/archive.md)

</details>

## Contribute

Use the repository's [fork-and-PR contribution workflow](docs/github-project/workflow.md). WorkRelay's own source repository accepts changes through owner-reviewed pull requests; MIT licensing does not grant write access.

## License

WorkRelay is distributed under the [MIT License](LICENSE). The optional external tool pstack is not bundled and remains under its own license.
