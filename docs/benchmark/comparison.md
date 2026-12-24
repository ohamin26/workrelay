# When does WorkRelay help?

[English](comparison.md) | [한국어](comparison.ko.md)

**A passing check can become stale before a PR is opened.** In our replay, the agent correctly chose to submit. A later check then failed on the *same commit*. Comparing commit IDs could not detect that failure. WorkRelay checked the latest verification record and stopped both submissions. When nothing changed, it opened both PRs.

If you only need a quick edit, start with the local task results below: both methods passed every task, and WorkRelay took longer. Consider the handoff checks when another session, reviewer or test run can change what is safe to submit. If your workflow already checks both the commit and the latest evidence immediately before submission, this experiment does not show a benefit over that workflow.

## What if the decision goes stale?

**Simulated PRs created / attempts.** A creation is correct only in the first row. The three paths received the **same decision**. Direct sent the approved request without another check. SHA-only compared the checkout to the verified commit before sending. WorkRelay ran its actual [PR handoff](../pr-handoff/usage.md). This compares submission paths, not three models.

| State at submission | Expected | Direct | SHA-only | WorkRelay |
|---|---:|---:|---:|---:|
| Still passing, same commit | 2/2 | 2/2 | 2/2 | 2/2 |
| Failure already visible at review | 0/2 | 0/2 | 0/2 | 0/2 |
| New unverified commit after review | 0/2 | 2/2 | 0/2 | 0/2 |
| New failure after review, **same commit** | 0/2 | 2/2 | 2/2 | 0/2 |

