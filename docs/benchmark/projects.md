# Comparing three Codex workflows on real npm packages

**English** | [한국어](projects.ko.md)

**Every condition passed all six submissions under independent grading.** Codex alone had the fastest mean time at 52.60 seconds. Adding WorkRelay took 2.01 seconds longer on average and used 16.8% fewer total tokens. Uncached input and output both increased. These data do not demonstrate higher quality or lower bills.

## Quality and time

| Condition | Artifacts | Features | Compatibility | Submitted tests¹ | Mean | Median | Min–max |
|---|---:|---:|---:|---:|---:|---:|---:|
| A · Codex alone | 6/6 | 48/48 | 12/12 | 6/6 | 52.60 s | 51.69 s | 46.47–58.02 s |
| B · Codex + instructions and prompt | 6/6 | 48/48 | 12/12 | 6/6 | 62.08 s | 62.09 s | 56.35–66.73 s |
| C · Codex + WorkRelay | 6/6 | 48/48 | 12/12 | 6/6 | 54.61 s | 56.29 s | 47.96–57.21 s |

¹ Submitted tests failed on the original and passed on the solution. All 18 trials declared completion and stayed in scope. No false completion claims, execution failures, timeouts or missing usage occurred. All six C trials also recorded local status `verified`.

**Could the submitted tests catch defects?** We [registered this secondary measure](https://github.com/ohamin26/workrelay/issues/75#issuecomment-7939767751) after starting the runs, before inspecting or grading submissions. We [introduced one defect at a time](../../tests/benchmark/projects/mutations.cjs) into copies of passing solutions. Examples include stripping build metadata, shifting the duplicate line number and dropping the inverse patch. Independent checks rejected each change and neutral wrappers passed. **Each condition caught 24/24 defects.** The same four defects were repeated per task. This does not establish comprehensive test quality or maintainability.

## Token usage

| Condition | Input | Cached subset | Uncached input | Output | Input + output | Mean per run |
|---|---:|---:|---:|---:|---:|---:|
| A | 971,600 | 830,057 | 141,543 | 11,784 | 983,384 | 163,897 |
| B | 976,567 | 824,624 | 151,943 | 14,521 | 991,088 | 165,181 |
| C | 805,629 | 659,635 | 145,994 | 12,680 | 818,309 | 136,385 |

- **C vs A** — C took 3.8% longer on average and used 165,075 fewer total tokens. Cached input fell by 170,422 tokens. Uncached input rose by 4,451 (+3.1%) and output by 896 (+7.6%).
- **C vs B** — C was 7.47 seconds faster on average (−12.0%) and used 172,779 fewer total tokens (−17.4%).
- **B vs A** — B took 18.0% longer on average and used 0.8% more total tokens.

### Differences by task

Each cell shows **mean seconds and total tokens over two trials**. C was faster than A only on `ini`, which accounted for about 78% of their aggregate token difference.

| Package | A · Alone | B · Instructions | C · WorkRelay |
|---|---:|---:|---:|
| semver | 53.88 s / 339,689 | 65.18 s / 380,489 | 56.76 s / 306,228 |
| ini | 54.81 s / 416,061 | 58.07 s / 322,344 | 52.56 s / 287,886 |
| just-diff | 49.12 s / 227,634 | 62.99 s / 288,255 | 54.52 s / 224,195 |

## Experiment design

[Registration before execution](https://github.com/ohamin26/workrelay/issues/75#issuecomment-7939741546) · [Frozen protocol](https://github.com/ohamin26/workrelay/tree/ed7784eb332682b27faaa8f99a2b357005ffa865/tests/benchmark/projects) · [18 observations](projects.jsonl) · [Per-defect results](mutations.jsonl)

The targets were real package sources bundled with npm 10.9.8. We designed the feature requests for this experiment. Each trial started with a fresh local Git repository, a fingerprinted package tree and the same request for that task. No changes were submitted upstream or released.

| Package and checks | Feature request |
|---|---|
| [semver 7.7.4](../../tests/benchmark/projects/semver.cjs) | Add a highest-matching-version-per-major API and CLI flag. Handle ties, build metadata, prereleases, intersecting ranges and existing options. |
| [ini 5.0.0](../../tests/benchmark/projects/ini.cjs) | Add first, last and error policies for duplicate keys. Track original and duplicate lines across repeated sections, arrays and mixed line endings. |
| [just-diff 6.0.2](../../tests/benchmark/projects/just-diff.cjs) | Generate reversible JSON Patch operations in CommonJS and ESM. Handle nested array ordering, pointer escaping, independent values and tests of previous values. |

### Conditions

- **A** asked Codex to implement and check the common request.
- **B** added a project `AGENTS.md` and structured prompt. Automatic instruction discovery was disabled for everyone. Only B received the file and its exact contents in the prompt. It asked for boundary and compatibility checks, a failing test first and a final scope review.
- **C** ran the intake, plan, route, verification record and status helpers from the [WorkRelay 1.2.0 release source](https://github.com/ohamin26/workrelay/tree/926556a89a9ddd454fe87464a2359ab9b3921b4f/skills/workrelay). The driver froze the four shared requirements and file scope verbatim, then recorded the agent’s observations and the artifact digest. The independent grader judged the submitted code separately from the local `verified` state.

[Requests, prompts and schedule](../../tests/benchmark/projects/protocol.cjs) · [Driver](../../tests/benchmark/projects/run.cjs) · [Grader](../../tests/benchmark/projects/grade.cjs) · [Reporter](../../tests/benchmark/projects/report.cjs)

### Measurement and limits

- 2026-12-22, macOS arm64, Node 22.23.1, Ruby 4.0.5, Codex CLI 0.179.0, `gpt-6.2-sol` at low reasoning effort. Ephemeral sessions disabled user configuration, hooks, apps, plugins and subagents. A connectivity probe that only checked the Node version was excluded.
- Each wave started three concurrent trials and waited for all three to finish. In package order the assignments were ABC → BCA → CAB → CBA → ACB → BAC. Each trial had 300 seconds and one Codex invocation, including any self-corrections. There were no extra attempts, human interventions, hidden check feedback or sample replacements.
- **Artifact pass** required eight feature checks, two compatibility checks, permitted file scope and a submitted `node test.cjs` that failed on the original package and passed on the solution. A check may contain multiple assertions. Each original package failed all eight feature checks and passed both compatibility checks. Scope compares final file names and text. It does not cover transient edits, modes, empty directories or Git metadata.
- **Time** includes the local workflow and Codex. It excludes setup, independent grading and writing instructions or criteria. Sums add trial durations across concurrent runs. **Tokens** are CLI input plus output, with cached input already included. Billing was not measured.
- Three tasks with two repetitions per condition cannot establish a general ranking. Concurrent load, caching, service variability and model changes under the same name can affect results. The experiment did not measure full upstream test suites, service integration, human review, session recovery, additional WorkRelay repair calls, PR handoff or merge.

## Reproduction

Aggregate the published observations and test the protocol from the repository root without model access. The public files contain digests and scores. Regrading the original submissions requires their retained workspaces.

Before running tests from the current checkout, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`.

```sh
PROJ=tests/benchmark/projects
node "$PROJ/report.cjs" docs/benchmark/projects.jsonl
npm run test:benchmark
```

For a new sample, use a separate full clone in an isolated environment without sensitive files, with the tool versions above and the exact npm 10.9.8 bundled package files in the official Node installation tree. The baseline control is offline. Only the final `--live` command uses an authenticated account for 18 metered calls. Preserve interrupted runs separately and never fill missing rows from another run.

Run the commands below from a separate [pinned checkout](https://github.com/ohamin26/workrelay/tree/ed7784eb332682b27faaa8f99a2b357005ffa865).

```sh
PROJ=tests/benchmark/projects
OUT=$(mktemp -d)
node "$PROJ/run.cjs" --check "$OUT/control"
node "$PROJ/grade.cjs" --check "$OUT/control"
node "$PROJ/run.cjs" --live "$OUT/live"
```

Use the same variables and workspaces in a separate offline sandbox without credentials for grading, which executes generated code. Node permission flags alone do not block networking. Keep the entire run directory private as it also contains model replies and local records.

```sh
node "$PROJ/grade.cjs" --grade "$OUT/live" > "$OUT/results.jsonl"
node "$PROJ/report.cjs" "$OUT/results.jsonl"
node "$PROJ/mutations.cjs" "$OUT/live" "$OUT/results.jsonl" > "$OUT/mutations.jsonl"
```
