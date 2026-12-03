# Rollout sequence: publish the current runner and validate in the same repository

[English](rollout.md) | [한국어](rollout.ko.md)

<a id="실행-순서-현재-실행기를-올리고-같은-저장소에서-검증하기"></a>


**Goal:** Preserve the running runner while implementing and validating the agreed full design through feature PRs, then use each verified version for the next task. Do not create a reduced product or project fork. For this repository's own development, use the [GitHub Project](../github-project/workflow.md) for issue/PR status and link evidence from the [checklist](checklist.md).

| Stage | Work | Gate |
|---|---|---|
| 0. Baseline | Decide dedicated remote repository/Project, destination and visibility. Register a baseline issue; inspect the [existing commands](../worktree-runner/usage.md) and import; run both test suites. | Import and results recorded; only public-safe files remain. |
| 1. Initial contribution | If needed, initialize remote default branch. Open the first PR importing current runner/docs. PR submission is not automated yet; a person or expressly approved tool does it. | Review contents/checks; after approved merge tag that SHA (e.g. `baseline-worktree`). |
| 2. First self-improvement | Make [session resume](../task-resume/acceptance.md) the first real change. Prepare workspace from prior verified version and test candidate in isolation. Record manual commit/push/PR checks separately. | Improvement PR proves return after interruption to the same task, branch, and PR. |
| 3. Iterate in product repository | Complete reviewable PRs for profiles/permissions, request/status records, verification evidence, PR handoff/checks, and merge authorization. Use each approved/verified feature for the next change. | Skill hands off a real product change as PR; rerunning creates no duplicate task/PR. |
| 4. Validate externally | Pin one version. Preserve an existing development project's worktrees/records while opening a feature PR. Separately review a document in a Git-free folder and open a report PR to the selected repository. | Both work by changing profiles only, without common-code changes. |
| 5. Stable release | Assemble full-scope evidence, known limitations, install/upgrade/previous-version guidance; prepare release. | Clean environment reproduces install/resume from tag; stable tag and release resolve to same commit. |

<a id="버전과-책임-경계"></a>

## Versions and responsibility boundaries

- Maintain one product repository. Split work into feature branches/PRs; published units are identified by **Git tag and GitHub Release**, not package version alone.
- Historical examples: `baseline-worktree` snapshots existing behavior; `v1.0.0-alpha.1` marks first connected request-to-PR flow; `v1.0.0-beta.1` marks feature completion and start of external validation; `v1.0.0` marks completion of external and upgrade checks. Examples do not imply publication.
- A **previously verified version** owns work changing the runner. Test candidate in temporary repo/workspace and cross-check tests/remote state. Stop propagation on defects and use prior tag. Never move an old tag to new code.
- Portable skill requires **user-selected issue, verified PR handoff, and separate merge authorization**. For self-development here, first register an issue in the dedicated Project, then merge without another approval only when [repository PR rules](../github-project/workflow.md) pass. Unauthorized merge, publication, release, and writing docs are separate actions. Share evidence, not private paths/raw logs.

**Maintenance boundary:** This sequence/checklist document the historical rollout; neither authorizes a future release. Recheck current issue/branch protections, rerun gates on current code, and get explicit approval for the exact artifact. See [checklist](checklist.md) and historical [v1.0.0 release rehearsal](stable/release.md).
