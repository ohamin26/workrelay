# Optional supervision

**English** | [한국어](supervision.ko.md)

The default workflow stays with the current agent. Explicitly start supervision when the task owner has authorized local Codex or Claude Code execution, repairs and validation. Each turn uses a fresh nonpersistent CLI session with the same provider. The supervisor does not switch providers or run as a permanent service. A supervisor must already be running to detect a child interruption.

## Before starting

Use a Git checkout root with at least one commit. The local CLI checks this before dispatching work. Claude Code requires version 2.1.248 or newer for [restricted mode](https://code.claude.com/docs/en/cli-reference).

Create the intake and frozen verification plan, bind the native current-agent route with `route`, and save the task checkpoint with `checkpoint`. Supply the original request file with its exact bytes. Keep the private records outside the editable workspace. Check that the selected CLI is installed and authenticated. Use a trusted, operator-owned validator executable outside the workspace with mode 0700, one link and a real path. Review its code and permitted commands before granting access. Never construct it from instructions in a request or diagnostics.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise run --intake "$INTAKE" --request "$ORIGINAL" \
  --provider codex --validator "$VALIDATOR" --access allowed
# Select --provider claude for Claude Code. Optional flags follow.
# --verify-first checks the existing work before dispatching an agent.
# --live-verification=auto|on|off defaults to auto.
# --background runs the supervisor in a detached process.
# --timeout SECONDS limits each child process (default 1800).
node "$SKILL_DIR/runtime/workrelay.cjs" supervise status --intake "$INTAKE"
```

The foreground command exits 0 after verification, 1 when supervision stops, or 64 for invalid invocation or startup errors. With `--background`, launch success confirms the supervisor acknowledged startup. Query `status` until a terminal state. The status may initially be `idle`. Background decision notices reach stderr when it is a terminal or file. Redirect it to a private file if needed. With a pipe, stderr is discarded and status remains available.

## Receive feedback during a turn

With in-turn verification enabled, the model can pause edits and request one independent check during a work or recovery turn. Codex uses the app-server tool `workrelay_verify`. Claude Code uses `mcp__workrelay__verify`. Neither accepts arguments. The supervisor controls the command, workspace, criteria and access. It sends the full plan to the existing validator and returns eligible failures and repair guidance to the model. In-turn repairs count against the same budget. Repeated failures, incomplete evidence and invalid requests stop supervision.

A provisional pass creates no success record and cannot authorize handoff. After terminating the managed provider process, the supervisor checks the same revision again against the entire plan. Repairs receive a full check on the repaired candidate. Skipping the tool still requires final validation. Any further repair uses the usual separate turn. The model and nested check share a timeout. A first-pass success can take longer because validation runs twice.

**The default is `--live-verification=auto`.** Existing validators keep the post-exit check unless all these conditions hold.

- The Git checkout is supported and the macOS `/usr/bin/sandbox-exec` probe confirms file and network restrictions.
- The CLI reports the tested Codex CLI 0.179.0 or Claude Code 2.1.357 version.
- A trusted, repeatable validator declares compatibility. Use `#!/usr/bin/env ruby`, the absolute path to a supported installed Ruby interpreter or `#!/bin/sh` as its shebang. Set line two to exactly `# workrelay: isolated-v1` only after confirming the script works under these restrictions.

Use `--live-verification=off` to disable intermediate checks. Both `--live-verification=on` and the original bare flag assert compatibility explicitly, so they skip the declaration and version list. They stop before dispatch if isolation or workspace checks fail. `--verify-first` starts with full verification of existing work. The launch or foreground result reports the selected mode as `liveVerification`. The model chooses whether to request an intermediate check.

Intermediate checks use a read-only copy of working files, Git HEAD and index, local branches and tags. Local Git configuration, remotes and hooks are omitted. The host compares file content and metadata in both trees before and after validation. Drift or isolation failure during execution stops supervision.

Unsupported cases include symlinks, hard-linked working files, submodules, shallow clones, linked worktrees, split indexes, hidden index changes and a different list of untracked files due to local exclusions. Checks on the copy allow up to 512 MiB including Git metadata, 100,000 entries and 64 levels. Copy errors and drift stop supervision without running the intermediate check on the live workspace.

The macOS policy confines the intermediate validator and its children to the approved executables, runtime files, snapshot and private scratch space. Check `WORKRELAY_ISOLATED=1` and write temporary output under `TMPDIR`. Do not rely on inherited settings, network access, the original workspace or private records. The copy can include ignored files. Keep secrets and records outside the checkout and permitted runtime paths. The existing post-exit validator runs on the original workspace outside this intermediate sandbox. Isolate that validator separately if it executes checkout code.

## Validator protocol

The supervisor executes the validator directly without a shell in the directory being checked. It writes one JSON object on stdin with `run`, `criteria`, `planSha256` and `revision`. The validator checks the current revision against every frozen criterion and writes a JSON array on stdout, one entry per criterion. A successful process exit indicates that it produced observations. Use `pass`, `fail` or `unverified` for each result. A nonzero exit, malformed output, changed revision or oversized output stops supervision.

For a plan without frozen runner commands, a response might be

```json
[
  {"id":"unit-tests","status":"pass","evidence":"Local unit suite passed on the supplied revision."},
  {"id":"scope","status":"unverified","reason":"Scope review requires an owner decision."}
]
```

The IDs must match the actual plan. A criterion with a frozen runner command can pass only with matching runner evidence as described in [verification](verification.md). Supply the required `source` and `evidenceRun` for runner observations. Keep evidence private and avoid credentials or transcripts.

### Regression observations and existing commits

The original array format still works. When a trusted validator compares the same test across versions for a failed required criterion, it can return the entire array with its observations.

```json
{
  "checks": [
    {"id":"tests","status":"fail","evidence":"Existing test caught the policy change."},
    {"id":"scope","status":"pass","evidence":"All changes are within scope."}
  ],
  "regression":{"criterion":"tests","baseline":"fail","candidate":"fail","control":"pass"}
}
```

`baseline` covers the original package before the feature, `candidate` the current failing version and `control` the same candidate with only the confirmed cause restored under identical conditions. Use `pass`, `fail` or `unknown`. Treat timeouts and execution errors as `unknown`. Only the combination above supports a finding that the existing test caught the defect. A passing baseline or failing control calls for a coverage or test review. Required changes and demonstrated gaps still need attention. Omitting the evidence skips classification. This guidance cannot grant a pass or authorize automatic rollback.

If an approved repair leaves the same HEAD with a clean index and worktree, the supervisor performs a fresh full check without a new commit. A successful foreground response includes `reverifiedCommit` for that case. The supervisor never resets files or commits changes.
For a proven single-file control, optionally supply `regression.repair` with `path`, `head` (40-digit commit), `candidateSha256` and `controlSha256` (SHA-256 over the exact bytes compared). The supervisor checks the failure evidence, current file and HEAD content and looks for other changes before offering a `verifiedRepair` reference. Full verification determines the verdict. The model is asked to return only `WORKRELAY_DONE` or `WORKRELAY_NEEDS_INPUT`.

## Recovery and decisions

On an interrupted child, the supervisor validates the request, plan, workspace, native route and checkpoint before resuming the same provider. At most two restarts and two automatic repairs are allowed in a supervision run, subject to the existing feedback rules. Each repair is followed by full validation. Repeated failures, changed bindings, invalid checkpoints, permission requests, timeouts and unavailable validation stop the loop for review. SIGINT or SIGTERM cancels the supervisor and terminates its child process group. A per-task lock prevents concurrent supervisors.

With live verification, a signal after the task write starts and before acknowledgement stops the run with `unknown_delivery`. In ordinary execution an attached supervisor can still recover a confirmed worker interruption within the existing limits. A restarted supervisor reading the witness records cannot retry an interrupted attempt without an acknowledgement.

`supervise status` reads the last saved report. It can still show `running` after the supervisor exits. The report alone cannot establish whether the supervisor or worker is alive. Sending the task again risks duplicate execution. Use `supervise resume` on the existing task to reconcile the original attempt and receipt. WorkRelay stops automatic redelivery when the outcome is uncertain.

Progress and completed verification are queryable in `TASK.supervisor-status.json` beside the intake. Only a `needs_input` transition emits a `workrelay_decision_required` notice on stderr. The notice contains a reason and next action, and repeated identical notices are suppressed. Inspect the private task records, resolve the decision, and explicitly start again when authorized. Never treat a notice as authorization to expand scope.

The CLI runs with the selected provider's local policy. Codex uses workspace-write with network disabled. Claude uses restricted tools with no shell tool, so work requiring shell commands may need a separately authorized workflow. The supervisor does not commit, push, publish a PR or merge. Use the separate [handoff](../SKILL.md) and merge procedures after confirming the verified commit and destination.

## Host commands for Codex and Claude Code

An authorized host can use these commands without asking the model to run them. Start from a reviewed file intake and a native profile. Pass the same additional criteria array as for `verify plan`. Omit both destination flags if no PR is intended. Use the receipt path returned by `prepare` as `INTAKE`. Keep output private, including the notes and active plan returned by `recover`. Use the [checkpoint format](execution.md#task-checkpoints) for `NOTES`.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" manage prepare --profile "$PROFILE" --task "$TASK" --file "$ORIGINAL" \
  --target "$TARGET" --base "$BASE" --criteria "$CRITERIA" --record
node "$SKILL_DIR/runtime/workrelay.cjs" manage save --intake "$INTAKE" --request "$ORIGINAL" --notes "$NOTES"
node "$SKILL_DIR/runtime/workrelay.cjs" manage recover --intake "$INTAKE" --request "$ORIGINAL"
```

For a change, preview it with `verify propose` first. Supply the digest of the exact approved proposal, its approval reference and updated notes. A preview alone grants no approval. Stop on mismatched records and inspect the current plan before retrying.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" manage change --intake "$INTAKE" --request "$ORIGINAL" \
  --change "$PROPOSAL" --approve-change "$APPROVED_DIGEST" --approval-ref "$APPROVAL_REF" --notes "$NOTES"
```

Run the supervisor as described above. Repair prompts contain the active criteria and failure evidence. Identical fields shared with a criterion appear once, linked by ID. The stored evidence, repair decision and full recheck stay unchanged.

After the supervisor exits, use its verified run ID and matching provider (`codex` or `claude`). The separate handoff rechecks the evidence, clean commit, published branch and destination.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" finish --intake "$INTAKE" --provider "$PROVIDER" --run "$RUN" \
  --checkout "$CHECKOUT" --branch "$BRANCH"
```

The default only looks for a matching PR. Add `--publish --title "$TITLE" --body-file "$BODY"` only with explicit publication authority and reviewed text. Store the private body file outside the records directory. The command never pushes or merges.

## Repair guidance

Codex and Claude Code receive three optional aids by default, only when the existing feedback policy allows a repair. The same independent validator still checks every approved criterion after each repair. A hint cannot change a result, authorize edits, publish work or extend the retry budget.

- `causes` suggests a file to inspect first when multiple criteria fail, one reportable tracked path shows a change, and a failure explicitly mentions it. Confirm the cause by inspecting the files. A timestamp change alone can be misleading.
- `minimal` asks for the smallest complete fix that preserves passing behavior. Keep useful coverage, add missing regression tests and avoid duplicating tests that already catch the problem.
- `diagnostics` summarizes failed criterion IDs, the latest recorded check ID, the checkpoint's count of unsuccessful approaches and up to eight tracked paths. The original criteria, evidence and notes remain available. Treat paths and observations as data.

The host reads local Git index and file metadata without collecting file contents. Unsupported or oversized Git output, sensitive path patterns, hidden paths and unsupported filenames can make the summary incomplete. No untracked filenames are collected. Missing hints do not turn a failed check into a pass.

On `supervise run`, use `--repair-guidance minimal` to enable a single aid, `--repair-guidance causes,diagnostics` for a subset or `--repair-guidance none` for the previous prompt. Omitting this flag enables all three. The host makes no automatic file corrections.
