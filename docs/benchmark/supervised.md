# What changed with automatic recovery?

**English** | [한국어](supervised.ko.md)

**WorkRelay completed both interrupted tasks without another operator prompt.** Compared with the [previous runs](operator.md), C took two proxy inputs instead of three. Mean elapsed time fell by 7.68 seconds including the queue and rose by 8.66 seconds excluding it. Token use increased 19.9%.

## Means per task

Each entry shows [before](operator.jsonl) → [after](supervised.jsonl), with two trials per condition in each experiment. Times are in seconds.

| Condition | Extra inputs | Proxy activity | Machine | Queue | Excl. queue | Incl. queue |
|---|---:|---:|---:|---:|---:|---:|
| A · Basic request | 1 → 1 | 19.74 → 13.34 | 101.95 → 110.17 | 22.45 → 18.76 | 121.69 → 123.51 | 144.14 → 142.27 |
| B · Instructions and notes | 1 → 1 | 18.52 → 12.60 | 136.38 → 122.90 | 21.30 → 14.37 | 154.90 → 135.50 | 176.20 → 149.86 |
| C · WorkRelay | 1 → 0 | 19.40 → 8.56 | 101.03 → 120.53 | 23.57 → 7.23 | 120.43 → 129.09 | 144.00 → 136.32 |

A separate Codex acted as the operator. Starting the task and approving the requirements change were common inputs. Resuming, helping or stopping counted as extra inputs. Resumption took 4.76 seconds for A, 4.43 for B and zero for C, down from 6.34 for C previously. Human response time was unmeasured.

Proxy activity spans opening a notification to sending an input, including tool latency. Machine time covers processing after submission, including automatic verification, repair and handoff. Their sum excludes the queue. The queue adds the time before the operator opens a notification, including time spent handling other conditions in parallel. Setup and independent grading are outside the timer.

With queue time, C finished 5.95 seconds faster than A and 13.54 faster than B on average. Without it, C took 5.58 seconds longer than A and 6.40 less than B. Proxy activity and queue time declined for A and B too. Some of the reduction in C reflects faster handling of the common prompts.

## Tokens and quality

These are **totals over two trials per condition**. Uncached and cached input are disjoint. Output is counted once. Dollar estimates use the [same reference rates as before](operator.md). We did not measure charges to the account.

| Condition | Previous tokens | New uncached input | Cached input | Output | New tokens | Change | Previous → new estimate |
|---|---:|---:|---:|---:|---:|---:|---:|
| A | 1,369,603 | 83,225 | 1,241,486 | 11,529 | 1,336,240 | −2.4% | $0.3414 → $0.4059 |
| B | 1,711,314 | 60,163 | 1,665,958 | 12,322 | 1,738,443 | +1.6% | $0.4136 → $0.4101 |
| C | 1,412,131 | 80,106 | 1,600,949 | 11,735 | 1,692,790 | +19.9% | $0.3560 → $0.4377 |

C went from three to five model turns per task. Recovery, repair and handoff now have separate turns. The two automated repair and two handoff turns used 438,658 tokens in total. The previous resume turns included those activities, so the net increase was smaller at 280,659 tokens. Uncached input and output both increased. The estimate rose 22.9%. Usage was available for all 22 participant turns. The operator's own conversation is excluded.

All six submissions scored 4/11 after injection of the stale policy, 11/11 after repair and 8/8 on additional checks. Regrading independent clones reproduced those scores. The first successful mock PR response was lost. Each trial left exactly one confirmed mock PR matching the final commit. Live publication and external review delays were outside this test.

## Scope and reproduction

The [preregistered experiment](https://github.com/ohamin26/workrelay/issues/84#issuecomment-7979185372) used the [frozen implementation](https://github.com/ohamin26/workrelay/tree/a05922e3107301e9da93648f7babe10b272042f3/tests/benchmark/supervised) on 2026-12-23 on macOS arm64. The task changed the semver 7.7.4 library and CLI. It used Node 22.23.1, npm 10.9.8, Ruby 4.0.5, Git 2.55.0 and Codex 0.179.0 with `gpt-6.2-sol` low. Parallel waves started in ABC and CBA order with the same input digest and revised requirements. Two runs per condition on one task do not establish general speed or quality rankings.

A and B retained the [manual protocol](operator.md). For C, the benchmark host interrupted a running turn, closed the app server and reported the interruption to the [production supervisor](https://github.com/ohamin26/workrelay/blob/6e75e1d7fe92a3b34138709376ff8e40301644f3/skills/workrelay/scripts/lib/supervisor.rb). The supervisor decided when to recover, validate and repair. The host prompted a new Codex session to recover the checkpoint and requested a separate handoff turn through the existing mock PR helper after verification. The `auto-verify` timing row includes checks and all other non-model overhead, including communication with the supervisor.

The [standalone CLI](https://github.com/ohamin26/workrelay/blob/a05922e3107301e9da93648f7babe10b272042f3/skills/workrelay/references/supervision.md) ends at local verification. The experiment did not simulate losing the supervisor or rebooting the computer. Separate checks covered a live Codex edit and completion signal, plus real Claude Code 2.1.357 input, file write, completion and SIGTERM behavior against a local mock API. Test doubles exercised both end-to-end provider paths. Without Claude authentication, no live Claude model performance was measured.

The public JSONL files contain timing, usage, checks and commit identifiers. They omit private conversations and submitted code.

Before running tests from the current checkout, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`.

```sh
node tests/benchmark/operator/report.cjs docs/benchmark/operator.jsonl
node tests/benchmark/operator/report.cjs docs/benchmark/supervised.jsonl
npm run test:benchmark
```

Live runs need the environment above, an authenticated Codex CLI, an interactive terminal and macOS `sandbox-exec`. Use an isolated environment free of sensitive data. **Live runs consume account usage without an experimental call or time cap.** Open each waiting condition with `A view` and send the appropriate `A start`, `A change`, `A resume message`, `A help message` or `A stop` using the corresponding condition letter. Let C run unattended while automatic handling is active.

Run the commands below from a separate [pinned checkout](https://github.com/ohamin26/workrelay/tree/a05922e3107301e9da93648f7babe10b272042f3).

```sh
OUT=$(mktemp -d)
node tests/benchmark/supervised/run.cjs --live "$OUT/trials" 1
node tests/benchmark/supervised/run.cjs --live "$OUT/trials" 2
node tests/benchmark/operator/report.cjs "$OUT/trials/results.jsonl"
```
