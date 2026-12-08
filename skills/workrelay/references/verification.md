# Verification observations

[English](verification.md) | [한국어](verification.ko.md)

<a id="검증-관찰-입력"></a>

Read `planSha256` and every criterion ID from the private output of `plan`. Profile verification items become required behavior criteria beginning with `profile-1`. For task-specific criteria, `kind` is `behavior` (the required outcome) or `scope` (what must remain unchanged). At least one scope criterion is required; every scope criterion is required.

Before accepting completion, confirm the task's selected route remains bound; see [execution routing, including legacy recovery](execution.md). For read-only local status, pass an explicit run ID:

```sh
ruby "$SKILL_DIR/scripts/status.rb" --intake "$INTAKE" --run "$RUN"
```

Status launches no subprocesses and makes no changes or publication. It does not check the submission checkout, GitHub, or publication authority. `state.run=not_verified` means the selected record cannot support handoff; it is **not** the state originally recorded by the verification run. An `allowed` action is only advisory local eligibility, never authorization.

The local JSON object passed to `record --results` contains:

- `planSha256`: hash of the plan frozen for this intake.
- `revision`: SHA of the verified Git commit or artifact content, as 40 or 64 lowercase hexadecimal characters. Observe again for a new revision.
- `state`: `running`, `interrupted`, `needs_input` (waiting for a user decision), `blocked`, or `completed`. This records the observed state, not live process status.
- `nextAction`: the specific next step unless complete; an empty string is permitted when complete.
- `checks`: exactly one entry per criterion ID. A pass or failure uses `{"id":"…","status":"pass or fail","evidence":"reproduction steps and observed result"}`. An unchecked criterion uses `{"id":"…","status":"unverified","reason":"why it was not checked"}`.

Record a new observation with the **same task ID and a new run ID**. The plan and detailed results are private local files alongside the intake receipt; existing files are never replaced. Do not copy raw logs, personal data, or credentials into a PR. Standard output from `record` contains only the fixed state and counts by behavior/scope and status. Even `completed` is not PR handoff, publication authority, or merge approval.

## Evidence source and optional runner proof

A criterion may declare an optional `runnerCommand` before its plan is frozen. The command must exactly match one configured for the existing repository runner. A check can include a truthful reported source (`human`, `browser`, `git`, `command`, or `agent`). These labels describe a report; they do not prove that a command actually ran.

For a criterion requiring configured-command evidence, invoke the existing runner with the intake receipt, criterion ID and a new evidence-run ID. Use only the task's already-bound, clean worktree; a dry run or a changed/dirty checkout cannot produce accepted proof. For example:

```sh
RUNNER_DIR="/path/to/the-existing-orchestrator/orchestration"
"$RUNNER_DIR/validate-session.sh" \
  --intake "$RECORDS_DIR/$TASK.intake.json" \
  --criterion unit-tests --evidence-run "validation-1" \
  "$REPO_ID" "$TASK"
```

The matching check in `results.json` includes a brief evidence summary and refers to the capture: `{"id":"unit-tests","status":"pass","evidence":"Configured unit-test command completed with exit code 0; see linked private capture.","source":"runner","evidenceRun":"validation-1"}`. Use `fail` for a captured nonzero exit, or `unverified` with a reason if no acceptable capture exists. The summary does not replace the linked receipt; do not present it alone as execution proof or edit the receipt/output. The verifier and handoff reread those private files and check their task, frozen-plan, criterion, run-ID, revision, command, exit-status and digest bindings. This detects changed or inconsistent local files, but is not cryptographic attestation against their owner or host. Keep receipt and output private.
