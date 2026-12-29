# Record Verification Criteria and Evidence

[English](usage.md) | [한국어](usage.ko.md)

<a id="완료-조건과-검증-근거-기록"></a>

For direct checks, **save the criteria with `verify plan`, run the checks, and save the observations with `verify record`**. For `supervise run`, see [independent verification](../../skills/workrelay/references/supervision.md) and [`supervise status`](../task-resume/usage.md#status). An intermediate pass still requires the full independent check after the model exits.

<a id="준비"></a>

## Prepare

[Record the request](../portable-intake/usage.md) first. Use the [example criteria](../../skills/workrelay/assets/verification-criteria.example.json) to describe both expected behavior and allowed changes in a separate JSON file. Set `RECORDS_DIR` to the request records directory and `PRIVATE_DIR` to a private directory for criteria and results.

```sh
TASK='document-review'
SKILL_DIR='/path/to/skills/workrelay'
node "$SKILL_DIR/runtime/workrelay.cjs" verify plan --intake "$RECORDS_DIR/$TASK.intake.json" --criteria "$PRIVATE_DIR/criteria.json" > "$PRIVATE_DIR/plan.json"
```

Use the printed `planSha256` in your results file. Profile criteria are included as required checks starting at `profile-1`.

<a id="관찰-결과-기록"></a>

## Record observations

Run the checks and include each criterion exactly once in `results.json`. Use `git rev-parse HEAD` to identify the commit. Without Git, use the content SHA-256, or hash a fixed manifest that represents the full result if it spans several files.

- For `pass`, record the method and observed outcome. For `fail`, record the observed problem and its evidence.
- For a check you have not completed, use `unverified` and give the reason. A run cannot be `completed` with any required check failed or unverified. Set `nextAction` when blocked.

<details>
<summary>Example results file</summary>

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

</details>

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" verify record --intake "$RECORDS_DIR/$TASK.intake.json" --run 'review-1' --results "$PRIVATE_DIR/results.json"
```

`verify record` saves the results you provide. A successful save does not mean the checks passed. Use a new run ID for another attempt instead of overwriting old results.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" status --intake "$INTAKE" --run "$RUN"
```

`state.run=verified` means that run passed. `actions.handoff.status` can be `blocked` by a newer or tied record. WorkRelay checks the latest run and the submission commit again [before handing off the PR](../pr-handoff/usage.md).

## Return a failure to its owner

Check that the validation actually ran. Set `REVISION` to the commit or artifact digest and `ACCESS` to `allowed`, `denied`, or `needs_input` according to repair authority.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" feedback --intake "$RECORDS_DIR/$TASK.intake.json" \
  --run review-1 --revision "$REVISION" --access "$ACCESS"
```

On `repair`, have the original implementer read the repair record and fix the issue. **Recheck every criterion** after each fix and record a new run. A repeated failure or two automatic repairs stops the work. [Repair and recheck rules](../../skills/workrelay/references/verification.md#bounded-feedback)

## Revise a requirement without rewriting history

If a check fails, fix the work under the current plan. If the user changes the expected result, compare the plans with `propose` and get explicit approval of that proposal and a decision reference before calling `revise`. Preserve the original and amended records. After approval, run every check again under the current **plan** digest even if the commit is the same. [Plan changes and approval](../../skills/workrelay/references/verification.md)

<details>
<summary>Example change file</summary>

Run `node "$SKILL_DIR/runtime/workrelay.cjs" verify current --intake "$INTAKE"` to read the plan. Provide the full task-specific list, including the items you changed.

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

</details>

<a id="근거-보호와-한계"></a>

## Protect evidence and understand limits

Keep detailed evidence private and share only a reviewed summary in the PR. Omit request text, file paths, raw logs, personal information, tokens, and secrets from evidence fields. A changed plan or commit requires a new run. [Verification states and records](../../skills/workrelay/references/verification.md)

<a id="optional-proof-from-the-existing-validation-runner"></a>

<details>
<summary>Evidence from the archived orchestrator</summary>

Set `runnerCommand` before freezing the first plan. It must match a configured validation command. Archived runner evidence applies to the original plan only and cannot be required in an amendment. Keep the original execution receipt and output private. [Commands and evidence checks](../../skills/workrelay/references/verification.md#evidence-source-and-optional-runner-proof) · [Previous versions and separate tools](../README.md#previous-versions)

</details>
