# Self-hosting and release checklist

[English](checklist.md) | [한국어](checklist.ko.md)

<a id="자체-적용릴리스-실행-체크리스트"></a>


Follow [the rollout sequence](rollout.md). The checkboxes document work actually done; writing this guide does not complete them. Add a PR URL, commit SHA, test result, or release link as evidence. Leave unverified or blocked items unchecked and record the reason and next action.

> **Historical record:** The checked items below describe the original v1.0.0 rollout. They are not current evidence or approval for another release. Open a new release-specific issue/checklist instead of changing this history.

<a id="0-업로드-전-기준선"></a>

## 0. Baseline before upload

- [x] Confirm remote owner, repository, default branch, dedicated Project, visibility, and publication authority.
- [x] Connect repository and Project and register a baseline issue using the [issue/PR workflow](../github-project/workflow.md). Move its card to In Progress.
- [x] Limit import to runner, tests, release templates, and sanitized examples/design docs. Inspect the proposed diff (not only ignore rules) for personal paths, credentials, raw task logs, worktrees, and OS files.
- [x] At repository root run `npm run test:orchestrator` and `npm run test:orchestration-config` separately; record environment/results. Fix failures or explicitly accept documented limitations as baseline.

**Recorded result:** Work started from baseline issue #1 in a public repository and private board. Both suites exited 0 in a separate copy with only proposed public files. The linked PR records submitted state and verified commit.

<a id="1-최초-등록과-기준-태그"></a>

## 1. Initial contribution and baseline tag

- [x] Prepare default branch; open the import PR linked to the baseline issue. Verify URL, base, HEAD; move the issue card to In Review.
- [x] After approval verify merge and issue closure, move card to Done, tag the merged commit, and confirm the remote tag's SHA.
- [x] In a clean clone of the tag, rerun both suites.

**Evidence:** Issue #1 and PR #12. `baseline-worktree` points to initial-import commit `a41d91e`. Both suites exited 0 in a fresh clone.

<a id="2-첫-실제-작업-중단-후-재개"></a>

## 2. First real task: resume after interruption

- [x] Start issue #2 task `feature-issue-2-resume-session` using runner `1f9fec3`.
- [x] Test a candidate against [session-resume acceptance criteria](../task-resume/acceptance.md); compare branch, task ID, and open PR count before/after interruption.
- [x] Record actual remote results and distinguish manual from automated steps in the first improvement PR. Merge self-development PRs only after required checks and verified SHA match.

**Evidence:** [PR #16 interruption/resume results](https://github.com/ohamin26/workrelay/pull/16#issuecomment-7270393315) and [merge commit `1dd508d`](https://github.com/ohamin26/workrelay/commit/1dd508dacd486f6d10ec8b10e6cb124bdce2e57b).

<a id="3-전체-기능과-자체-적용"></a>

## 3. Full functionality and self-hosting

- [x] Keep request source, workspace, records location, and verification method in the profile; make PR destination an explicit per-task choice. Actual chat intake for [issue #3](https://github.com/ohamin26/workrelay/issues/3) recorded `workrelay 0.1.0` and `workrelay-self-host 1.0.0`. Saved data matched output; intake did not grant publication authority.
- [x] For [issue #6](https://github.com/ohamin26/workrelay/issues/6), the default agent created a cited report in a folder without Git/OMX. Another request reproduced and fixed a failure using pstack `0.9.160` TDD. In an existing alpha-runner session, prompt/summary/registration hashes and worktree list stayed unchanged after reconnect.
- [x] For [issue #4](https://github.com/ohamin26/workrelay/issues/4), freeze behavior/scope using real intake on skill `0.1.0`. On `0.2.0` record both unverified-reason types; confirm marking those observations `completed` is rejected and creates no completion file. See [verification usage](../verification-evidence/usage.md).
- [x] In the actual [feature PR for issue #5](https://github.com/ohamin26/workrelay/pull/19), push alone remained incomplete. Intake/verification records from `0.2.0` enabled handoff `0.3.0` to open a PR; repeat lookup confirmed same URL, target, and verified SHA. See [handoff usage](../pr-handoff/usage.md).
- [x] Regression checks for [issue #7](https://github.com/ohamin26/workrelay/issues/7) confirmed no merge request without approval, on failed checks, unresolved review, or changed HEAD. A fresh lookup matched remote merge state and SHA `dda4f93` for [PR #20](https://github.com/ohamin26/workrelay/pull/20). Self-development preapproval applies only when repository conditions are met.
- [x] For [issue #8](https://github.com/ohamin26/workrelay/issues/8), validate an isolated candidate from merge `93c6043` (skill `0.5.0`) with [profile `workrelay-self-host@1.5.0`](beta/profile.json). After ending the first process, a new shell found the same [candidate `de0ffe9`](https://github.com/ohamin26/workrelay/commit/de0ffe9150ce601f7a37e4c6261e0a4813a3f7c6) for [PR #22](https://github.com/ohamin26/workrelay/pull/22) using only existing intake/execution IDs. Exactly one remote PR existed for the branch; private-record count/content and worktree list were unchanged. See [rehearsal](beta/rehearsal.md).

Separate beta evidence is the [`v1.0.0-beta.1` GitHub prerelease](https://github.com/ohamin26/workrelay/releases/tag/v1.0.0-beta.1). Self-host checks do not prove publication; inspect release, merged candidate, tag SHA, and verification evidence.

<a id="4-범용성-검증"></a>

## 4. Portability validation

- [x] In an [existing development project (#10)](https://github.com/ohamin26/workrelay/issues/10#issuecomment-7298022587), preserve worktrees/prompts/logs while submitting and rechecking one feature PR.
- [x] In a [Git-free document review (#9)](https://github.com/ohamin26/workrelay/issues/9#issuecomment-7297413108), preserve source and submit/recheck a report PR to the explicitly approved repository.
- [x] Both used the same common code from `v1.0.0-beta.1`. The document profile selected files/evidence paragraphs; development selected its runner/browser checks.

<a id="5-안정판"></a>

## 5. Stable release

- [x] Document [installation, compatibility, verification, rollback](stable/release.md), linking feature and external-environment evidence.
- [x] In isolation install a candidate tag, interrupt/resume, replace an installation, then restore the archived version. Track actual SHA/results in [issue #11](https://github.com/ohamin26/workrelay/issues/11).
- [x] [GitHub v1.0.0 stable release](https://github.com/ohamin26/workrelay/releases/tag/v1.0.0) points to `40b445941f90ad739e74f0dd006126e9b4b5c0e1`. Public [npm 1.0.0](https://www.npmjs.com/package/workrelay/v/1.0.0) tarball matched verified files byte for byte. See [verification issue](https://github.com/ohamin26/workrelay/issues/11).

**Future releases:** Require fresh evidence for tests on exact merged source; tarball manifest/file list/SRI; explicit approval naming exact repository, tag, SHA, npm package/version/SRI; matching GitHub/npm artifacts; and public installation/resume. Historical checks, IDs, SHAs, and versions are not current approval or evidence.
