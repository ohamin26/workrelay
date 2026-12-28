# Record Verification Criteria and Evidence

[English](usage.md) | [한국어](usage.ko.md)

<a id="완료-조건과-검증-근거-기록"></a>

Choose the status command for the way you started the task in the [Node build](../installation/quickstart.md).

| Workflow | Check results |
|---|---|
| Direct checks | Freeze criteria with `verify plan`, run your checks, then save observations with `verify record`. Use `status` below to inspect a specific run. Git is optional. |
| Started with `supervise run` | An [independent validator](../../skills/workrelay/references/supervision.md) checks the entire plan. Use [`supervise status`](../task-resume/usage.md#status) for progress and the run ID. |

**After a failure**, check whether the validator actually ran. Validator errors and unverified required criteria prevent a pass. At most two authorized automatic repairs are allowed, each followed by the full set of checks. A repeated failure can stop work sooner. An intermediate pass still requires independent validation after the provider exits.

The rest of this guide covers direct checks. `verify record` stores the observations you supply. You are responsible for running the checks and confirming their results. To inspect a specific local run, use the following command.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" status --intake "$INTAKE" --run "$RUN"
```

Status takes no lock, runs no commands, and does not check the submission checkout, GitHub, or publication authority. `state.run=verified` means that run passed; `actions.handoff.status` also checks whether it is still the latest. A later failed check can leave the former `verified` and the latter `blocked`. Handoff and merge repeat the check under the task lock. See [verification observations](../../skills/workrelay/references/verification.md) for timestamp ties and older records.

<a id="준비"></a>

## Prepare

- Node.js 22 or later and the installed Node edition of the WorkRelay skill are required.
- Start with an intake receipt created by `intake --record`. A verification plan is tied to that receipt.
- Prepare separate behavior and scope criteria using the [example criteria file](../../skills/workrelay/assets/verification-criteria.example.json). A saved plan cannot be edited.
- Choose the actual revision to verify. For Git work, use `git rev-parse HEAD`. For a non-Git artifact, use its content SHA-256; for multiple files, define a fixed manifest that represents the whole artifact. If the content changes, verify the new revision rather than reusing old evidence.

Set `RECORDS_DIR` to the intake records directory and `PRIVATE_DIR` to a private directory for criteria and results. Replace the sample task ID and skill path.

```sh
TASK='document-review'
SKILL_DIR='/path/to/skills/workrelay'
node "$SKILL_DIR/runtime/workrelay.cjs" verify plan --intake "$RECORDS_DIR/$TASK.intake.json" --criteria "$PRIVATE_DIR/criteria.json" > "$PRIVATE_DIR/plan.json"
```

`plan` creates `$TASK.verification-plan.json` next to the intake receipt in `recordsDir`. Its JSON output includes `planSha256`, the SHA-256 of the plan file bytes, and the plan criteria. Keep the plan private and do not leak stdout into a public log. Every profile verification item is also added as a required behavior criterion beginning with `profile-1`. The command refuses to overwrite a conflicting plan.

## Revise a requirement without rewriting history

Preserve the original records and use the same version of WorkRelay. A failed check by itself is not a requirement change: fix the work and record another run. When the user changes the outcome, use the [approval steps](../../skills/workrelay/references/verification.md) instead.

For example, the original request required preserving a document. The user now requires a paragraph citation for each finding too. Read the current plan with `node "$SKILL_DIR/runtime/workrelay.cjs" verify current --intake "$INTAKE"` and prepare a private change file like this:

```json
{
  "previousPlanSha256": "<current planSha256>",
  "summary": "Require a paragraph citation for every finding.",
  "reason": "Reviewers need to trace each finding back to the source.",
  "criteria": [
    { "id": "original-retained", "kind": "scope", "required": true, "method": "Compare bytes", "outcome": "Source is unchanged" },
    { "id": "citations", "kind": "behavior", "required": true, "method": "Check every reference", "outcome": "Each finding cites a source paragraph" }
  ]
}
```

This is the complete task-specific list, not a patch. Profile requirements stay fixed. Run `propose` to compare both versions; only `revise` with explicit approval of the matching proposal and a decision reference activates the change. The reference records an operator attestation, not an authenticated identity. An amended plan cannot require the archived runner's original-plan evidence. If this blocks a task, do not bypass the check.

Version 1 and its runs keep their original bytes. Each `$TASK.verification-plan@N.json` stores the previous digest, change, reason and approval. The private `$TASK.approved-plans.sha256` log pins each successor in order. Keep the whole record set together. A missing file, gap or inconsistent digest blocks use; restore a trusted backup rather than editing the log. This does not protect against replacing the entire local history.

After approval, even a previously passing commit needs a new run with the current **plan** digest, not the proposal digest. Recheck all criteria and hand off that run. This does not change the target, grant permission to publish, or approve a merge.

### Optional proof from the existing validation runner

The default Codex or Claude Code path does not require a separate runner. A person may record an actually observed manual criterion as manual evidence. Do not describe a written claim as a test run, and do not use a successful command exit alone to claim that an unobserved behavior passed.

For an existing configured worktree runner, add an optional `runnerCommand` to one criterion **before** freezing the plan. It must exactly match a validation command already configured for that repository. For example:

```json
{
  "id": "unit-tests",
  "kind": "behavior",
  "required": true,
  "method": "Run the repository's configured unit-test command.",
  "outcome": "The configured unit-test command exits successfully.",
  "runnerCommand": "pnpm test"
}
```

After `plan` freezes this criterion, run that configured command through the existing runner:

Only use this example if you have opted into the [external archived runner](../standalone-runner/archive.md); it is not bundled with the npm installer. Use the original session and its existing configuration.

```sh
RUNNER="/absolute/path/to/the/archived-checkout/bin/orchestrator"
export ORCHESTRATION_CONFIG="/absolute/path/to/your/existing/orchestration.config.yml"
"$RUNNER" validate-session \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criterion unit-tests --evidence-run "validation-1" \
  "$REPO_ID" "$TASK"
```

Use the task's bound worktree and its configured repository ID. This proof is opt-in; it adds neither an agent nor a runtime. A dry run, unconfigured command, or changed/dirty bound checkout cannot be accepted as proof. Save the runner-created private receipt and output alongside the intake; do not edit or reconstruct them. A matching result entry includes a brief evidence description and references the capture: `{"id":"unit-tests","status":"pass","evidence":"Configured unit-test command completed with exit code 0; see linked private capture.","source":"runner","evidenceRun":"validation-1"}`. Record `fail` for a captured failed execution, or `unverified` with a reason when no acceptable capture exists.

Verification and PR handoff re-read the private receipt and output and check the task, frozen plan, criterion, evidence-run ID, checkout revision, command, exit status, and output digest. The short `evidence` field summarizes the capture; it does not substitute for the linked private receipt. This binds the report to those local files; it is **not** cryptographic proof against the same local user or a hostile machine. Keep both files private; never publish raw output or local paths.

<a id="관찰-결과-기록"></a>

## Record observations

`results.json` must include every criterion in the frozen plan exactly once. For conditions you have not observed, use `unverified` with a reason—do not guess that they failed. Use `fail` only for an observed contrary result with evidence; use `pass` with a reproducible method and observed result.

```json
{
  "planSha256": "<planSha256 from plan.json>",
  "revision": "<actual 40- or 64-character lowercase hex revision>",
  "state": "blocked",
  "nextAction": "Review the out-of-scope change and decide how to address it.",
  "checks": [
    { "id": "profile-1", "status": "pass", "source": "human", "evidence": "Opened all three links with a keyboard at the target mobile viewport." },
    { "id": "original-retained", "status": "pass", "source": "git", "evidence": "Compared the original file bytes before and after review; they were identical." },
    { "id": "findings-grounded", "status": "unverified", "reason": "The final findings have not yet been checked against the source paragraphs." },
    { "id": "scope-no-extra-change", "status": "fail", "source": "git", "evidence": "The diff contains one temporary file that was not requested." }
  ]
}
```

A `fail` means an out-of-scope change was **actually found** in the diff. `unverified` means the outcome is **not yet known**, for example because a finding has not been compared with its source paragraph. They are different. If any required criterion is failed or unverified, the run cannot be `completed`. If review is unfinished, record `blocked` or `needs_input`, explain what remains unknown, and give a concrete `nextAction`. For a completed run, make every required criterion `pass` with actual evidence. `running`, `interrupted`, `needs_input`, and `blocked` are progress states—not verification completion.

Record the result using the plan hash in `results.json`:

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" verify record --intake "$RECORDS_DIR/$TASK.intake.json" --run 'review-1' --results "$PRIVATE_DIR/results.json"
```

The command creates `$TASK.review-1.verification.json`; it does not overwrite it. Stdout reports state and behavior/scope pass, fail, and unverified counts without the sensitive evidence. Keep detailed evidence in private local records. If that run ID already exists, choose a new run ID for the same task; do not overwrite the prior attempt.

## Return a failure to its owner

For the example above, check the submission checkout and the authority to fix the extra file. Set `REVISION` to the actual commit or artifact digest. Use `ACCESS=allowed` only if the fix is authorized; otherwise use `denied` or `needs_input`.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" feedback --intake "$RECORDS_DIR/$TASK.intake.json" \
  --run review-1 --revision "$REVISION" --access "$ACCESS"
```

On the first `repair`, the original implementer reads `$RECORDS_DIR/$TASK.repair@1.json` for the unexpected file. The unchecked finding is not a failure. After the fix, verify every criterion, including that finding, and record `review-2` at the new revision. Repeat the decision with that run. A changed plan or commit requires new evidence. The [feedback rules](../../skills/workrelay/references/verification.md#bounded-feedback) stop repeated failures or a third automatic repair. A passing run can reach `handoff_ready`; nothing here publishes a PR or merges it.

<a id="근거-보호와-한계"></a>

## Protect evidence and understand limits

- Do not put request text, file paths, raw logs, personal information, tokens, or secrets in evidence fields. Review and shorten any shareable evidence before copying a public summary into a PR. Do not attach raw records to a PR.
- Verification helper `0.2.0` can read an intake from skill `0.1.0` that predates the schema field. New receipts include `receiptSchemaVersion: 1`; unknown formats are rejected. The private record distinguishes the intake skill version from the verification-helper version. These version fields are not Git release tags.
- The plan is linked to the intake snapshot; results are linked to the plan hash and revision. Plan and result files are write-once. Runner evidence, when used, is additionally bound to private local receipt/output digests. A `source` label alone is not execution evidence.
- A successful exit code means the record was saved, not that checks passed. A blocked result can also be saved successfully. Before moving on, independently confirm the saved state is `completed` and its detailed record revision equals the version you intend to submit.
- Records preserve operator observations. The verification helper does not run tests, browse, build, or query GitHub; the separate optional validation runner executes only its configured commands. Do not infer `running` from a process still being alive or from a condition that might still hold.
- Before reporting completion, compare every required behavior and scope criterion with its evidence. A failed desired behavior and an out-of-scope change are separate criteria. Do not mark `completed` if any required criterion failed or remains unverified.

[Intake and profile setup](../portable-intake/usage.md) · [Portable PR workflow design](../pr-workflow/design.md)
