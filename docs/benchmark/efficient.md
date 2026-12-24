# Automating task management while retaining verification

**English** | [한국어](efficient.ko.md)

**WorkRelay finished both runs with zero additional interventions and used 6.9% fewer tokens than plain Codex. Machine time was 7.32 seconds longer on average.** Two of the three [preregistered targets](https://github.com/ohamin26/workrelay/issues/89#issuecomment-7980171282) were met. Including notification waits, C finished 9.72 seconds earlier on average. The direction changed between waves.

## Per-task averages

Each arm ran twice. Times are in seconds. The [six observations](efficient.jsonl) contain timings, token counts, check events and mock PR outcomes.

| Arm | Extra inputs | Proxy | Machine | Queue | Without queue | With queue | Tokens |
|---|---:|---:|---:|---:|---:|---:|---:|
| A · Plain Codex | 1 | 16.55 | 112.37 | 20.75 | 128.92 | 149.67 | 718,989.5 |
| B · Instructions and notes | 1 | 15.76 | 141.50 | 21.43 | 157.26 | 178.69 | 905,844.5 |
| C · WorkRelay | 0 | 10.66 | 119.69 | 9.59 | 130.35 | 139.94 | 669,626 |

The proxy operator sent the initial request and approved the change in every arm. Resume, help and stop count as additional inputs. A and B each needed a single resume, averaging 5.80 and 4.89 seconds of interaction respectively. C needed none. That gives three total inputs for A and B and two for C. Codex acted as the proxy. Human response times were not measured.

Proxy time runs from opening a notification to submitting the next action and includes tool latency. Machine time includes processing after submission, including automatic management, validation, repairs and handoff. Their sum was 1.43 seconds longer for C than A. C spent 11.15 seconds less waiting for notifications to be opened. Scheduling the other arms also affects these waits. Setup and post-run grading are excluded.

| Wave and arm | Extra inputs | Tokens | Machine | Without queue | With queue |
|---|---:|---:|---:|---:|---:|
| 1A | 1 | 746,801 | 130.937 | 147.840 | 171.424 |
| 1B | 1 | 878,517 | 132.563 | 149.157 | 164.366 |
| 1C | 0 | 727,331 | 125.495 | 135.238 | 148.092 |
| 2C | 0 | 611,921 | 113.891 | 125.466 | 131.796 |
| 2B | 1 | 933,172 | 150.439 | 165.365 | 193.020 |
| 2A | 1 | 691,178 | 93.806 | 110.002 | 127.908 |

C took 5.44 seconds less machine time in wave one and 20.09 seconds more in wave two. Including waits, C finished 23.33 seconds earlier and 3.89 seconds later, respectively. Tokens fell by 2.6% and 11.5%. A single task with two waves cannot establish a general performance advantage.

## Token counts and estimated cost

These are **totals across both trials** in each arm. All 20 model turns reported usage. The parent proxy conversation is excluded. Estimates apply the [same historical rates as #84](operator.md), at $2 per million uncached input tokens, $0.10 per million cached input tokens and $10 per million output tokens. Actual billing was not measured.

| Arm | Uncached input | Cached input | Output | Total | Estimate |
|---|---:|---:|---:|---:|---:|
| A | 57,551 | 1,369,387 | 11,041 | 1,437,979 | $0.3625 |
| B | 59,625 | 1,739,030 | 13,034 | 1,811,689 | $0.4235 |
| C | 62,953 | 1,263,642 | 12,657 | 1,339,252 | $0.3788 |

C used 105,745 fewer cached input tokens, 5,402 more uncached input tokens and 1,616 more output tokens than A. The net reduction of 98,727 tokens coincided with a 4.5% increase in estimated cost.

Compared with [C in #84](supervised.md), extra interventions stayed at zero, and mean tokens dropped 20.9% from 846,395 to 669,626. Machine time fell from 120.53 to 119.69 seconds, while elapsed time including waits rose from 136.32 to 139.94 seconds. Model turns fell from five to four per task. Handoff averaged 7.69 seconds in the earlier model turn and 0.63 seconds in the direct command. The repair turn increased from 11.08 to 19.98 seconds. The combined changes and model variation prevent isolating each feature's effect.

## Verification reliability

- The [comparison log](efficient-reliability.json) covers the same six #84 commits graded with both versions. All passed 11/11 acceptance checks and 8/8 additional checks. Both versions detected all 30 separately introduced defects across API, CLI, policy, regression tests and scope, with matching observations and failure categories.
- Both versions passed 96 existing cases covering evidence (31), PR handoff (49), feedback (5) and supervision (11). Tests cover missing and altered evidence, changed commits, permissions and repeated failures. These controls only cover the tested cases.
- Independent clones of all six new submissions reproduced 4/11 after the stale policy was injected, then 11/11 and 8/8 after repair. The mock dropped the first creation response. Each trial ended with one confirmed mock PR for the verified commit. Live publication and review latency were excluded.

## Method and reproduction

The [frozen implementation](https://github.com/ohamin26/workrelay/tree/74caf761ac3ae9c1bc979341fb9166d0d80a4009/tests/benchmark/efficient) ran on macOS arm64 on 2026-12-23 with semver 7.7.4, Node 22.23.1, npm 10.9.8, Ruby 4.0.5, Git 2.55.0, Codex CLI 0.179.0 and `gpt-6.2-sol` at low effort. We reused the #84 library and CLI task, input and requirements change. Concurrent waves started in ABC and CBA order. The host interrupted the active turn 500 ms after the readiness command began and closed the app server. Separate event loops kept synchronous management and grading from blocking the other arms.

A and B followed the [manual procedure](operator.md). In C the host recorded approved inputs and checkpoints. The product supervisor decided when to recover or repair. Codex edited the code. Repair prompts retained the full active criteria and failure evidence, removing only identical fields with a matching ID. Direct handoff required full revalidation, reviewed fixed text and explicit mock publication authority. The `directMs` interval is already included in `auto-verify`. The experiment excludes model-written PR descriptions and separate publication approval waits.

The [host commands](https://github.com/ohamin26/workrelay/blob/74caf761ac3ae9c1bc979341fb9166d0d80a4009/skills/workrelay/references/supervision.md) support Codex and Claude Code. A separate live Codex CLI check confirmed repair and completion. The real Claude Code 2.1.357 CLI wrote a file and reported completion against a local mock API. Test doubles covered recovery, repair and handoff. We did not measure live Claude model performance.

Before running tests from the current checkout, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`.

```sh
node tests/benchmark/operator/report.cjs docs/benchmark/efficient.jsonl
node tests/benchmark/operator/report.cjs docs/benchmark/supervised.jsonl
npm run test:benchmark
```

The historical comparison requires the six original #84 Git bundles and reference commit. Live runs require an isolated environment with authenticated Codex, an interactive terminal and macOS `sandbox-exec`. Follow the [operator procedure](supervised.md). The experiment imposes no time or call cap and consumes account usage.

Run the commands below from a separate [pinned checkout](https://github.com/ohamin26/workrelay/tree/74caf761ac3ae9c1bc979341fb9166d0d80a4009).

```sh
node tests/benchmark/efficient/reliability.cjs "$BUNDLES_84"
OUT=$(mktemp -d)
node tests/benchmark/efficient/run.cjs --live "$OUT/trials" 1
node tests/benchmark/efficient/run.cjs --live "$OUT/trials" 2
node tests/benchmark/operator/report.cjs "$OUT/trials/results.jsonl"
```
