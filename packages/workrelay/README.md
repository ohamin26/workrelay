# WorkRelay installer

A small, dependency-free installer for the WorkRelay skill. The same packaged skill works in Codex and Claude Code.

**Registry commands below apply only after the official npm publication.** For a local candidate, use the tarball rather than fetching a package by name. Check [release status](https://github.com/ohamin26/workrelay/issues/11) and [installer verification](https://github.com/ohamin26/workrelay/issues/26).

Requires Node.js 22 or later and Ruby. The installer does not need GitHub CLI, a Git checkout, or npm login. It modifies only the selected host's user skill directory; it does not change project files, prompts, logs, profiles, or task records.

```sh
npx workrelay@1.0.0 init
```

The interactive menu offers:

1. Codex
2. Claude Code
3. Both

To choose without a prompt:

```sh
npx workrelay@1.0.0 init --agent codex
npx workrelay@1.0.0 init --agent claude-code
npx workrelay@1.0.0 init --agent both
```

After installation, open a new conversation and invoke `$workrelay` in Codex or `/workrelay` in Claude Code. The task is performed by the host in which you invoked the skill. Installing both does not run two agents or synchronize their sessions.

The installer leaves an identical existing installation unchanged. If the target contains a different or partially installed skill, it stops without overwriting it. Inspect that directory before deciding how to proceed.

The included skill records requests and verification locally. A GitHub PR handoff separately requires Git, authenticated `gh`, and access to the destination repository. The optional pstack route is Codex-specific; the normal native workflow is shared.

This package is a candidate artifact until its version has been separately reviewed and published. Installing it is not permission to publish a release or create remote GitHub tags.

## License

WorkRelay is MIT licensed. The package includes the full notice in `LICENSE`, and each installed skill keeps a copy in its own directory. The optional external pstack tool is not bundled.
