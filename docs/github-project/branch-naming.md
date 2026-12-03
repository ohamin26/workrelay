<a id="개발-브랜치-이름"></a>
# Development branch names

[English](branch-naming.md) | [한국어](branch-naming.ko.md)

For contributions to WorkRelay, use **`<change-type>/<short-description>`**. Choose the type by the purpose of the change; do not put a person’s or agent’s name in the branch.

| Type | Use for | Example |
|---|---|---|
| `feature` | New or extended functionality | `feature/resume-session` |
| `fix` | Correcting incorrect behavior | `fix/missing-pr-link` |
| `refactor` | Structural changes that preserve external behavior | `refactor/session-registry` |
| `docs` | Documentation-only changes | `docs/profile-guide` |
| `test` | Adding or improving tests | `test/cleanup-guard` |
| `ci` | CI or deployment automation | `ci/verify-pull-request` |
| `chore` | Development environment, repository operations, or other maintenance | `chore/issue-13-branch-naming` |

Use lowercase English letters and digits separated by single hyphens in the description. Issue numbers are optional. Do not use `feat/`, `codex/`, or `worktree/` for new branches in this repository. **This convention does not constrain commit or PR title types.**

<a id="직접-만들거나-실행기로-만들-때"></a>
## Create a branch directly or with the runner

To create one directly in Git:

```sh
git switch -c feature/resume-session
```

The [runner example configuration](../../examples/orchestration.config.yml) uses `naming.branchTemplate: "{{typedTask}}"`.

```sh
# example-web must be registered in the configuration.
orchestrator orchestrate example-web feature-resume-session main --no-attach
orchestrator validate-session example-web feature-resume-session
```

The same task is identified as `feature/resume-session` in Git and `feature-resume-session` in its session, worktree, and prompt. When starting a task under the new convention, reject unsupported types. The repository’s PR check validates branch names created directly in Git as well.

Do not automatically change another project’s existing configuration. For existing sessions, finish validation and cleanup using their original configuration and branch template. Apply a new template and its corresponding cleanup-prefix list together. Existing branches do not need to be renamed or deleted.
