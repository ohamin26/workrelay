# How repair guidance affected verification failures

**English** | [한국어](repair.ko.md)

**WorkRelay completed both tasks without additional intervention and used 11.4% fewer tokens than plain Codex.** Repairs took 13.33 seconds longer and total machine time increased by 20.91 seconds. Both [preregistered time targets](https://github.com/ohamin26/workrelay/issues/94#issuecomment-7980997496) were missed.

## Six complete tasks

The [full observations](repair.jsonl) include two runs per arm. Times below are averages in seconds. Machine time already includes repair time.

| Arm | Extra inputs | Repair | Machine | Proxy | Queue | Without queue | With queue | Tokens |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A · Plain Codex | 1 | 6.43 | 143.30 | 16.34 | 22.34 | 159.64 | 181.98 | 715,780.5 |
| B · Instructions and notes | 1 | 5.40 | 168.98 | 16.36 | 23.60 | 185.34 | 208.94 | 818,000.5 |
| C · WorkRelay | 0 | 19.76 | 164.21 | 15.36 | 5.75 | 179.57 | 185.32 | 634,466.5 |

Of C's 20.91 extra machine seconds relative to A, 13.33 came from the repair interval. C still spent 7.58 seconds more outside that interval. Including proxy interaction, C took 19.93 seconds longer than A without waits and 3.34 seconds longer with waits. Compared with B, C saved 4.76 machine seconds and 22.4% of tokens.

| Wave and arm | Extra inputs | Repair | Machine | Without queue | With queue | Tokens |
|---|---:|---:|---:|---:|---:|---:|
| 1A | 1 | 6.877 | 145.255 | 162.635 | 189.302 | 660,532 |
| 1B | 1 | 5.207 | 169.108 | 185.828 | 214.119 | 833,501 |
| 1C | 0 | 18.263 | 168.591 | 185.809 | 192.702 | 613,718 |
| 2C | 0 | 21.258 | 159.835 | 173.336 | 177.933 | 655,215 |
| 2B | 1 | 5.594 | 168.846 | 184.846 | 203.761 | 802,500 |
| 2A | 1 | 5.980 | 141.347 | 156.650 | 174.662 | 771,029 |

- **Repair** starts when the host delivers a failed assessment and ends on the next valid verification request. The boundaries are the local desk command for A and B, and the supervisor bridge for C. This interval includes local testing and commands by the model. It excludes both independent check executions. For C it includes recording the failure, deciding to retry and preparing guidance.
- **Machine** covers processing after submission, including management, recovery, verification, repairs and mock handoff. **Proxy** runs from opening a notification to submitting an action, including tool latency. Their sum gives elapsed time without queueing. Waits before opening a notification depend partly on the order of handling other arms. Setup and post-run grading are excluded.
- Each task required an initial request and change approval. Any subsequent resume, help or stop counted as an extra intervention. A and B each needed one resume, averaging 5.00 and 5.46 seconds of interaction respectively. C resumed automatically. Codex acted as a proxy. Human response times were not estimated.

### Tokens and estimated cost

These are two-run totals. All 20 model turns reported usage. The parent proxy conversation is excluded. Estimates use the [same historical rates](operator.md) of $2 per million uncached input tokens, $0.10 per million cached input tokens and $10 per million output tokens. Actual bills were not measured.

| Arm | Uncached input | Cached input | Output | Tokens | Estimate |
|---|---:|---:|---:|---:|---:|
| A | 137,514 | 1,283,985 | 10,062 | 1,431,561 | $0.5040 |
| B | 148,157 | 1,475,797 | 12,047 | 1,636,001 | $0.5644 |
| C | 106,088 | 1,150,284 | 12,561 | 1,268,933 | $0.4528 |

Compared with [#89](efficient.md), C retained zero additional interventions and used 5.3% fewer tokens. Machine time increased from 119.69 to 164.21 seconds for C and from 112.37 to 143.30 seconds for A. The same task and tool configurations allow variation in service latency and model behavior. A had no separate repair timer in #89. Comparing only C's model repair turn across studies, the mean went from 19.98 to 19.70 seconds.

## Twenty isolated repairs

We cloned each of [the two #89 failures](efficient.jsonl) twice. Each round compared five variants on the same failed tree. The [isolated records](repair-variants.jsonl) cover four runs per variant. Changes are relative to disabling all three features. Counts show how often the variant beat the disabled baseline in the same round.

| Guidance | Repair seconds | Time change | Faster | Repair tokens | Token change | Fewer tokens |
|---|---:|---:|---:|---:|---:|---:|
| Disabled | 36.50 | — | — | 251,809.50 | — | — |
| Cause hints | 28.90 | -20.8% | 4/4 | 219,543.75 | -12.8% | 4/4 |
| Minimal fix | 30.43 | -16.6% | 3/4 | 231,855.50 | -7.9% | 3/4 |
| Diagnostics | 34.56 | -5.3% | 2/4 | 242,960.25 | -3.5% | 2/4 |
| All three | 30.67 | -16.0% | 2/4 | 195,047.00 | -22.5% | 4/4 |

Cause hints alone had the shortest mean time and reduced both time and tokens in all four rounds. Enabling everything used the fewest tokens on average and reduced time in two rounds. Individual effects cannot be added together.

- The source order was 1C, 2C, 2C, 1C. We reversed launch order on the second use of each source. Concurrent variants shared service capacity. Each repair began in a fresh session with no previous conversation. We checked identical failure fingerprints and four failing categories within each round and recorded which features reached the prompt.
- In complete tasks A and B repaired within their resume turn. C received a separate repair turn in the recovered session. The isolated experiment starts each case in a new session, so its times and token counts cannot be compared directly with A's full workflow. One task and a small sample limit generalization.

## Verification reliability and scope

The [comparison against the prior version](repair-reliability.json) shows that both versions passed all six #89 submissions at 11/11 plus 8/8 additional checks. Both detected all 30 separately introduced API, CLI, policy, regression test and scope defects with identical observations. Both passed the same 113 cases covering evidence, handoff, feedback, supervision, management and completion. This evidence covers the tested cases only.

All 26 new trials failed at 4/11 with the stale policy and reached 11/11 and 8/8 after one repair. Each produced one confirmed mock PR for the verified commit after the first creation response was lost. [Independent clones reproduced all six complete task grades](repair-regrade.json). Live PR publication and external review latency were excluded.

[Repair guidance](https://github.com/ohamin26/workrelay/blob/b720c832973ce7cd9fb188bfca1832d702845ab6/skills/workrelay/references/supervision.md) supports Codex and Claude Code. A separate real Codex CLI test confirmed file editing and completion. Claude Code 2.1.357 received all three aids and performed a file write and completion with the actual CLI against a local mock API. We did not measure live Claude model performance.

## Reproduction

The [frozen code](https://github.com/ohamin26/workrelay/tree/b720c832973ce7cd9fb188bfca1832d702845ab6/tests/benchmark) ran on macOS arm64 on 2026-12-23. The semver 7.7.4 API and CLI task used Node 22.23.1, npm 10.9.8, Ruby 4.0.5, Git 2.55.0, Codex CLI 0.179.0 and `gpt-6.2-sol` at low effort. Concurrent ABC and CBA waves reused the #89 input and change request. We interrupted the active turn 500 ms into the readiness command and closed the app server. A and B had no external resume or repair automation. C enabled all three features.

To check the recorded results, run the following commands.

Before running tests from the current checkout, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`.

```sh
node tests/benchmark/repair/report.cjs
node tests/benchmark/operator/report.cjs docs/benchmark/repair.jsonl
npm run test:benchmark
```

Reproduction requires the six #89 Git bundles, the reference commit, an authenticated Codex installation, an interactive terminal and macOS `sandbox-exec`. Use the [operator procedure](supervised.md) in an isolated environment without sensitive data. The preflight stops before dispatching a model. Live trials incur account usage and have no experimental call or time cap.

Run the commands below from a separate [pinned checkout](https://github.com/ohamin26/workrelay/tree/b720c832973ce7cd9fb188bfca1832d702845ab6).

```sh
OUT=$(mktemp -d)
node tests/benchmark/repair/reliability.cjs "$BUNDLES_89"
node tests/benchmark/repair/replay.cjs --check "$BUNDLES_89" "$OUT/check"
node tests/benchmark/repair/replay.cjs --live "$BUNDLES_89" "$OUT/variants"
node tests/benchmark/efficient/run.cjs --live "$OUT/trials" 1 --guided
node tests/benchmark/efficient/run.cjs --live "$OUT/trials" 2 --guided
```
