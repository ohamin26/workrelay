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

Use lowercase English letters and digits separated by single hyphens in the description. Issue numbers are optional. Do not use `feat/`, `codex/`, or `worktree/` for new branches in this repository. For a new feature, use `feature/` in the branch name and `feat:` in commit and PR titles.

<a id="직접-만들거나-실행기로-만들-때"></a>
## Create a branch

To create one directly in Git:

```sh
git switch -c feature/resume-session
```

The repository’s PR check validates branch names created directly in Git. Optional external runners are outside this contribution convention; see the [archived runner guide](../standalone-runner/archive.md) for existing-session compatibility.

<a id="commit-titles"></a>

## Commit messages and PR titles

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) for the first line of each new commit and the PR title. Choose a type for each commit and one for the overall purpose of the PR. Follow the colon with one space and a short summary.

- `feat: support resuming interrupted tasks`
- `fix(cli): name the missing option in error messages`
- `feat(api)!: require a project name when creating a session`

WorkRelay accepts `feat`, `fix`, `docs`, `refactor`, `test`, `ci`, `chore`, `build`, `perf`, `style`, and `revert`. An optional scope such as `(cli)` follows the type and contains no whitespace. An optional `!` before the colon marks a breaking change.

Check your proposed title and new commits before opening the PR.

```sh
node scripts/check-commit-titles.cjs origin/main HEAD "feat: 작업 재개 기능 추가"
```
