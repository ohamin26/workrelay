# Reusing tests and commits after an independent check fails

**English** | [한국어](recovery.ko.md)

**WorkRelay (C) passed full verification twice on the existing commit with zero extra interventions.** In the [preregistered comparison](https://github.com/ohamin26/workrelay/issues/104#issuecomment-7983640388), C used 16.3% fewer tokens than plain Codex (A) and finished 8.90 seconds sooner including the notification queue. Repair took 4.48 seconds longer, machine time increased by 7.18 seconds and estimated cost rose by 7.3%.

## Means per task

The [six records](recovery.jsonl) cover two runs per condition. Times are in seconds. Machine time includes repair. Differences use unrounded measurements.

| Condition | Extra inputs | Repair | Machine | Proxy | Queue | Without queue | With queue | Tokens | Estimated cost |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A · Plain Codex | 1 | 4.85 | 99.60 | 18.29 | 16.85 | 117.89 | 134.75 | 714,304 | $0.17814 |
| B · Instructions and notes | 1 | 4.26 | 137.40 | 16.19 | 18.35 | 153.58 | 171.93 | 934,956.5 | $0.22581 |
| C · WorkRelay | 0 | 9.33 | 106.79 | 12.42 | 6.65 | 119.20 | 125.85 | 597,575 | $0.19118 |

All conditions needed a start and an approved change. Extra inputs counted restarts, help and stops. A and B had no external recovery automation. A proxy restarted them once each per task, averaging 6.61 seconds for A and 5.21 for B. C resumed automatically. Codex acted as the operator. Human response times were not measured.

Proxy time runs from opening the notification to sending the instruction. C saved 5.88 seconds of proxy time over A. Machine plus proxy time was 1.31 seconds longer for C. The wait before opening notifications was 10.20 seconds shorter, so C finished 6.6% sooner including the queue. Operator ordering across concurrent tasks and tool latency affect that queue.

| Run | Extra inputs | Repair | Machine | Without queue | With queue | Tokens | Estimated cost |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1A | 1 | 4.231 | 96.114 | 114.135 | 131.401 | 661,633 | $0.16906 |
| 1B | 1 | 4.271 | 140.026 | 156.679 | 177.909 | 851,019 | $0.21033 |
| 1C | 0 | 9.854 | 105.886 | 118.712 | 124.611 | 609,070 | $0.17327 |
| 2C | 0 | 8.808 | 107.684 | 119.692 | 127.092 | 586,080 | $0.20910 |
| 2B | 1 | 4.255 | 134.767 | 150.485 | 165.953 | 1,018,894 | $0.24130 |
| 2A | 1 | 5.474 | 103.087 | 121.653 | 138.095 | 766,975 | $0.18721 |

## What changed since [#98](live.md)

In #98, C committed additional tests after both policy failures. This time an independent validator checked a read-only copy during the turn. The same test failed on the original package and the broken candidate, then passed on a control with only the policy restored. That evidence prompted reuse of the existing test. Without observations from the validator, the supervisor skips classification. New requirements and demonstrated gaps still warrant tests.

C fixed the policy and reran the existing tests in the same turn both times. After the provider closed, a fresh full check on the original workspace verified the same commit observed at failure. No earlier pass was reused and no files were rolled back automatically. A and B also retained their commits in both trials.

| C per task | #98 | This run |
|---|---:|---:|
| Repair | 14.70 s | 9.33 s |
| In-turn check and response preparation | 1.28 s | 3.95 s |
| Machine | 104.25 s | 106.79 s |
| With queue | 127.43 s | 125.85 s |
| Tokens | 569,844 | 597,575 |
| Estimated cost | $0.19253 | $0.19118 |

Repair fell by 5.37 seconds (36.5%). The gap to A narrowed from 9.71 to 4.48 seconds. Repair starts when the host returns a failed verdict and ends at the next valid check request. This is measured at the local check command for A and B and at the supervisor and host boundary for C. For C it includes model responses, local tests, shutdown and preparation for the next check. Copying and probing the control took place before the failed verdict. The in-turn check and response preparation grew by 2.67 seconds and machine time grew by 2.54 seconds. The experiment cannot isolate individual feature effects or attribute the remaining gap.

Machine time sums processing after inputs were sent. The nested check and response preparation were subtracted from the model turn and counted once as host time. Final verification and mock PR confirmation were included. Setup and offline regrading were excluded. Two observations per condition cannot establish general performance.

## Token costs

The table gives **totals over two tasks**. All 18 model turns reported usage. Proxy conversations were excluded. The [same assumptions](operator.md) give $2 per million uncached input tokens, $0.10 for cached input and $10 for output. The account bill was not measured.

| Condition | Uncached input | Cached input | Output | Tokens | Estimated cost |
|---|---:|---:|---:|---:|---:|
| A | 65,625 | 1,354,021 | 8,962 | 1,428,608 | $0.3563 |
| B | 76,485 | 1,781,376 | 12,052 | 1,869,913 | $0.4516 |
| C | 83,804 | 1,100,879 | 10,467 | 1,195,150 | $0.3824 |

C saved 253,142 cached input tokens over A. The additional 18,179 uncached inputs and 1,505 outputs raised the two-task estimate by $0.02609.

## Independent checks and the default

- [Replay](recovery-reliability.json) compared six #98 submissions and 30 defects in API, CLI, policy, tests and scope. The previous version, current direct checks and current snapshot checks agreed on all 36 verdicts and caught every defect. All 150 prior Ruby cases and four more CLI cases passed in the comparison.
- [Offline regrading](recovery-regrade.json) confirmed 4/11 required checks with stale policy, then 11/11 required and 8/8 additional checks for all six new submissions. Each had one confirmed mock PR on the verified commit despite losing the first creation response. External PR latency was excluded.
- [In-turn feedback](https://github.com/ohamin26/workrelay/blob/ee5420744d062478574ea25e173b6411bb92e921/skills/workrelay/references/supervision.md) remains **off by default** for Codex and Claude Code. With `--live-verification`, only the intermediate check uses a separate copy. Copy errors and detected changes to either tree stop the check. A provisional result cannot authorize handoff. The default path keeps the full check after provider exit.
- Read-only permissions and change detection cannot prevent all access by processes running under the same OS account to the original checkout, credentials and verification records. Links, linked worktrees, shallow repositories and copies over the size limit are unsupported. Enable the option only with a trusted validator and separate access controls. Agreement on these cases cannot establish safety in arbitrary environments.

## Reproduction

The [frozen code](https://github.com/ohamin26/workrelay/tree/ee5420744d062478574ea25e173b6411bb92e921/tests/benchmark) ran on macOS arm64 on 2026-12-23. The task modified the semver 7.7.4 library and CLI with Node 22.23.1, npm 10.9.8, Ruby 4.0.5, Git 2.55.0, Codex CLI 0.179.0 and `gpt-6.2-sol` low. The same initial request and change as #98 ran concurrently in ABC then CBA order. The host interrupted the turn and closed the session 500 ms after readiness began. C used the three existing repair hints and all four changes together. Separate integration checks exercised the real Codex CLI and Claude Code 2.1.357 CLI. Claude used a local mock API. Performance figures cover Codex only.

Before running tests from the current checkout, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`.

```sh
node tests/benchmark/operator/report.cjs docs/benchmark/recovery.jsonl
npm run test:benchmark
```

Replay requires the six #98 Git bundles and the baseline commit. For a live run use macOS `sandbox-exec`, authenticated Codex and an interactive terminal following the [operator procedure](supervised.md). Live runs consume account usage without an experiment-level call or time cap.

Run the commands below from a separate [pinned checkout](https://github.com/ohamin26/workrelay/tree/ee5420744d062478574ea25e173b6411bb92e921).

```sh
OUT=$(mktemp -d)
node tests/benchmark/recovery/reliability.cjs "$BUNDLES_98"
node tests/benchmark/efficient/run.cjs --live "$OUT/trials" 1 --live-verification
node tests/benchmark/efficient/run.cjs --live "$OUT/trials" 2 --live-verification
```
