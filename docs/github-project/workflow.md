# Managing WorkRelay development with GitHub Projects

[English](workflow.md) | [한국어](workflow.ko.md)

<a id="github-project로-자체-개발-관리하기"></a>

**Scope:** WorkRelay itself is developed by tracking repository issues and implementation PRs in its dedicated GitHub Project. This is a policy for this repository, not a requirement of the portable skill. Users of the released skill can start without a GitHub Issue or Project board.

**Language:** Issues and PRs in this repository, internal operating documents, and progress reports are written in Korean. User-facing README, installation, and usage guides default to English and have a separate Korean edition.

<a id="처음-한-번"></a>

## One-time setup

1. Confirm the owner and the visibility of the dedicated repository and Project. Do not automatically mix this work into an existing business board.
2. Prepare the repository and enable Issues. Connect the Project to the repository and configure the `Todo`, `In Progress`, `In Review`, and `Done` statuses. Move items manually until you confirm that status automation is actually configured.
3. **First issue: “Validate and initially import the current runner baseline.”** Record the publishable file list, exclusions, the two existing test suites, and the initial PR as acceptance criteria; add the issue to Project Todo. The bootstrap commit that creates the default branch is an exception; import the runner code and documentation in its linked first PR.
4. **Next issue: “Resume the same task, branch, and PR after interruption.”** Link the [acceptance criteria](../task-resume/acceptance.md) and mark it as dependent on the baseline issue. Do not create an issue for every checklist line. Use one issue for each independently verifiable body of work.

<a id="원본-저장소의-쓰기-권한"></a>
## Write access to the upstream repository

- External contributors commit on their own forks and open PRs against the upstream `main`. MIT permits modifying and redistributing a copy; it does not grant write access to this repository.
- Only the owner account (`ohamin26`) may create, modify, or delete branches and tags in the upstream repository. Enforce this with branch and tag rules; it does not apply to contributors’ forks. Do not grant collaborator write access, writable deploy keys, or exceptions for separate apps.
- Protect `main` separately with rules that have **no bypass exceptions**. Even the owner cannot push directly, force-push, or delete it. Squash-merge only PRs meeting the conditions below, using the owner account.
- The portable skill’s optional `merge.rb` is designed to stop when a target-branch rule lists any bypass actor. This repository’s owner-only rule is such a case. For this repository’s own development, use the GitHub CLI procedure below to pin the verified HEAD; do not disable rules or use an administrator bypass.

<a id="매-작업"></a>

## For each task

| Status | GitHub and board action |
|---|---|
| Todo | Write the goal, acceptance criteria, forbidden changes, and validation method in the issue. Add it to the Project once; the issue is the default board card. |
| In Progress | Move the issue when work starts and associate the working branch. If interrupted, record why and the next action. |
| In Review | Open a PR containing verification results and include `Closes #ISSUE_NUMBER` in its body, targeting the default branch. Verify the remote PR and issue link before moving the issue card. Track the PR through its issue; add a separate PR item only when a dedicated PR view is needed. |
| Done | Once the repository’s merge conditions are met, squash-merge without a second approval request. Confirm the remote merge and issue closure before moving the card. Closing an unmerged PR or a failed verification is not Done. |

<a id="자체-개발-pr-머지-조건"></a>
## Merge conditions for WorkRelay's own PRs

Apply verified automatic merging **only** to WorkRelay development PRs commissioned by this repository’s owner. An external contributor opening a PR does not grant merge authority. CI is read-only and checks code; it does not approve changes. Require the GitHub Actions check below in the `main` rules, require the PR to be up to date with the base branch, and require review conversations to be resolved. Allowing auto-merge in GitHub is a repository setting; it does not approve every PR.

1. Open a PR targeting `main` from a branch that follows the [branch naming rules](branch-naming.md). Review its changes and validation; move the issue to In Review.
2. The required check `WorkRelay PR verification` (branch name, existing runner/configuration tests, and npm package tests) must pass for the latest base and HEAD pair. Do not merge a draft, conflicted PR, a PR with unresolved review threads or change requests, or one awaiting a policy-required approval.
3. Pin the HEAD just inspected and run `gh pr merge NUMBER --squash --match-head-commit VERIFIED_SHA`. Waiting for CI is not waiting for a person to re-approve. If HEAD or base changes, revalidate the new pair. Never use an administrator bypass or force push.
   - The owner-only branch rule can make the CLI stop with `BLOCKED`, even when checks pass. Reconfirm the authenticated account, that the only active rules are the two branch rules described here, and that the PR and required-check rules have no bypass actors; also recheck every condition above. Stop if any fact cannot be confirmed.
   - Only in that case, pin the same HEAD using GitHub’s [standard pull request merge API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request): `gh api --method PUT repos/ohamin26/workrelay/pulls/NUMBER/merge -f merge_method=squash -f sha=VERIFIED_SHA`. Confirm the response reports `merged: true` and verify the remote result. If the server refuses, stop. Do not change protections or retry with administrator privileges.
4. Confirm the actual remote merge SHA, linked issue closure, and Project Done status. If the agent is interrupted, inspect remote state before resuming. This policy does not initiate a tag, GitHub Release, or deployment.

When using the portable skill’s [optional merge](../verified-merge/usage.md), first satisfy the repository’s contributor, issue, required-CI, and SHA conditions above. The skill itself does not contain automatic approval for this repository.

If one issue is split across multiple PRs, use `Refs #ISSUE_NUMBER` in intermediate PRs and `Closes #ISSUE_NUMBER` only in the final PR. For bootstrap work without automation, state manual steps explicitly. Use repository milestones to group versions; verify releases by their actual tags and GitHub Releases.

**Source of truth:** Project for live status; issue for task scope and acceptance criteria; PR for changes and verification evidence; [checklist](../self-hosting/checklist.md) for evidence that the overall stages passed. Link to a report rather than copying the same report into all four places.

[GitHub Docs: linking a pull request to an issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue)
