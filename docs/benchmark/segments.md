# From failed verification to a confirmed PR

**English** | [한국어](segments.ko.md)

**WorkRelay (C) completed both runs with independent verification and no extra operator intervention. It missed all four performance targets against plain Codex (A).** Compared with [#104](recovery.md), C cut repair time by 33.6%, from 9.33 to 6.20 seconds. A also improved, from 4.85 to 4.30 seconds.

## Mean per task

Each arm ran twice under the [preregistered protocol](https://github.com/ohamin26/workrelay/issues/112#issuecomment-8012980210). Times are in seconds. Machine time includes repair. Differences use unrounded values.

| Arm | Extra inputs | Repair | Machine | Proxy | Queue | Excl. queue | Incl. queue | Tokens | Estimated cost |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A · Plain Codex | 1 | 4.30 | 85.38 | 14.80 | 60.03 | 100.18 | 160.21 | 643,671 | $0.17502 |
| B · Instructions and notes | 1 | 15.63 | 146.69 | 14.45 | 41.18 | 161.15 | 202.33 | 951,701 | $0.24831 |
| C · WorkRelay | 0 | 6.20 | 97.41 | 11.09 | 52.18 | 108.50 | 160.67 | 667,448.5 | $0.22856 |

- C took 1.90 seconds longer to repair and 12.03 seconds longer to run than A. Proxy actions saved 3.71 seconds, leaving an 8.32-second gap excluding queue time. Including the queue, C took 0.47 seconds longer.
- Each arm required a start and approval of the changed request. Only subsequent resumes, help and stops counted as extra interventions. A and B each needed one manual resume per task, averaging 4.33 and 3.98 seconds of proxy action, respectively. C resumed automatically. Internal model calls do not count as user input. Codex acted as the user. Human response time was unmeasured.
- In wave two, the proxy session compacted its context while the arms ran concurrently. Waiting for the proxy to open the first result added 94.29 seconds for A, 61.95 for B and 96.31 for C. All waits remain in the totals. Tool latency and attention order affect this comparison. Excluding the queue retains machine time and the proxy's actions after opening each notification.

| Trial | Extra inputs | Repair | Machine | Excl. queue | Incl. queue | Tokens | Estimated cost |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1A | 1 | 5.311 | 89.995 | 103.537 | 122.820 | 664,549 | $0.20523 |
| 1B | 1 | 4.565 | 141.414 | 153.960 | 166.452 | 984,800 | $0.28064 |
| 1C | 0 | 5.989 | 90.364 | 100.305 | 108.343 | 621,055 | $0.19874 |
| 2C | 0 | 6.408 | 104.446 | 116.689 | 213.002 | 713,842 | $0.25838 |
| 2B | 1 | 26.689 | 151.969 | 168.332 | 238.205 | 918,602 | $0.21598 |
| 2A | 1 | 3.285 | 80.759 | 96.814 | 197.590 | 622,793 | $0.14481 |

## Where the time went

The [timeline](segments-timeline.json) uses a monotonic clock. Only the first three rows sum to machine time. Subsequent intervals overlap. A and B request a recheck before provider shutdown, hence the empty entries.

| Mean seconds | A | B | C |
|---|---:|---:|---:|
| Initial implementation | 38.631 | 72.134 | 41.370 |
| Change to interruption | 7.756 | 17.585 | 10.337 |
| Resume to finish | 38.990 | 56.973 | 45.699 |
| First independent check | 0.834 | 0.818 | 2.336 |
| Failure ready → feedback | 0.001 | 0.001 | 0.060 |
| Feedback → first command | 1.508 | 1.613 | 1.431 |
| Feedback → observed restoration | 4.190 | 6.518 | 5.070 |
| Restoration → recheck request | 0.108 | 9.109 | 1.069 |
| Restoration → turn complete | 7.239 | 18.634 | 1.040 |
| Turn complete → provider closed | 0.066 | 0.063 | 0.025 |
| Provider closed → recheck request | — | — | 0.004 |
| Recheck request → first pass | 1.143 | 1.083 | 1.107 |
| First passing check only | 1.121 | 1.059 | 1.081 |
| First pass → PR confirmed | 3.567 | 4.445 | 0.678 |
| PR creation → confirmation | 1.334 | 0.855 | 0.651 |
| Feedback → both turn and PR complete | 11.430 | 25.152 | 7.925 |

**The #104 repair clock ends at the next valid verification request.** It starts as the desk emits a failure for A and B, or as C's host handles the failure. Reconstructing this interval from the new timestamps differs by less than 2 ms per trial. A passive observer sampled the revised policy about every 20 ms. The last mismatch and first match were 19.8–22.2 ms apart. Exact write and model receipt times are unknown.

The 1.90-second C–A gap splits into about 0.06 seconds for feedback delivery, 0.88 seconds from delivery to observed restoration and 0.96 seconds from restoration to recheck request. C restored the policy 0.47 seconds earlier in wave one and 2.23 seconds later in wave two. Of C's 1.069 seconds after restoration, 1.040 went to finishing the model turn and 0.025 to closing the process. In 2B, the first recheck request came 18.16 seconds after restoration. B checked the passing commit again. That extra check contributes to elapsed time only.

**A shared endpoint changes the comparison.** A and B confirmed the PR and then wrote their final responses. C returned a completion marker and exited before the host reverified and handled the PR. From feedback until both the turn and PR confirmation finished, C saved 3.50 seconds against A. This additional measure leaves the original repair metric intact. Across the whole task C spent 2.74 seconds more on initial work, 2.58 more on the change until interruption and 6.71 more after resuming.

C's start included 0.537 seconds of preflight checks. Its first independent check took 2.336 seconds, including 0.970 for snapshot preparation, 1.004 for isolated execution and 0.310 for integrity checks and cleanup. Isolated execution included 0.774 seconds for grading and 0.178 for the control experiment. All of this preceded feedback. Process startup and data transfer also contribute to the elapsed interval.

## Tokens and estimated cost

The [observations](segments.jsonl) include usage for all 18 model turns, including interruptions. The table sums both trials. We subtracted cached input from total input, then used #104's assumed rates of $2 per million uncached input tokens, $0.10 per million cached input tokens and $10 per million output tokens. These estimates cover participant models only. Actual charges and proxy costs were unmeasured.

| Arm | Uncached input | Cached input | Output | Total | Estimated cost |
|---|---:|---:|---:|---:|---:|
| A | 72,563 | 1,206,351 | 8,428 | 1,287,342 | $0.3500411 |
| B | 93,950 | 1,796,546 | 12,906 | 1,903,402 | $0.4966146 |
| C | 118,474 | 1,206,471 | 9,952 | 1,334,897 | $0.4571151 |

C used 3.7% more tokens and cost 30.6% more than A. The difference per task was only 60 cached tokens, but C used 22,955.5 more uncached input tokens and 762 more output tokens. Uncached input accounted for about $0.04591 of the $0.05354 gap. C cost less in wave one. In wave two, A used 22,424 uncached input tokens and C used 69,917. Shorter prompts alone cannot predict cache hits or exploration across all calls.

Against C in #104, machine time fell 9.38 seconds and time excluding the queue fell 10.71 seconds. Time including the queue rose 34.82 seconds, tokens rose 11.7% and cost rose 19.5%. C combined evidence-based repair guidance, short completion markers, deduplicated context, faster snapshot preparation, OS isolation and conditional activation. Two trials cannot establish individual feature effects or long-run performance.

## Verification and scope

- [Replaying #104](segments-reliability.json) covered six prior submissions and 30 injected API, CLI, policy, test and scope defects. The baseline, current direct and isolated checks agreed on all 36 input fingerprints and verdicts. All 30 faults were detected. The comparison retained 162 Ruby cases and covered 166 current cases.
- [Regrading fresh clones](segments-regrade.json) reproduced 4/11 on the stale policy and 11/11 plus 8/8 after repair for all six new submissions. Each retained its first commit and confirmed exactly one mock PR on the verified commit despite a lost creation response. Live GitHub latency was excluded. The npm fixture lacked the upstream test tool `tap`. The comparison used the predefined checks.
- In C, the existing test failed on the baseline and candidate but passed after restoring the policy alone in a control copy. The host checked the changed file and commit before suggesting a target. The model made the repair. Only a fresh full check on the original checkout after model exit authorized handoff.
- [Live verification](https://github.com/ohamin26/workrelay/blob/676dfadd915e87785c55f776f5654febed6893a7/skills/workrelay/references/supervision.md) defaults to `auto`. It requires a trusted validator declaring compatibility, a supported Git layout and CLI version, and a working macOS isolation probe. Unsupported environments retain post-exit verification. An isolation error or detected mutation during a live check stops the run. Isolation covers the intermediate validator and descendants. Keep secrets outside the snapshot and separately protect final validation on the original checkout.
- Performance measurements cover Codex only. Separate smoke tests verified automatic selection, in-turn failure delivery and final verification with Codex CLI 0.179.0 and Claude Code 2.1.357. The real Claude CLI used a local mock API.

## Reproduction

The [frozen implementation](https://github.com/ohamin26/workrelay/tree/676dfadd915e87785c55f776f5654febed6893a7/tests/benchmark) ran on 2026-12-24 on macOS arm64 with semver 7.7.4, Node 22.23.1, npm 10.9.8, Ruby 4.0.5, host Git 2.55.0, isolated Git 2.54.0, Codex CLI 0.179.0 and `gpt-6.2-sol` on low effort. The same library and CLI task as #104 ran concurrently in ABC and CBA order. The session closed 500 ms after the readiness command started during the change. The first verification injected the old policy. C's embedded host ran the automatic capability checks with a known compatible Node validator. Recompute totals and per-run intervals with the following commands.

Before running tests from the current checkout, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`.

```sh
node tests/benchmark/operator/report.cjs docs/benchmark/segments.jsonl
node tests/benchmark/segments/report.cjs
npm run test:benchmark
```

Historical comparison requires all six #104 Git bundles and the reference commit. Live replication uses macOS `sandbox-exec`, authenticated Codex and an interactive terminal following the [proxy procedure](supervised.md). There is no experimental call or time cap. Account usage applies.

Run the commands below from a separate [pinned checkout](https://github.com/ohamin26/workrelay/tree/676dfadd915e87785c55f776f5654febed6893a7).

```sh
node tests/benchmark/segments/reliability.cjs "$BUNDLES_104"
OUT=$(mktemp -d)
export WORKRELAY_BENCHMARK_SEGMENTS=1
node tests/benchmark/efficient/run.cjs --live "$OUT/trials" 1 --live-verification
node tests/benchmark/efficient/run.cjs --live "$OUT/trials" 2 --live-verification
```
