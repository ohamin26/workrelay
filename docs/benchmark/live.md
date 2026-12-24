# Independent feedback during a model turn

**English** | [한국어](live.ko.md)

**C repaired both failures in the recovery turn with zero additional interventions.** It used 17.4% fewer tokens than A and finished 9.69 seconds sooner including queue time. Repairs took 9.71 seconds longer and machine time increased by 9.88 seconds. Both [preregistered processing time targets](https://github.com/ohamin26/workrelay/issues/98#issuecomment-7981829641) were missed.

## Averages by condition

The [six observations](live.jsonl) cover two runs per condition. Times are seconds. Machine time includes repair.

| Arm | Extra inputs | Repair | Machine | Proxy | Queue | Without queue | With queue | Tokens |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A · Plain Codex | 1 | 4.99 | 94.37 | 17.73 | 25.03 | 112.10 | 137.12 | 689,818 |
| B · Instructions and notes | 1 | 5.24 | 137.35 | 15.55 | 18.90 | 152.90 | 171.80 | 944,745.5 |
| C · WorkRelay | 0 | 14.70 | 104.25 | 9.06 | 14.13 | 113.31 | 127.43 | 569,844 |

C saved 8.67 seconds of proxy interaction compared with A. Machine time plus proxy time was 1.21 seconds longer. The queue was 10.90 seconds shorter, so C finished sooner overall. The order in which the proxy opened concurrent notifications and tool latency affect these numbers. They cannot predict the time a human user would save.

Repair accounted for 9.71 seconds of the 9.88-second machine time gap. In both runs A removed the injected policy regression and resubmitted the original commit. C made a further commit adding regression coverage for prerelease ordering in wave one and a range with omitted options in wave two. The diffs added 12 and 5 lines respectively to `test.cjs` only. The timings cannot separate this work from model latency and process shutdown.

| Run | Extra inputs | Repair | Machine | Without queue | With queue | Tokens |
|---|---:|---:|---:|---:|---:|---:|
| 1A | 1 | 5.440 | 102.107 | 119.486 | 147.944 | 757,676 |
| 1B | 1 | 5.649 | 130.577 | 145.169 | 161.543 | 949,597 |
| 1C | 0 | 16.310 | 108.579 | 117.414 | 135.525 | 583,056 |
| 2C | 0 | 13.092 | 99.918 | 109.198 | 119.339 | 556,632 |
| 2B | 1 | 4.821 | 144.122 | 160.635 | 182.053 | 939,894 |
| 2A | 1 | 4.549 | 86.628 | 104.706 | 126.299 | 621,960 |

### Change from #94

In the [previous experiment](repair.md), C started a separate repair turn after recovery. This time C requested an independent check during recovery and received eligible failures and all three guidance features. Both runs recorded `live-feedback` and `provider-closed` before final verification. Neither needed a fallback repair turn.

C's average repair interval fell 25.6%, from 19.76 to 14.70 seconds. Machine time fell from 164.21 to 104.25 seconds and tokens dropped from 634,466.5 to 569,844. A's machine time also fell from 143.30 to 94.37 seconds. The repair gap between C and A narrowed from 13.33 to 9.71 seconds. With two runs per arm at different times, the overall change cannot be attributed solely to in-turn feedback.

## Timing and token accounting

- Repair starts when the host returns a failed verdict and ends at the next accepted verification request. A and B use the local desk command. C uses the supervisor and host boundary. Independent check execution is excluded. C includes the supervisor decision and evidence recording, model edits and local tests, and shutdown before the final request.
- Machine time sums processing after each submission. C attributes the nested check and feedback preparation to host time once, subtracting them from the recovery turn. Final verification and mock PR confirmation are included. Setup and post-run grading are excluded.
- Proxy time spans opening a notification through sending an instruction. Queue time ends when the proxy opens it. Codex acted as the operator. Resume, help and stop count as additional inputs beyond the common start and change approval. A and B each required one manual resume per run and received no external recovery or repair automation.

The table totals both runs. All 18 model turns reported usage. Proxy conversations are excluded. The [same assumptions as #94](operator.md) use $2 per million uncached input tokens, $0.10 per million cached input tokens and $10 per million output tokens. Actual billing was not measured.

| Arm | Uncached input | Cached input | Output | Total tokens | Estimated cost |
|---|---:|---:|---:|---:|---:|
| A | 54,844 | 1,316,118 | 8,674 | 1,379,636 | $0.3280 |
| B | 69,413 | 1,807,802 | 12,276 | 1,889,491 | $0.4424 |
| C | 85,547 | 1,043,176 | 10,965 | 1,139,688 | $0.3851 |

C used 272,942 fewer cached input tokens than A, but 30,703 more uncached input tokens and 2,291 more output tokens. At these prices the estimated cost was 17.4% higher.

## Verification and limits

The [baseline comparison](live-reliability.json) reproduced 11/11 required checks and 8/8 additional checks on all six #94 submissions with both versions. Both detected all 30 defects introduced individually in the API, CLI, policy, tests and scope. The 121 existing verification, handoff and repair cases passed along with 12 additional supervisor cases.

[Independent clones](live-regrade.json) reproduced 4/11 after the policy injection, then 11/11 and 8/8 after repair for all six new submissions. Each verified commit had one confirmed mock PR after a lost creation response. The experiment excludes external PR latency.

[Optional supervision](https://github.com/ohamin26/workrelay/blob/1e21862f0918aebebff04cd314246a0e7d4bc85e/skills/workrelay/references/supervision.md) gives the model no authority to select the command or grant a pass. Provisional passes create no success record. Full verification follows provider shutdown. Concurrent writes remain possible, so isolate the validator and private records. The benchmark uses a managed host embedding the same Ruby supervisor. A separate smoke test exercised the live Codex CLI tool round trip. Claude Code 2.1.357 received feedback and edited a file using a local mock API. Performance measurements cover Codex only.

## Reproduction

The [frozen harness](https://github.com/ohamin26/workrelay/tree/1e21862f0918aebebff04cd314246a0e7d4bc85e/tests/benchmark) ran on macOS arm64 on 2026-12-23 against the semver 7.7.4 library and CLI. It used Node 22.23.1, npm 10.9.8, Ruby 4.0.5, Git 2.55.0, Codex CLI 0.179.0 and `gpt-6.2-sol` low. Both concurrent waves (ABC, CBA) used the #94 input and change request. The host interrupted the live turn 500 ms into the readiness command and closed the session.

Before running tests from the current checkout, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`.

```sh
node tests/benchmark/operator/report.cjs docs/benchmark/live.jsonl
npm run test:benchmark
```

A rerun needs six #94 Git bundles, the baseline commit, macOS `sandbox-exec`, an authenticated Codex CLI and an interactive terminal. Follow the [proxy procedure](supervised.md) in isolation. Live execution consumes account usage with no experimental cap on calls or task duration.

Run the commands below from a separate [pinned checkout](https://github.com/ohamin26/workrelay/tree/1e21862f0918aebebff04cd314246a0e7d4bc85e).

```sh
OUT=$(mktemp -d)
node tests/benchmark/live/reliability.cjs "$BUNDLES_94"
node tests/benchmark/efficient/run.cjs --live "$OUT/trials" 1 --live-verification
node tests/benchmark/efficient/run.cjs --live "$OUT/trials" 2 --live-verification
```
