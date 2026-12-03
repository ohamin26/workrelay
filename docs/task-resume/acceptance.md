# Resume work: acceptance criteria for the first improvement PR

[English](acceptance.md) | [한국어](acceptance.ko.md)

<a id="작업-재개-첫-개선-pr의-인수-기준"></a>

[Commands and next actions by status](usage.md)

**Scope:** A task is received again or a session restarts when a working branch or PR may already exist. **Goal:** Continue only after checking the request scope and actual remote state, without duplicating the task.

| Scenario | Acceptance criteria |
|---|---|
| Interrupted before PR creation | Find the existing branch and workspace under the same task ID. Confirm permission and destination before opening at most one PR. |
| PR opened, but interrupted before its URL was saved locally | Even if no URL was recorded, identify the existing open PR by target repository, base, and head; save that same URL. Do not create a second PR. |
| Another commit was pushed before resuming | Detect and report that the current HEAD differs from the previously verified SHA. Reverify its impact; do not merge using the old evidence. |
| PR already merged or closed, or multiple candidates found | Distinguish merged, closed-unmerged, and ambiguous destinations. Do not guess completion or open a replacement PR. |
| Permission is missing or execution stops | Record the last confirmed step and required action. Do not report a stopped process as running. |

**Evidence for the PR:** baseline version and candidate SHA; task ID, branch, and PR URL before/after interruption; retry count and number of PRs created; and unchecked criteria. Distinguish scenarios tested in a temporary environment from those verified against a real remote PR. Resuming work does not authorize automatic merging.

[Overall rollout order](../self-hosting/rollout.md) · [Progress checklist](../self-hosting/checklist.md)
