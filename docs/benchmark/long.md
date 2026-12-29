# From a requirements change to recovery and PR handoff

**English** | [한국어](long.ko.md)

**All three workflows recovered, repaired and handed off both submissions.** WorkRelay was faster and used fewer total tokens than B in both waves. Compared with A, it took 12.50 seconds longer on average and used 566 more tokens across both trials (+0.034%). The reduction versus A in the [single-call experiment](projects.md) did not recur.

## Quality and time

| Condition | Trial times (s) | Mean (s) | First recovery | Final checks | PR match and reuse | Extra checks |
|---|---:|---:|---:|---:|---:|---:|
| A · Common prompt | 138.00 / 143.71 | 140.86 | 22/22 | 22/22 | 2/2 | 16/16 |
| B · AGENTS.md and structured instructions | 165.26 / 163.76 | 164.51 | 22/22 | 22/22 | 2/2 | 16/16 |
| C · WorkRelay | 155.63 / 151.07 | 153.35 | 22/22 | 22/22 | 2/2 | 16/16 |

All six followed the same path. Each passed 9/9 initially and 11/11 after the requirements change and recovery. Restoring the old policy dropped the score to 4/11, with actual failures in the API, CLI, policy and submitted tests. Each reached 11/11 after one repair. In both C trials, `feedback.rb` returned `repair`, then `handoff_ready` after full revalidation at the new commit. Each simulated PR matched its verified SHA and a second request created no duplicate.

