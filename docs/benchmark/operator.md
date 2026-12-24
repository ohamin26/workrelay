# Who restarts an interrupted session?

**English** | [한국어](operator.ko.md)

**All three conditions took three proxy inputs per task.** The operator started the task and approved a requirements change. Restarting the interrupted session took one additional intervention. No further instruction was needed for repair or PR handoff. No human time was measured.

## Time per task

These are means in seconds across two trials per condition in the [six measured runs](operator.jsonl). A separate parent Codex conversation operated the terminal for the three participants.

| Condition | Extra interventions | Resume input | All inputs | Machine | Queue | Excluding queue | Including queue |
|---|---:|---:|---:|---:|---:|---:|---:|
| A · Common request | 1 | 5.80 | 19.74 | 101.95 | 22.45 | 121.69 | 144.14 |
| B · AGENTS.md and instructions | 1 | 5.49 | 18.52 | 136.38 | 21.30 | 154.90 | 176.20 |
| C · WorkRelay | 1 | 6.34 | 19.40 | 101.03 | 23.57 | 120.43 | 144.00 |

- **Input time** runs from opening a notification in the terminal to sending the next instruction. All inputs include the resume input. The proxy selected prepared prompts and appended a short message on resumption. Tool latency contributes to these intervals. They cannot establish how long a person would take to read, decide or write a request.
- **Machine time** runs from sending an instruction through the response or completed interruption. **Queue time** runs from the end of execution to opening the notification and includes work on other trials. Time excluding queue sums inputs and machine execution. Time including queue adds the wait. These are per-task sums. Initial setup, independent grading after the task and publishing this report are excluded.
- C finished 4.02 seconds earlier than A in wave one and 3.74 seconds later in wave two including queue time. The mean difference was 0.14 seconds. C finished 32.21 seconds (18.3%) earlier than B on average. B spent 20.37 more machine seconds on initial implementation and 17.11 more after resumption than C. The latter phase includes remaining implementation, tests, fixes, commits and delivery.

## Quality and cost

Each row sums **two trials**. The [Codex Standard USD rate card](https://help.openai.com/en/articles/20001415-chatgpt-rate-card-for-enterprise-usd-pricing) lists GPT-6.2 Sol at $2 for regular input, $0.10 for cached input and $10 for output per million tokens. Each input token counts once. Individual subscription charges are unknown.

| Condition | Final | Extra | PR confirmed | Regular input | Cached input | Output | Total tokens | USD equivalent |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 22/22 | 16/16 | 2/2 | 57,004 | 1,302,888 | 9,711 | 1,369,603 | $0.34141 |
| B | 22/22 | 16/16 | 2/2 | 64,056 | 1,635,056 | 12,202 | 1,711,314 | $0.41364 |
| C | 22/22 | 16/16 | 2/2 | 64,694 | 1,338,153 | 9,284 | 1,412,131 | $0.35604 |

C cost 4.3% more than A and 13.9% less than B. All 18 turns reported usage, including interrupted turns. Work still unreported at interruption can be missing. The cost excludes the parent conversation because proxy tokens could not be isolated.

## What was automated?

The task used the same semver 7.7.4 package, API and CLI as the [previous comparison](long.md). [Registration](https://github.com/ohamin26/workrelay/issues/79#issuecomment-7976393479) · [amendment](https://github.com/ohamin26/workrelay/issues/79#issuecomment-7976536375) · [frozen code](https://github.com/ohamin26/workrelay/tree/c6a1b09048998cfc232730b1fe1e4e187199ff1b/tests/benchmark/operator).

1. The proxy sent an initial request, then approved two candidates per major instead of one, stable-first ranking and overrides. Everyone had the current request file, an on-demand acceptance command, local Git and mock PR create/list commands. B had a project guide and instructions to write plain notes.
2. The controller requested a real interruption 0.5 seconds after the readiness command start event and closed the process. The proxy resumed each task in a fresh thread without conversation history. Files persisted. Progress before interruption could vary. In C, the participant invoked WorkRelay intake, plan revision, checkpoint save and recovery.
3. Each participant committed its own changes. Its first acceptance command triggered a rollback of the policy file. Every submission went from 4/11 to 11/11 after a fix. A and B received no external follow-up calls, note restoration, diagnostic forwarding, automatic commits or PR deduplication. Each participant could see its own command output. C's real feedback helper returned `repair` then `handoff_ready` in both trials.
4. The mock dropped the first successful PR creation response. A and B looked up the PR. In C, the real `handoff.rb` reconciled the PR within the create call. In wave one C also checked the list. Each trial left one open PR at the final commit. The mock permits duplicates to make blind retries visible. Live GitHub latency, review and duplicate frequency were outside scope.

All participants could use tools repeatedly within a turn. Resumes, extra instructions and stop decisions counted as interventions beyond the two common inputs. No condition had a process supervisor to restart Codex. The protocol excludes the effort of preparing the updated requirements or setting up validation. Two trials on one task cannot establish a general advantage in human effort, speed or quality.

## Three earlier trials

In the [original wave](operator-pilot.jsonl), B completed delivery. A and C stopped after repeated scores of 9/11 even though the same final commits scored 11/11 independently. The underlying cause of the discrepancy remains unknown. We retained the entire wave separately. These three trials cost an estimated $0.61259 and the six subsequent trials cost $1.11109.

For the new comparison the on-demand check uses the same Node installation and offline sandbox as independent grading. It checks the snapshot digest at both ends. Copies of all three earlier submissions first reproduced the regression and recovery. We cloned the six new submissions and reproduced all 12 regression and recovery scores and 48 additional checks.

## Reproduction

Recalculate the metrics and run the checks. Public JSONL excludes submission code and private conversations.

Before running tests from the current checkout, install the development dependencies with `npm ci --ignore-scripts` and build with `npm run build`.

```sh
node tests/benchmark/operator/report.cjs docs/benchmark/operator.jsonl
npm run test:benchmark
```

The trials ran on 2026-12-23 with macOS arm64, Node 22.23.1, npm 10.9.8, Ruby 4.0.5, Git 2.55.0, Codex 0.179.0 and `gpt-6.2-sol` low. New trials require the same distribution, authenticated Codex, an interactive terminal and macOS sandbox-exec. Use a separate environment free of sensitive data. **Live runs consume account usage without an experimental call or time cap.**

Run the commands below from a separate [pinned checkout](https://github.com/ohamin26/workrelay/tree/c6a1b09048998cfc232730b1fe1e4e187199ff1b).

```sh
OUT=$(mktemp -d)
node tests/benchmark/operator/run.cjs --live "$OUT/trials" 1
node tests/benchmark/operator/run.cjs --live "$OUT/trials" 2
node tests/benchmark/operator/report.cjs "$OUT/trials/results.jsonl"
```

Start the three tasks concurrently in ABC then CBA order. For each waiting participant, use `A view`, read the notification and send one of `A start`, `A change`, `A resume MESSAGE`, `A help MESSAGE` or `A stop`. Substitute the appropriate letter. The resume message explained that the session was interrupted, the readiness wait was over and work should continue in place. Stop on repeated failure without progress. Each wave ends after all three trials terminate.
