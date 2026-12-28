# WorkRelay refactoring roadmap

**English** | [한국어](roadmap.ko.md) · [Independent review and execution engine decision](review.md) · [Issue #139](https://github.com/ohamin26/workrelay/issues/139)

**The goal** is to make the next action explainable and testable without calling a worker or an external service. This roadmap records the dispatch rules adopted in the product alongside the staged proposals. Submit behavior-preserving changes and changes to externally observable behavior in separate PRs. Review [#56](https://github.com/ohamin26/workrelay/issues/56) for work on separating records and adapters that remains after the TypeScript migration.

## Target architecture

| Boundary | Responsibility | Constraint |
|---|---|---|
| CLI and installer | Request formats, host selection, output and exit codes, and package consistency checks | Require explicit authority and verification evidence. |
| Supervisor | Read current facts, choose the next action, then reserve, execute, and confirm it | Use the existing task record as the authority on progress. |
| Decision rules | Determine approval validity, waits, restart and repair budgets, verification eligibility, and reasons to stop | Accept facts as input so the rules can run independently of files, clocks, networks, and models. |
| Storage and external execution | Handle the journal, locks, observations, provider sessions, validator processes, and GitHub commands | Treat call success, verification success, PR creation, and merge approval as distinct facts. |

For example, if the supervisor exits just after saving a verification result, the read step checks the current plan, workspace path, revision, and independent observation. Recover the summary from the saved result when the observation is complete. Otherwise stop before writing. The executor rechecks the assumptions under lock and discards the decision if HEAD has moved. Preserve the safety conditions in the [current inspection](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L88-L169) and [journal update](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/storage/journal.ts#L386-L512).

## Check for completed work before dispatch

As of [#154](https://github.com/ohamin26/workrelay/issues/154), WorkRelay checks the existing attempt before preparing a new request for Codex or Claude Code. First runs and resumes use the [same decision rules](../../packages/workrelay/src/supervisor/decision.ts). The [supervisor](../../packages/workrelay/src/supervisor/run.ts) reads the records under lock. The decision function works from those facts without opening files or calling a model.

| Current state | Supervisor action |
|---|---|
| No attempt yet | Check authority and the target, record the attempt, and send the request once. |
| A result file exists for this attempt | Read it without dispatching. Check file ownership, format, attempt ID and current workspace revision. If the result was already confirmed, enforce the recorded digest too. |
| An ordinary attempt has no result file or confirmation | Consult the existing worker's delivery records. Stop with `unknown_delivery` if delivery cannot be established. |
| A confirmed or live attempt has no result file | Stop with `unknown_delivery` and leave the original request untouched. |

A damaged record or changed target never authorizes another dispatch. A completed turn still requires independent verification. After a repair the verifier checks every criterion again.

Apply the same rule to future parallel tasks. Exclude completed branches before dispatch and recheck every result when combining them. The current product keeps one source of progress and does not ship the experimental parallel scheduler. [Product comparison and recovery tests (Korean)](../../tests/dispatch-recovery/README.ko.md)

## Sequence and shared acceptance criteria

Stages 2 and 3 can proceed independently after stage 1. Stage 4 requires both results, and stage 5 follows stage 4. Stage 6 opens only when its experiment prerequisites are met. The numbering applies to this roadmap. The earlier migration stages are in [#116](https://github.com/ohamin26/workrelay/issues/116).

- At each stage, run the affected existing tests first and add the new failure cases. Reproduce high-risk counterexamples in temporary repositories with provider and GitHub doubles. Keep real requests and credentials out of test data.
- For each candidate, run `npm ci --ignore-scripts` followed by `npm test` on Node 22. Merge requires passing the [default runtime and archived compatibility checks on both operating systems, plus the aggregate check](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/.github/workflows/verify-pr.yml#L9-L100). Require actual isolation on macOS. On Linux, verify separately that forcing unavailable isolation fails and that the existing post-exit check works.
- Keep running the [legacy compatibility checks](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/compat/legacy.cjs), [verification ordering tests](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/verification/order.test.cjs#L139-L206), [supervisor recovery tests](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/recovery.test.cjs#L260-L371), and [handoff and merge rejection tests](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/finish.test.cjs#L231-L386). Count success, rejection, interruption, resumption, and unconfirmed delivery separately for Codex and Claude Code. Report results from account-free doubles separately from authenticated measurements.
- Compare existing and new tasks using the same cases. Require zero unexpected executions, repeated approvals, missed verifications, duplicate POST or PUT requests, and unauthorized handoffs. Count safe stops separately from successful completions. Test the limits of two restarts and two automatic repairs independently.
- Roll back only to an implementation with proven compatibility. Preserve records, approvals, and recorded transmission attempts. If the records cannot be interpreted with confidence, preserve the originals and stop. Allow only one implementation to write to a given task at a time.

## 1. Capture behavior and failure points

**Scope** — [CLI](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/cli/workrelay.ts#L13-L59), [worker confirmation](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/witness.ts#L295-L321), [observation recording](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/verification.ts#L136-L181), [completion checks](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L29-L78), and [remote handoff](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/handoff.ts#L74-L208).

At the [baseline commit](https://github.com/ohamin26/workrelay/tree/5468ccbf0b03df8e35bbff535e744a9a9c7c326e), capture inputs, stdout and stderr, exit codes, record changes, and external call counts for direct execution, supervised execution, and registered sessions. Check the relationships among temporary paths, timestamps, and generated IDs before normalizing them. Add the mixed-build case to the [installation tests](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/install.test.cjs#L245-L326) and the incorrect workspace case to the [protocol tests](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/agent.test.cjs#L150-L275). Add status queries after supervisor exit to the [recovery tests](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/recovery.test.cjs#L273-L295).

For both providers, `--verify-first` with an [initial pass](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/consent.test.cjs#L30-L40) must run one full check and dispatch zero workers. The [repair fixture](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/integration.test.cjs#L75-L83) must run a full check, one authorized repair, and a full recheck after worker exit, in that order. Resuming the same decision must preserve completed calls without repeating them.

| Injected failure | Expected result |
|---|---|
| Supervisor exits after worker start, followed by two concurrent resumes | Read the last recorded status without resending. When the worker's outcome can be confirmed, complete with one worker start and one full check. |
| Supervisor exits immediately after recording approval, saving the verification body, or reserving repair | Reuse the same approval, execution, and repair IDs. Use the saved verification result without rerunning it. |
| Supervisor exits after saving the independent observation and before saving the verification body | A missing verification body blocks completion, repair, and external writes. Stop before any automatic validator rerun. |
| Supervisor exits after reserving a send and before submission, or the remote operation succeeds and its response is lost | Look up the outcome when the existing attempt is uncertain. Allow at most one POST or PUT per operation. Require proof that the request was never sent before retrying. |

**Completion and rollback** — Keep a table that distinguishes current behavior from proposed expectations. Identify known defects as defects. For an improvement that the current code fails, show the failing and passing results in the fix PR. Only tests need to be reverted at this stage.

## 2. Separate journal interpretation from next-action decisions

**Scope** — [Supervisor loop](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L121-L196), [worker delivery](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/run.ts#L71-L119), [journal](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/storage/journal.ts#L386-L512), and [status query](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/cli.ts#L158-L170).

1. Interpret action types, order, attempts, approvals, and slots from the existing journal in one place and convert them to typed facts. Reject unknown combinations. Preserve the file format and lock order.
2. Have the decision function return the next action and its reason. The actions are wait, dispatch, verify, repair, recover, and stop. The executor rechecks current authority and the target. During comparison, the existing path remains the sole writer, and the new function reads the same input for decision comparison only.
3. Document the distinction between the last recorded `supervise status` and whether the supervisor is still running. If callers need more information, design an opt-in query compatible with existing callers. Require evidence beyond a PID or stale status before restarting a worker.

4. Once the decisions agree, switch the standard CLI to use the new function exclusively. Rerun every case with a single execution path. Confirm the previous version can resume safely from copies of journals written after the switch. Once these tests pass, remove the duplicate decision logic and rerun the regression suite.

**Completion and rollback** — Require zero differences in decisions, reasons, budgets, and target IDs across the stage 1 cases. Queries must change zero files and start zero processes. If the paths disagree, halt the switch or revert to a previous version that can read the saved journals. Use the existing state files.

## 3. Map provider delivery to common observations

**Scope** — [Noninteractive calls](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/agent.ts#L33-L118), [delivery observations](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/witness.ts#L175-L216), [Codex](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/live-codex.ts#L145-L170), [Claude Code](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/live-claude.ts#L47-L97), and [in-turn verification](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/supervision/live-integration.test.cjs#L154-L208).

Record task text submission, session confirmation, delivery acknowledgement, process exit, and unknown outcome as distinct facts. Each adapter owns its provider's message order and permitted tools. Allow each CLI to use its supported initialization sequence. Use the installed runtime and test doubles to exercise incorrect workspace paths, policies, and tool lists, duplicate and late replies, and process exits immediately after submission. Use a synthetic marker to detect whether task text was sent.

Extract only observable facts from existing records and leave gaps as unknown. Exclude task text and credentials from observation logs. If a persistent field becomes necessary, handle format versioning, migration, and rollback tests in a separate change. A missing field in a historical record leaves the send status unknown.

**Completion and rollback** — For both providers, require zero cases where an invalid session counts as success or requests verification. A send with unknown outcome remains ineligible for retry. Confirm any proposed wire protocol change against the relevant CLI version using an approved test account. Until then, keep the existing connection sequence and state what the doubles can establish. If problems arise, revert only the affected adapter change and retain the provider for tasks already in progress.

## 4. Make the evidence for verification and remote handoff decisions explicit

**Scope** — [Observations and summaries](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/supervisor/inspection.ts#L88-L169), [repair limits](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/feedback.ts#L141-L192), [validator](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/providers/validator.ts#L191-L228), [direct handoff](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/core/eligibility.ts#L13-L30), [PR creation](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/handoff.ts#L74-L208), and [merge](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/src/github/merge.ts#L97-L157).

Separate the code that reads and cross-checks verification evidence from the code that decides the next action using those facts. Apply the respective evidence requirements to direct records and supervised tasks. When reusing a decision, recheck the current execution, plan, workspace path, and HEAD under lock. The validator executable's fingerprint identifies the entry point. External tools, environment variables, and generated artifacts have their own provenance. Keep the full post-exit check in its current location under its current isolation conditions.

**Completion and rollback** — Require zero publications or merges when the only pass is provisional, only some criteria were checked after repair, evidence was tampered with, verification runs tie, a newer failure exists, HEAD moved, or approval was withdrawn. Eligible cases still require separate publication authority and merge approval for the exact PR and HEAD. Match the [existing rejection tests](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/finish.test.cjs#L231-L386) and successful handoff records. If the results differ, restore the existing decision path and preserve unconfirmed send markers.

## 5. Check build and installation consistency

**Scope** — [Bundle build](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/scripts/build-candidates.cjs#L13-L57), [packaging](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/scripts/pack-workrelay.cjs#L125-L160), [installer](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/packages/workrelay/bin/workrelay.cjs#L49-L170), and [installation tests](https://github.com/ohamin26/workrelay/blob/5468ccbf0b03df8e35bbff535e744a9a9c7c326e/tests/qualification/install.test.cjs#L245-L326).

Either build and package the CLI and native lock module together from the same staged inputs or check consistency using a manifest and digests of inputs and artifacts. Choose the simpler approach that gives reproducible results. Track the platform, CPU architecture, skill version, and npm version separately.

**Completion and rollback** — Reject stale packaging after a version-only change, a mix of JavaScript and native modules from different builds, or a missing artifact. Two runs with the same inputs in the same environment must produce identical results. On macOS and Linux, retest installing Codex and Claude Code support separately and together, resuming without the source tree or cache, preserving user edits, and rolling back to a compatible installation. If a mixed build is detected, block distribution and retain the previously verified build.

<a id="engine"></a>
## 6. Compare execution engines again when parallel recovery becomes a requirement

**Entry criteria** — Start only when an approved feature needs to divide work dynamically into independent tasks and reuse successful results at the join after some tasks fail or wait for approval. Otherwise end at stage 5.

1. In a separate experiment, compare the existing approach with a read-only LangGraph.js subflow. Use the same production decision function and record boundaries. Collect several pieces of evidence at one HEAD, inject a failure into one branch, and then join the results. The collected results cannot substitute for final independent verification. Keep the original request, authority, and permission to send in the established records.
2. Pin versions, storage, inputs, failure points, and limits before running the experiment. Test storage latency and failure, process termination, two concurrent resumes, approval withdrawal or a HEAD change during resume, and recovery of a task waiting on a previous version. Also terminate the process after a simulated remote success and before saving the receipt. Discarding a checkpoint must cause zero duplicate external writes.
3. For the **maintenance exercises**, add one branch type to each implementation, then separately change the join criteria while preserving existing waiting tasks. Apply identical tests and independent review. Count manual transition and recovery rules in production code, changed modules, compatibility points, repeated calls during resume, and additional user interventions separately. Count only production modules when measuring changes.
4. For **performance and operational cost**, start from the [earlier baseline](../../tests/migration/README.ko.md). The proposed minimum is 12 paired runs per OS and scenario, six in each order. Report median and tail latency for startup and recovery, memory use, storage use, install size, and added dependencies. The default allows a median increase in non-model time of at most the greater of 10% of the existing approach's time or 100 ms, with zero additional user interventions. Set and justify any other limit before measuring.
5. **Decision** — Meet all shared safety requirements and preserve compatibility for existing tasks and rollback. In each maintenance exercise, require a reduction in at least one of changed modules, transition rules, or compatibility points without increasing the other counts. A reduction in repeated recovery calls also qualifies if it comes without increasing other costs. If the operational limits also pass, consider adopting only the tested component. If the evidence is mixed, keep the existing approach. Replacing the whole supervisor requires a separate decision and migration plan.

If the experiment fails, isolate the experimental repository and build paths. Preserve the existing journal and receipts. Keep the experiment off unapproved networks and out of production.