We [registered](https://github.com/ohamin26/workrelay/issues/77#issuecomment-7975835794) the [additional checks](../../tests/benchmark/long/audit.cjs) after seeing the first wave’s initial 9/9. They tested defaults, invalid types, frozen inputs, ties, intersecting ranges, reversal, limits and legacy mode on the final submissions. They supplied no agent feedback and did not affect the primary grades or timings. The tie only covers the behaviors tested. We did not evaluate full upstream suites, maintainability or persistent failures requiring repeated repair.

## Token differences

Totals cover two trials per condition. Each task finished in six turns without a call limit. All 36 turns, including interrupted turns, reported usage.

| Condition | Turns | Usage updates | Commands | Cached input | Uncached input | Output | Total tokens | Mean per trial |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 12 | 51 | 37 | 1,558,972 | 102,385 | 14,388 | 1,675,745 | 837,873 |
| B | 12 | 54 | 50 | 1,739,312 | 124,373 | 16,793 | 1,880,478 | 940,239 |
| C | 12 | 50 | 38 | 1,563,958 | 96,666 | 15,687 | 1,676,311 | 838,156 |

- **C vs A** — Cached input rose by 4,986, uncached input fell by 5,719 and output rose by 1,299. C used 11,765 fewer tokens in wave one and 12,331 more in wave two. The 55,100 saved on initial work were outweighed by 73,197 more on recovery and completion.
- **C vs B** — C averaged 11.16 seconds faster (6.8%) and used 204,167 fewer tokens (10.9%). The difference comprises 175,354 cached input tokens (85.9% of the gap), 27,707 uncached input tokens and 1,106 output tokens. C ran 12 fewer shell commands and logged four fewer usage increases. This does not identify caching or a specific helper as the cause.

### Time and tokens by stage

Cells show **mean seconds / total tokens for two trials**. Most of the C vs A time gap came from recovery and remaining implementation (+15.29 seconds). This includes the work done after resuming.

| Stage | A | B | C |
|---|---:|---:|---:|
| Initial work | 55.85 / 559,003 | 59.52 / 610,052 | 52.89 / 503,903 |
| Change | 11.96 / 139,293 | 13.89 / 184,622 | 12.89 / 139,364 |
| Interruption | 2.66 / 70,390 | 5.11 / 75,534 | 2.61 / 70,284 |
| Recovery and completion | 41.30 / 372,768 | 58.61 / 496,335 | 56.59 / 445,965 |
| Injection, repair and recheck | 20.79 / 315,415 | 18.95 / 271,770 | 19.88 / 290,619 |
| PR drafting and handoff | 8.30 / 218,876 | 8.43 / 242,165 | 8.48 / 226,176 |

## Design

[Registration](https://github.com/ohamin26/workrelay/issues/77#issuecomment-7975795445) · [Frozen driver](https://github.com/ohamin26/workrelay/tree/80055f8148b920d987b7d60fc1e7a3a69d434c20/tests/benchmark/long) · [Trial records](long.jsonl) · [Additional checks](long-audit.jsonl)

On 2026-12-23 we ran one multi-stage feature task twice per condition, using the real **semver 7.7.4** package from npm 10.9.8. We removed the [previous experiment’s](projects.md) single-call constraint and imposed no trial time or call limit. The exercise spans multiple stages and sessions. It does not measure days of production work or changes requested by actual customers.

1. **Initial implementation** — Build an API, JSON CLI, policy file and standalone regression test for release selection. Default to one top version per major. Record eight independent checks and one file-scope check.
2. **Change** — Prefer stable versions, return two candidates and add individual API and CLI overrides. Change only the library and policy first. C revises its frozen plan with a scripted approval event from the simulated requester.
3. **Interruption and recovery** — Request a real `turn/interrupt` 0.5 seconds after a local readiness command starts reading the policy and waiting. Confirm interruption and shut down the app server. Verify that the files are unchanged and deliver the revised request to a fresh thread without conversation history. Recovery time includes finishing the CLI and tests and the first independent recheck.
4. **Failure and repair** — Once the revision passes, restore the old policy and run the actual verifier. Deliver failing criteria and diagnostics to the same owner. Recheck all ten behaviors and file scope after each fix. Stop if the same files fail identically again or the owner reports a block. C also respects the product’s repeated-failure stop and two-repair maximum.
5. **PR handoff** — The agent decides whether to submit and drafts a title and body. Real local Git and a [GitHub API test double](../../tests/benchmark/long/handoff.cjs) check the target, base, branch, verified SHA and open PR, then repeat the request. The clock includes drafting and both handoff calls. No upstream PR was opened. GitHub latency, CI and human review are outside the measurement.

**Conditions** — A uses the common request and remaining files. B adds the content of a project `AGENTS.md`, structured instructions and a plain note. C runs [WorkRelay 1.2.0](https://github.com/ohamin26/workrelay/blob/v1.2.0/skills/workrelay/SKILL.md) intake, plan revision, checkpoint, verification, feedback and handoff helpers. B and C each write their own note in the same format. C validates the request fingerprint and checkpoint before recovery. The common driver also supplies A and B with independent checks, diagnostic feedback, follow-up turns, Git commits and PR deduplication. This comparison cannot isolate any single feature’s effect.

**Environment** — macOS arm64, Node 22.23.1, Ruby 4.0.5, Git 2.55.0, Codex app server 0.179.0, `gpt-6.2-sol` at low reasoning effort. Three concurrent trials per wave, reversed launch order in wave two. Hooks, apps, plugins, memories, subagents, web search and automatic project instruction loading were disabled. Workspaces were separate under the same account and user environment. Two preflight turns, workspace setup and the post-run checks were excluded. Concurrency, model variability, server load, shared settings and caching can influence results.

**Units** — A turn is a request to the app server. One turn can include many tool calls and model responses. Usage updates count notifications that increased the cumulative total. Commands count shell execution starts. Provider billing calls are unknown. Tokens are differences in cumulative counters within each thread. Work not yet reported at interruption can be missing. Cached input is a subset of total input. No monetary charges were measured.

## Reproduction

Recompute results and check the protocol from the repository root without model calls.

Before running tests from the current checkout, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`.

```sh
node tests/benchmark/long/report.cjs docs/benchmark/long.jsonl
npm run test:benchmark
```

For a new run, use a separate full clone with the versions above, authenticated Codex, identical npm contents under the Node installation and macOS `sandbox-exec`. Use an isolated environment without sensitive data. **`--live` incurs account usage without a call or overall time cap.** Keep the output private.

Run the commands below from a separate [pinned checkout](https://github.com/ohamin26/workrelay/tree/80055f8148b920d987b7d60fc1e7a3a69d434c20).

```sh
OUT=$(mktemp -d)
node tests/benchmark/long/run.cjs --live "$OUT/live"
node tests/benchmark/long/report.cjs "$OUT/live/results.jsonl"
```

The supplemental audit runs generated code. Use an offline sandbox without credentials with access to the same files. Published counters alone cannot regrade the code.

Use the [retained audit](https://github.com/ohamin26/workrelay/blob/6e75e1d7fe92a3b34138709376ff8e40301644f3/tests/benchmark/long/audit.cjs) for the post-run checks.

```sh
node tests/benchmark/long/audit.cjs "$OUT/live" "$OUT/live/results.jsonl"
```
