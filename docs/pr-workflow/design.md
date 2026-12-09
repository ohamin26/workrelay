# Portable PR workflow design

[English](design.md) | [한국어](design.ko.md)

<a id="범용-pr-오케스트레이션-스킬-설계"></a>

**Status:** Design proposal · **Audience:** Skill maintainers and users adapting it to their own workflow

The goal is to accept a request from any folder, verify the result against criteria chosen by the user, and hand off an **actually open PR**. An issue is optional; a PR is required. **Opening the PR completes the default workflow. Merge requires separate authorization.**

That stopping point is the portable default. The owner separately chose [verified automatic merging](../github-project/workflow.md) for WorkRelay’s own repository. It does not change defaults for other projects.

<a id="1-무엇을-공통으로-두고-무엇을-바꾸는가"></a>

## 1. What is shared, and what is configurable

| Component | Responsibility |
|---|---|
| Shared skill | Defines intake, scope agreement, execution, verification, PR handoff, and interruption/resume order and completion criteria. It contains no project-specific names or commands. |
| User profile | Defines the skill’s purpose, request sources, PR destination, workspace, implementer/verifier, verification principles, and record location. A profile is a default, not blanket authorization for external work. |
| Default agent | Interprets requirements and makes changes. It may use pstack within the same task. Not every task needs separate planner, implementer, and reviewer agents. |
| Record/execution helpers | Handle deterministic tasks such as task IDs and state, looking up an existing PR, and comparing the verified commit. They do not need another model call. |

OMX is not part of the default setup. GitHub Projects, issues, worktrees, tmux, Playwright, and pstack are not mandatory dependencies either. However, submitting a PR requires a **user-selected target repository and branch, plus permission to submit there**. The request may begin in a different folder from its submission destination.

<a id="2-프로필-작업-요청-검증-기록"></a>

## 2. Profiles, requests, and verification records

Keep **repeatable principles** in the profile, **the observable outcome and invariants** in each task request, and **evidence actually obtained** in verification records.

| | Frontend development | Document review |
|---|---|---|
| Profile | Verify UI changes in a real browser and with a keyboard. Reuse existing worktrees and record paths. | Do not modify the source. Submit a separate report with source evidence for each finding. |
| Task-specific criteria | Each of three added links opens its intended example. Existing return-to-list behavior remains intact. | Review the specified source, link each finding to a source paragraph, and leave the original file unchanged. |
| Evidence | Viewport, actions, and destinations checked; result of existing return behavior; unchecked environments. | Comparison showing no source changes, paragraph citations for findings, and report path. |
| PR artifact | Verified code and test changes. | Review report submitted to the selected documentation repository. |

Naming a test tool is not an acceptance criterion. “Run Playwright” describes a **method**; “use Tab to reach each of the three links and Enter to open its corresponding example” describes the **observable outcome**.

<a id="3-이슈가-있든-없든-같은-실행-순서"></a>
## 3. Same execution order with or without an issue

1. **Intake or resume.** Assign a task ID whether a request arrived in chat, a file, or an issue. For a follow-up, find the existing ID, branch, and PR first. Select an issue only when asked to choose the next issue.
2. **Agree on scope and destination.** Record the desired result, how to check it, forbidden changes, and target repository/branch. Never invent a repository or infer a public destination. Report missing PR destination or permissions here.
3. **Prepare workspace and implement.** Use the current folder, a separate folder, or a worktree according to the profile. The default agent and pstack use the same task request; do not create competing copies of the requirements in separate prompts.
4. **Verify behavior and scope separately.** Ask “Did the desired result occur?” and “Did unrelated changes slip in?” Reuse existing build/test results and directly verify only gaps. For changes affecting others, the profile may specify an independent verifier to inspect actual outcomes.
5. **Create and hand off a PR.** Once project-required checks pass, commit and push the verified change. Update an existing open PR for the same target or open one if absent. Confirm the remote target branch, current commit, and open state, then record the PR URL. **Local files, a successful push, or a drafted PR body alone do not complete the handoff.**
6. **Merge only when authorized.** Merge only if explicitly requested initially or authorized later. Confirm PR HEAD is the verified SHA and required checks/reviews are satisfied. Reverify the impact if the code changed. After merge, check the remote merge state and commit. Update issues/boards only when connected through the profile.

<a id="4-실패대기재개를-구분하는-기록"></a>

## 4. Records for failure, waiting, and resumption

Reuse existing `prompts/` and `logs/` when present. Otherwise use the user-local paths chosen in the profile. Paths may differ, but all three records must be findable by one task ID:

- **Request:** original goal, in/out of scope, acceptance criteria, PR destination, and merge authorization.
- **Current state:** last confirmed step and time, next action, and whether a user response is required. Do not label an agent as running merely because a session exists.
- **Result and evidence:** pass/fail/unverified per criterion, reproduction method or evidence location, remaining limitations, verified revision, and PR URL. Do not copy raw local logs, secrets, or personal paths into a PR.

| Situation | State and next action |
|---|---|
| A required check fails and the cause is unknown | **Verification blocked.** Record the failure and investigate. A retry is not a pass. If the problem was already present, distinguish comparison evidence from remaining risk. |
| Permission or a user decision is required | **Needs user input.** State what permission or decision is missing. Save local results, but do not mark complete. |
| Execution is interrupted | **Interrupted/resumable.** Continue from the last confirmed point. A saved record does not prove a background process is running. |
| A verified PR is open remotely | **PR handoff complete.** Normal termination is appropriate if merge was not requested. Do not imply a person’s approval is pending or schedule an automatic merge. |

When the same mistakes recur, use structure, types, tests, or scripts instead of adding more prompt warnings. For example, enforce “do not merge an old verification after code changed” by comparing the verified SHA with the remote HEAD.

<a id="5-구현-기준선과-릴리스-검증"></a>

## 5. Runner baseline and release verification

The former shared runner managed worktrees, sessions, prompts, logs, and shared validation; this is historical architecture, not a current WorkRelay dependency. See the [pinned runner archive](../standalone-runner/archive.md) only for compatibility with an existing installation. Do not relax restrictions attached to a registered external session. PR handoff and remote verification are separate steps.

Do not reduce scope. **Feature PRs are units of change; GitHub Releases communicate which features were actually verified.** First bring the current runner into the same repository to preserve a baseline, then use it directly for improvements in that repository. Do not use an in-progress runner to approve its own PR.

Then apply the same release to an external project and check that behavior can be configured using only its profile. A document task started from a folder without Git must still submit a report PR to the selected repository. Follow the [rollout order](../self-hosting/rollout.md) and [release checklist](../self-hosting/checklist.md) for the detailed sequence and gates.
