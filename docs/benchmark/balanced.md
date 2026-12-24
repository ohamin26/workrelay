# Six balanced rounds of Codex with and without WorkRelay

**English** | [한국어](balanced.ko.md)

**WorkRelay (C) verified and handed off all six tasks without extra operator input.** It saved 12.95 seconds per task including the queue and used 4.7% fewer tokens than plain Codex (A). Queue time accounted for 11.34 seconds of the gap. Excluding the queue, each won three rounds. C took longer to repair in every round and cost 7.3% more on the observed token mix.

The [preregistered experiment](https://github.com/ohamin26/workrelay/issues/114#issuecomment-8013742599) repeated [#112](segments.md) 18 times. Summary cells show **mean / median / sample standard deviation**. Times are in seconds. Each group has six observations, with no exclusions. SD uses a denominator of five. The SD of a percentage is in percentage points. Comparisons use unrounded data.

## Per task

| Metric | A · Plain Codex | B · Instructions and notes | C · WorkRelay |
|---|---:|---:|---:|
| Extra interventions | 1 / 1 / 0 | 1 / 1 / 0 | 0 / 0 / 0 |
| Extra action time | 6.884 / 6.891 / 0.733 | 6.240 / 6.230 / 0.869 | 0.000 / 0.000 / 0.000 |
| Repair per #112 | 4.048 / 4.203 / 0.547 | 4.401 / 3.922 / 1.182 | 6.497 / 6.589 / 1.473 |
| Machine time | 100.870 / 105.087 / 9.105 | 127.044 / 117.418 / 23.984 | 107.682 / 106.053 / 9.468 |
| All proxy actions | 20.955 / 19.646 / 4.140 | 20.336 / 20.309 / 3.364 | 12.536 / 12.445 / 1.514 |
| Notification queue | 25.080 / 21.056 / 11.271 | 23.106 / 23.783 / 2.766 | 13.737 / 11.195 / 8.946 |
| Total excl. queue | 121.825 / 123.669 / 9.759 | 147.380 / 138.422 / 21.758 | 120.217 / 118.163 / 10.604 |
| Total incl. queue | 146.905 / 143.094 / 16.415 | 170.486 / 163.727 / 22.602 | 133.954 / 131.283 / 12.876 |
| Total tokens | 696,131.7 / 696,087 / 52,253.7 | 852,430 / 848,545.5 / 71,489.5 | 663,206.8 / 658,720 / 29,496.5 |
| Observed usage cost | $0.17690 / $0.17388 / $0.02348 | $0.20775 / $0.20859 / $0.00888 | $0.18983 / $0.18364 / $0.01773 |
| At pooled cache rate | $0.18056 / $0.18232 / $0.01482 | $0.21792 / $0.22120 / $0.01289 | $0.17599 / $0.17349 / $0.00699 |

Codex acted as the user. Each task required a start and approval of changed requirements. Only further resumes, help and stops counted as extra interventions. The proxy manually resumed A and B once per task. C recovered automatically. Model calls and independent checks did not count as interventions. Human response times were unmeasured.

Time excluding the queue combines machine time and actions between opening a notification and sending a response. Time including the queue also counts the wait before opening each notification. Proxy attention and tool latency affect both measures. Compared with A, C took 6.81 seconds longer on the machine and saved 8.42 seconds of proxy actions and 11.34 seconds of waiting.

### Comparisons within each round

Negative differences mean C was lower. The median of the six differences can differ from the difference of the two medians.

| Within-wave difference | C − A | C − B | C lower than A |
|---|---:|---:|---:|
| Repair | 2.449 / 2.823 / 1.725 | 2.097 / 1.935 / 1.899 | 0/6 |
| Machine | 6.812 / 6.728 / 11.219 | -19.363 / -13.203 / 25.847 | 1/6 |
| Excl. queue | -1.608 / 0.976 / 9.190 | -27.163 / -23.365 / 24.758 | 3/6 |
| Incl. queue | -12.952 / -10.629 / 9.387 | -36.532 / -33.523 / 18.177 | 6/6 |
| Feedback → turn and PR complete | -3.328 / -2.562 / 2.393 | -5.642 / -5.005 / 2.308 | 6/6 |
| Tokens | -32,924.8 / -13,499.5 / 50,491.8 | -189,223.2 / -201,389 / 92,022.3 | 4/6 |
| Estimated cost | $0.01293 / $0.01118 / $0.03581 | -$0.01792 / -$0.01441 / $0.02016 | 2/6 |
| At pooled cache rate | -$0.00458 / $0.00050 / $0.01436 | -$0.04193 / -$0.04472 / $0.01864 | 3/6 |

For time excluding the queue, the mean difference of −1.61 seconds is small relative to the 9.19-second SD of differences. The paired median is +0.98 seconds. There is little evidence of a consistent speedup on this measure. Compared with B, C saved 18.4% of time excluding the queue, 22.2% of tokens and 8.6% of estimated cost.

## Cache and cost

The [observations](balanced.jsonl) cover all 54 model turns including interruptions. Uncached input equals total input less cached input. We used #112's rates of $2 per million uncached input tokens, $0.10 per million cached input tokens and $10 per million output tokens. These estimates cover the participant models. Actual charges and proxy and replay costs were unmeasured.

| Metric | A · Plain Codex | B · Instructions and notes | C · WorkRelay |
|---|---:|---:|---:|
| Uncached input | 31,018.3 / 28,372.5 / 10,616.9 | 35,006.5 / 35,580.5 / 3,325.6 | 38,654.3 / 32,716 / 9,664 |
| Cached input | 660,229.5 / 653,759.5 / 51,695.8 | 811,767.7 / 809,492.5 / 70,409 | 619,495.5 / 613,591.5 / 35,674.9 |
| Output | 4,883.8 / 5,064 / 523.6 | 5,655.8 / 5,584.5 / 411.8 | 5,057 / 5,081 / 244.4 |
| Cached share of input | 95.51% / 95.98% / 1.53% | 95.85% / 95.82% / 0.44% | 94.09% / 94.99% / 1.65% |
| Initial uncached input | 14,515 / 14,530 / 369.7 | 16,389.2 / 16,285 / 991.5 | 14,169.8 / 13,939 / 564.5 |
| Change uncached input | 1,257.7 / 1,152 / 197.7 | 2,154.8 / 2,029.5 / 733.3 | 1,123.5 / 1,090.5 / 151.7 |
| Uncached input after restart | 15,245.7 / 12,186 / 10,675.9 | 16,462.5 / 17,425 / 3,034.5 | 23,361 / 17,478.5 / 9,962.8 |
| Usage updates | 22 / 22 / 1.41 | 25.83 / 25.5 / 1.94 | 20.83 / 20.5 / 0.98 |
| Commands | 19.83 / 19 / 2.86 | 23.83 / 24.5 / 1.94 | 16.67 / 17 / 1.51 |

C used 7,636 more uncached input tokens per task than A. It used about 479 fewer during initial implementation and the change combined, then **8,115 more after restart**. C's uncached input on recovery reached 35,334 and 36,995 in rounds two and four. A also reached 35,356 in round one.

We applied the pooled cached input share of **95.2336%** to each trial while retaining its input and output volumes. C cost $0.01293 more per task on observed usage and $0.00458 less at the common rate. The $0.01751 swing measures the contribution of cache mix in this calculation. Server caches were uncontrolled. This calculation cannot establish actual savings or the effect of caching on latency.

### Starting position

Each column includes two trials each of A, B and C. The recorded dispatch and first model turn orders matched the schedule. The initial uncached input difference between first and third for A and C in #112 (roughly 32,000 vs 14,000) did not recur. Across full tasks, the third position had a 1.26 percentage point advantage in mean cache rate over the first. Concurrent arms may resume in another order.

| By starting position | First | Second | Third |
|---|---:|---:|---:|
| Initial uncached input | 14,714.5 / 14,420.5 / 1,042.2 | 14,984.5 / 14,893 / 750 | 15,375 / 14,797.5 / 1,716.9 |
| Overall cache rate | 94.59% / 95.03% / 1.88% | 95.01% / 95.38% / 1.58% | 95.85% / 95.80% / 0.58% |
| All uncached input | 38,235 / 35,580.5 / 10,254.5 | 35,532.5 / 32,983 / 8,296.2 | 30,911.7 / 32,180 / 6,729.4 |
| Observed usage cost | $0.19699 / $0.20259 / $0.01818 | $0.19427 / $0.19460 / $0.01537 | $0.18322 / $0.17766 / $0.02874 |
| At pooled cache rate | $0.19015 / $0.18772 / $0.02176 | $0.19257 / $0.18968 / $0.02036 | $0.19175 / $0.18319 / $0.02851 |

## From failure to handoff

Only the first three rows of the [monotonic timing record](balanced-timeline.json) sum to machine time. Subsequent intervals overlap. A and B rechecked before process exit. The observer sampled the policy about every 20 ms. The last mismatch and first match were 19.2–21.7 ms apart.

| Metric | A · Plain Codex | B · Instructions and notes | C · WorkRelay |
|---|---:|---:|---:|
| Initial implementation | 46.402 / 46.369 / 4.834 | 65.176 / 55.401 / 20.347 | 42.464 / 41.828 / 3.987 |
| Change to interruption | 9.905 / 8.258 / 2.850 | 11.463 / 11.609 / 5.028 | 9.932 / 9.187 / 2.430 |
| Restart through finish | 44.563 / 44.015 / 7.903 | 50.406 / 50.839 / 2.657 | 55.285 / 53.881 / 10.568 |
| Resumed turn → first request | 31.728 / 31.590 / 7.325 | 35.393 / 36.375 / 3.629 | 43.829 / 42.582 / 9.818 |
| First independent check | 0.825 / 0.839 / 0.045 | 0.825 / 0.825 / 0.052 | 2.307 / 2.253 / 0.110 |
| Failure ready → feedback | 0.001 / 0.001 / 0.000 | 0.001 / 0.001 / 0.000 | 0.062 / 0.059 / 0.009 |
| Feedback → first command | 1.664 / 1.692 / 0.060 | 1.751 / 1.647 / 0.210 | 1.688 / 1.634 / 0.289 |
| Feedback → observed restoration | 3.983 / 4.141 / 0.540 | 4.325 / 3.865 / 1.174 | 4.944 / 4.640 / 1.162 |
| Restoration → recheck request | 0.065 / 0.062 / 0.010 | 0.076 / 0.056 / 0.058 | 1.493 / 1.447 / 0.496 |
| Restoration → turn complete | 7.498 / 7.272 / 0.975 | 9.470 / 8.905 / 1.637 | 1.467 / 1.419 / 0.494 |
| Turn complete → process closed | 0.059 / 0.062 / 0.007 | 0.067 / 0.064 / 0.019 | 0.022 / 0.022 / 0.002 |
| Process closed → recheck request | — | — | 0.004 / 0.004 / 0.000 |
| Request → pass | 1.084 / 1.081 / 0.029 | 1.093 / 1.094 / 0.025 | 1.070 / 1.063 / 0.040 |
| Final check alone | 1.063 / 1.061 / 0.029 | 1.071 / 1.073 / 0.023 | 1.045 / 1.039 / 0.041 |
| Pass → PR confirmation | 3.733 / 3.531 / 0.828 | 4.970 / 4.875 / 1.075 | 0.646 / 0.634 / 0.037 |
| Create → confirmation | 1.236 / 1.434 / 0.562 | 1.449 / 1.679 / 0.712 | 0.620 / 0.608 / 0.035 |
| Feedback → both turn and PR complete | 11.481 / 11.451 / 1.247 | 13.794 / 13.483 / 1.471 | 8.153 / 8.291 / 1.496 |
| Both independent checks | 1.887 / 1.886 / 0.066 | 1.896 / 1.884 / 0.057 | 3.353 / 3.290 / 0.146 |

- **Repair per #112** starts as the local command emits a failure for A and B or as the supervisor processes it for C. It ends at the next valid check request. C's 2.45-second gap against A splits into about 0.06 seconds for delivery, 0.96 seconds from feedback to observed restoration and 1.43 seconds from restoration to recheck request. Finishing the model response accounted for 1.47 of C's 1.49 seconds after restoration.
- **Time to a common endpoint** from failure feedback until both the model turn and PR confirmation finished favored C in all six rounds. A and B confirmed the PR and reported it. C exited before the supervisor ran the independent final check and handed off. This complementary interval leaves the repair metric intact.
- From resumed model turn start to the first verification request, C took 12.10 seconds longer than A on average. This preceded failure feedback and includes model and tool calls, editing and self-tests. Individual command completion and server latency are unavailable.

## WorkRelay processing

The live host total covers intake with preflight, registering the change and supervisor time outside model work. The nested verification interval is charged to the supervisor exactly once. **1.58 seconds** on average remained after both independent checks, including supervisor startup, checkpointing, communication and PR confirmation. Subintervals overlap.

| Live C (s) | Mean / median / SD |
|---|---:|
| All host time | 4.936 / 4.926 / 0.247 |
| Two independent checks | 3.353 / 3.290 / 0.146 |
| Host outside both checks | 1.583 / 1.619 / 0.147 |
| Intake with preflight | 0.533 / 0.576 / 0.139 |
| Preflight alone | 0.480 / 0.516 / 0.137 |
| Record revision | 0.159 / 0.162 / 0.009 |
| Create and confirm PR | 0.620 / 0.608 / 0.035 |
| Snapshot preparation | 0.993 / 0.969 / 0.093 |
| Isolated execution | 0.983 / 0.984 / 0.026 |
| Grading within isolation | 0.763 / 0.762 / 0.024 |
| Diagnosis within isolation | 0.167 / 0.167 / 0.004 |
| Integrity checks and cleanup | 0.277 / 0.290 / 0.030 |

### Same submissions without model calls

The [separate paired replay](balanced-overhead.json) ran alone after the live trials. We cloned the same six #112 submissions for both paths, alternated which path ran first, injected the same stale policy and compared input fingerprints. A script restored the committed bytes. There were zero model calls. Cloning and scripted restoration time are excluded.

| Paired replay (s) | Mean / median / SD |
|---|---:|
| Direct failure check | 0.802 / 0.804 / 0.014 |
| Isolated failure check | 2.168 / 2.195 / 0.150 |
| First check difference | 1.366 / 1.386 / 0.148 |
| Direct final check | 1.086 / 1.088 / 0.019 |
| Managed final check | 1.080 / 1.072 / 0.021 |
| Final check difference | -0.006 / -0.014 / 0.033 |
| Preflight | 0.446 / 0.440 / 0.052 |
| Intake | 0.049 / 0.049 / 0.005 |
| Record revision | 0.127 / 0.123 / 0.013 |
| Checkpoint, supervisor and communication | 0.241 / 0.242 / 0.010 |
| Mock PR handoff | 0.865 / 0.624 / 0.603 |
| Management outside independent checks | 1.728 / 1.499 / 0.627 |
| Total managed path | 4.977 / 4.770 / 0.681 |
| Difference vs two direct checks only | 3.089 / 2.903 / 0.666 |

The managed path averaged 4.98 seconds, 3.09 seconds above two direct checks alone. The isolated first check added 1.37 seconds. The final check differed by about −0.006 seconds. The 1.73 seconds outside the checks includes work such as intake and handoff that the direct checks alone do not perform. This difference cannot be assigned to the whole C–A latency gap or added again to live time.

## Verification

- Each arm detected all six injected faults. The [18 independent regrades](balanced-regrade.json) gave the same statistics per arm. Initial required checks passed were 4 / 4 / 0, repaired checks 11 / 11 / 0, additional checks 8 / 8 / 0 and confirmed mock PRs on the verified commit 1 / 1 / 0. Every trial retained the commit from first verification despite the injected fault. The first PR creation response was lost.
- C received failure feedback after an isolated snapshot check. Only a new full validation on the original checkout after model exit authorized handoff.
- [Historical replay](balanced-reliability.json) covered six clean #112 submissions and 30 API, CLI, policy, tests and scope defects. Reference direct, current direct and current macOS isolated verification agreed on all 36 fingerprints and verdicts. All 30 defects were detected.
- This was one package. The npm semver fixture lacked the upstream test tool `tap`. Scoring used the predefined independent and additional checks. The experiment excludes live GitHub latency and Claude performance. These observations cannot establish equivalence or savings on other projects.

## All 18 trials

| Trial | Position | Extra | Repair | Machine | Proxy | Queue | Excl. queue | Incl. queue | Tokens | Cache | Cost |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1A | 1 | 1 | 3.517 | 106.438 | 17.992 | 46.840 | 124.430 | 171.270 | 696,254 | 92.66% | $0.21418 |
| 1B | 2 | 1 | 4.666 | 171.823 | 15.784 | 23.808 | 187.607 | 211.415 | 828,348 | 96.51% | $0.20054 |
| 1C | 3 | 0 | 6.913 | 108.166 | 12.320 | 31.352 | 120.486 | 151.838 | 693,884 | 95.35% | $0.18055 |
| 2C | 1 | 0 | 6.942 | 104.443 | 11.396 | 12.545 | 115.839 | 128.384 | 632,238 | 91.99% | $0.20963 |
| 2B | 2 | 1 | 4.109 | 112.112 | 25.906 | 24.039 | 138.018 | 162.057 | 816,720 | 95.71% | $0.20489 |
| 2A | 3 | 1 | 3.275 | 85.910 | 24.680 | 22.248 | 110.590 | 132.838 | 621,417 | 96.45% | $0.14389 |
| 3B | 1 | 1 | 3.568 | 107.543 | 21.323 | 22.219 | 128.866 | 151.085 | 744,349 | 95.20% | $0.19555 |
| 3C | 2 | 0 | 5.190 | 107.663 | 13.660 | 12.859 | 121.323 | 134.182 | 701,231 | 95.25% | $0.18673 |
| 3A | 3 | 1 | 4.493 | 103.735 | 19.173 | 16.177 | 122.908 | 139.085 | 695,920 | 96.55% | $0.16690 |
| 4A | 1 | 1 | 4.390 | 107.092 | 27.244 | 26.898 | 134.336 | 161.234 | 766,905 | 96.72% | $0.17697 |
| 4C | 2 | 0 | 8.897 | 125.325 | 14.734 | 6.399 | 140.059 | 146.458 | 650,447 | 91.95% | $0.21399 |
| 4B | 3 | 1 | 3.658 | 118.648 | 20.177 | 26.572 | 138.825 | 165.397 | 868,743 | 95.68% | $0.21462 |
| 5C | 1 | 0 | 6.265 | 103.041 | 10.533 | 9.845 | 113.574 | 123.419 | 634,448 | 94.87% | $0.17331 |
| 5A | 2 | 1 | 4.015 | 93.514 | 16.524 | 19.863 | 110.038 | 129.901 | 659,077 | 95.15% | $0.17078 |
| 5B | 3 | 1 | 6.668 | 135.950 | 20.441 | 23.757 | 156.391 | 180.148 | 939,737 | 95.92% | $0.21860 |
| 6B | 1 | 1 | 3.735 | 116.188 | 18.384 | 18.240 | 134.572 | 152.812 | 916,683 | 96.09% | $0.21228 |
| 6A | 2 | 1 | 4.598 | 108.528 | 20.119 | 18.455 | 128.647 | 147.102 | 737,217 | 95.51% | $0.18867 |
| 6C | 3 | 0 | 4.777 | 97.451 | 12.570 | 9.419 | 110.021 | 119.440 | 666,993 | 95.11% | $0.17476 |

## Reproduction

The [frozen runner](https://github.com/ohamin26/workrelay/tree/96fba0980ad906b8ed0aaa7698d6e8ccfb38433f/tests/benchmark) used macOS arm64, Node 22.23.1, npm 10.9.8, Ruby 4.0.5, Git 2.55.0 (2.54.0 under isolation), Codex CLI 0.179.0 and `gpt-6.2-sol` on low effort. On 2026-12-24 we changed semver 7.7.4's API and CLI, revised the requirements and interrupted each session 500 ms after the readiness command started. The task and arm-specific prompts matched #112. There was no experimental time or call cap. Concurrent start orders were ABC, CBA, BCA, ACB, CAB, BAC.

Recompute statistics from the committed evidence with the commands below. JSON uses milliseconds and fractions. The report includes sample counts, each arm and position, within-wave differences and model-free comparisons.

Before running tests from the current checkout, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`.

```sh
D=docs/benchmark
node tests/benchmark/balanced/report.cjs "$D/balanced.jsonl" "$D/balanced-timeline.json" "$D/balanced-overhead.json"
npm run test:benchmark
```

Live replication needs authenticated Codex, macOS isolation and an interactive terminal and consumes account usage. Follow the [proxy procedure](supervised.md) to dispatch in the displayed order and handle changes and resumes manually. The supervisor resumes C. Set `BUNDLES_112` to the directory with the six prior Git bundles. The historical comparison needs the #113 merge commit.

Run the commands below from the [results merge commit](https://github.com/ohamin26/workrelay/tree/a93c5c6b537ad41833a1bec31b2ad784027c152c), which contains the recorded run driver and the post-run checks.

```sh
OUT=$(mktemp -d)
for wave in 1 2 3 4 5 6
do
  node tests/benchmark/balanced/run.cjs --live "$OUT/live" "$wave" --live-verification || break
done
node tests/benchmark/balanced/overhead.cjs "$BUNDLES_112" > "$OUT/overhead.json"
node tests/benchmark/balanced/regrade.cjs "$OUT/live" "$OUT/evidence"
node tests/benchmark/balanced/reliability.cjs "$BUNDLES_112" > "$OUT/reliability.json"
node tests/benchmark/balanced/report.cjs "$OUT/evidence/balanced.jsonl" "$OUT/evidence/timeline.json" "$OUT/overhead.json"
```