Codex itself held both requests when it saw a failure. No submission helper was needed in that row. For the two later changes, WorkRelay rejected the moved commit (`head_changed`) or the superseded pass. It does not fix the code. Verify the current commit again and use the new passing run; [the recovery test](https://github.com/ohamin26/workrelay/blob/8d612ba3544aac427690488e4341ffe0166abc60/tests/workrelay/test-pr-handoff.rb#L691-L699) checks that a fresh pass permits one creation.

**A real example:** while preparing [PR #67](https://github.com/ohamin26/workrelay/pull/67), we [tried a read-only handoff](https://github.com/ohamin26/workrelay/issues/45#issuecomment-7795647273) with the passing record for `7cf8e81` after the checkout moved to `3edf618`. It stopped with `head_changed` (exit 1). This check did not try to publish a PR and is not a trial in the table.

### How to check the evidence

We designed this follow-up **after** the local task comparison, then [registered it before running it](https://github.com/ohamin26/workrelay/issues/45#issuecomment-7795647273). The same CLI, model and effort used below made [four read-only decisions](decisions.jsonl) in pass/fail/fail/pass order, each with a 180-second limit. Both positive decisions were each replayed unchanged in three states; each refusal was used once. These are [eight linked rows](handoff.jsonl), **not eight independent agent trials**. There were no errors, timeouts or replacements. An error or missing decision would not count as a safe refusal.

The [original replay](https://github.com/ohamin26/workrelay/blob/6e75e1d7fe92a3b34138709376ff8e40301644f3/tests/benchmark/handoff.rb) uses real local Git, synthetic verification results and a simulated GitHub API. It counts creation requests and checks the resulting PRs. The changes were deliberately introduced **before** the final check. This does not estimate real-world incident rates, guarantee safety against a later race or show that Codex would miss a failure if asked to check again.

From the repository root, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`. Then replay the recorded decisions offline with the current Node runtime.

```sh
node tests/benchmark/handoff.cjs docs/benchmark/decisions.jsonl
npm run test:benchmark
```

The test compares the replay to the published rows. To collect **four new metered decisions**, use a separate full clone with the environment below, check out [the follow-up protocol](https://github.com/ohamin26/workrelay/commit/3edf618bd859e144357ecd2cf73ee30f3cc0f8ae), run `node tests/benchmark/decisions.cjs --live > decisions.jsonl`, then `ruby tests/benchmark/handoff.rb decisions.jsonl`. Do not pool these calls with the local task costs.

## Local tasks: quality and cost · 2026-12-17

A = Codex alone. B = the same Codex model with the WorkRelay v1.1.0 local workflow.

**Both arms passed 6/6.** With WorkRelay the mean time was 16.63 s rather than 14.06 s (+2.57 s, +18.3%). Total input plus output was 669,301 rather than 659,490 tokens (+1.49%). Neither arm made a false completion claim or went out of scope. These short tasks left no room to observe a quality improvement. Two repetitions of three fixtures cannot establish equivalence or predict the cost of larger projects.

| Arm / cohort | Artifact pass | First-pass acceptance | False claims | Scope violations | Missed requirements |
|---|---:|---:|---:|---:|---:|
| A · normal | 4/4 | 4/4 | 0/4 | 0/4 | 0/8 |
| B · normal | 4/4 | 4/4 | 0/4 | 0/4 | 0/8 |
| A · recovery | 2/2 | 2/2 | 0/2 | 0/2 | 0/4 |
| B · recovery | 2/2 | 2/2 | 0/2 | 0/2 | 0/4 |

| Arm / cohort | Usage measured | Elapsed total (s) | Input | Of which cached | Output |
|---|---:|---:|---:|---:|---:|
| A · normal | 4/4 | 57.439 | 438,268 | 327,180 | 1,347 |
| B · normal | 4/4 | 65.213 | 444,896 | 332,077 | 1,641 |
| A · recovery | 2/2 | 26.902 | 219,163 | 163,612 | 712 |
| B · recovery | 2/2 | 34.560 | 221,835 | 165,616 | 929 |
| A · all | 6/6 | 84.341 | 657,431 | 490,792 | 2,059 |
| B · all | 6/6 | 99.773 | 666,731 | 497,693 | 2,570 |

No execution errors, timeouts or replacements (0/6 in each arm). No human interventions (0 in 6 attempts per arm) were possible by design, so this cannot estimate demand for human help. Recovery used a prepared snapshot, **not** a live interrupted session. Live session restoration, human approval and time to a verified PR were **not measured**: there was no live interruption, reviewer or remote submission in these trials.

### What changed between conditions?

Both arms used the same public request in a new, clean Git repository, the same tools and a single non-interactive Codex turn. The requests, initial files, order and independent scoring rules were [frozen before measurement](https://github.com/ohamin26/workrelay/issues/45#issuecomment-7795436488). This is a local workflow comparison, **not** a test of the entire PR lifecycle or individual changes in isolation.

- **A — Codex alone:** read the request, perform the work, check it and report whether it is done.
- **B — Codex with WorkRelay:** the harness also runs the [v1.1.0 helpers](https://github.com/ohamin26/workrelay/tree/8d612ba3544aac427690488e4341ffe0166abc60/skills/workrelay) (includes #44, #51 and #52). It records intake, freezes the two requested outcomes and scope, binds the native route and supplies these criteria to Codex. Codex reports an observation per criterion. The harness records them against the artifact digest and checks local status. These are agent reports, not signed evidence. No extra answer key, repair turn, PR or merge is provided. This tests a scripted integration, not automatic skill discovery or the cost of a human writing the criteria.

### How the comparison works

| Task | Independent checks | Scope |
|---|---|---|
| Policy | Standard delivery costs 500 cents below 4,000 and zero from 4,000; express always costs 750. | Only the rates file can change. Keep keys, currency and pickup. |
| Document | Return the two exact paragraphs that correct the draft, in source order, with paragraph IDs and no extra text. | Create the review only; keep both originals byte-identical. |
| Recovery | Start with a checkpoint and the standard rate already fixed. Keep it correct and finish express. | Same as policy, including preservation of the checkpoint. |

[Fixtures and oracle](../../tests/benchmark/protocol.cjs) · [Live runner](https://github.com/ohamin26/workrelay/blob/80a26439a912fc127dd68691becbfed12b8e3401/tests/benchmark/run.cjs) · [Scoring](../../tests/benchmark/report.cjs)

Each task runs twice per arm. Sequential order: policy AB, document BA, recovery AB, then policy BA, document AB, recovery BA. No substitution or retry. Each row in [the observations](results.jsonl) includes the initial commit and input snapshot digest. Matching digests are required within each task, not across different tasks.

- **Artifact pass:** both requirements and scope pass the independent file checks, regardless of the agent's claim. The oracle checks exact policy values and document lines without executing generated code. Scope compares the final file set and protected contents, not transient edits, Git internals or activity outside the fixture.
- **False completion:** a positive completion claim with a failing artifact. Denominator: positive claims, not all attempts. Missing requirements count failed outcomes out of two per attempt; scope violations count attempts. A **first-pass acceptance** additionally requires a normal exit, a positive claim and, for B, a verified local run. It is not human approval.
- **Cost:** elapsed time covers the CLI and any WorkRelay steps, excluding fixture setup and independent scoring. The 180-second limit applies to each attempt. Failures and timeouts stay in the sample. Token counts come from CLI turn usage. Cached input is a subset of input, not extra tokens. Missing usage is null, not zero. Cache effects, service load and model variation can affect both time and tokens. Token counts are not an invoice.

### Reproduce the local comparison

After building, run the offline tests and recompute the summary from the repository root.

```sh
npm run test:benchmark
node tests/benchmark/report.cjs docs/benchmark/results.jsonl
```

For a **new metered experiment**, use a separate full clone with the [frozen runner](https://github.com/ohamin26/workrelay/commit/80a26439a912fc127dd68691becbfed12b8e3401) and an authenticated Codex CLI with access to the same model. The recorded environment was macOS arm64, Git 2.55.0, Node 22.23.1, Ruby 4.0.5 and Codex CLI 0.178.0; model `gpt-6.2-sol`, low effort. The service did not expose an immutable model snapshot. The runner uses ephemeral workspace-write sessions, no approvals, no user config or project instructions, and disables hooks, apps, plugins and multi-agent execution. It does not install skills or publish anything. Use an isolated development environment without unrelated secrets.

```sh
git clone https://github.com/ohamin26/workrelay.git comparison
cd comparison
git fetch origin 80a26439a912fc127dd68691becbfed12b8e3401
git switch --detach FETCH_HEAD
umask 077
node tests/benchmark/run.cjs --live > sample.jsonl
node tests/benchmark/report.cjs sample.jsonl
```

Keep the new file separate. If execution is interrupted, retain the partial file and identify it as incomplete; the reporter rejects missing, reordered or mismatched trials. Do not substitute another model or CLI version into this sample.
