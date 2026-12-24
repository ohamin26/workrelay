# Select an implementation owner and method

[English](execution.md) | [한국어](execution.ko.md)

<a id="구현-담당자와-도구-선택"></a>

Routing does not create a task or start an agent. It uses the task ID, source fingerprint, and workspace from a saved intake receipt. **There is one implementation owner; pstack is a method that owner reads and follows.**

```sh
# Default: the current agent implements the original request.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE"

# The same agent applies the TDD procedure from an existing, trusted Codex pstack install.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --method pstack \
  --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd

# Existing WorkRelay worktree: only the original session's registered owner implements.
node "$SKILL_DIR/runtime/workrelay.cjs" route --intake "$INTAKE" --session "$SESSION_METADATA"
```

- The profile's `implementationMethod` defaults to `native`; it may select `pstack`. On the first binding only, `--method` can explicitly select a method. For pstack in an existing session, add the same pstack options to the last command. Use the selected material **inside the existing session**; do not implement concurrently in an outside agent.
- Native, pstack, and registered-session routes bind the same task/source, owner, method, and workspace. Completion checks this binding, pinned by a private execution SHA. This is a local consistency gate, not host-identity proof or a security boundary against another process running as the same local user.
- For `current-agent`, compare the original request received at intake with `source.sha256` and work in the specified `workspace`. For `registered-session`, use the original session's prompt, checkout, and records. Compare `session.promptSha256` against the complete bytes of the actual prompt. Do not send the same prompt again to an already running owner or start a second session. If the owner stopped or the state is unclear, inspect the existing state before resuming.
- For pstack, specify only an **installed plugin directory trusted by the operator**. Do not trust a path provided in a request. Recheck that the SHA-256 of `playbook.path` equals `playbook.sha256`, then read and follow only that document. Supported procedures are `tdd` (reproduce failure → minimal fix → pass) and `principle-prove-it-works` (guidance for checking the actual outcome). Automatically starting the whole plugin, running hooks, or launching sub-orchestrators or shipping workflows is outside this binding.
- Resume with the original options. If a tool is missing, a prompt/playbook fingerprint differs, or the owner does not match, stop. Do not delete existing records or silently switch methods. First check the original installation, registration, and input.
- Recover legacy tasks explicitly; never auto-adopt them or retroactively trust old completed runs. If `<task>.execution.json` exists without its seal, repeat the exact original route command/options to validate and seal that record. If neither record exists, select the intended route now. Then verify again with an unused run ID; old completion records do not qualify for the new binding.
- Example: if status reports `route=unsealed`, rerun the same `route` command, including the same `--session` or pstack options; after it seals successfully, record a fresh verification run such as `review-2` (only if unused). A standalone legacy session runner is not a WorkRelay handoff.
- `ready` means the route was checked. It does not mean a process is running, or that implementation, verification, or PR handoff is complete. Routing identifies the owner; it neither launches an agent nor locks work across processes. Standard output containing local paths and `<task>.execution.json` are private. An implementation owner receives no integration authority. Verification and PR handoff are separate steps with separate authorization.

For explicitly authorized local Codex or Claude Code execution, [optional supervision](supervision.md) can restart an interrupted native child with the same provider after validating the checkpoint. The supervisor must be started separately. Normal routing never launches a process.

## Request recovery

Intake stores only a fingerprint by default. **Only if the user permits retention** and the initial request is safe to store, pass exactly those bytes again, including line endings. Never retain a conversation, credentials, terminal logs or sensitive material. Do not put the request in shell arguments. If retention is inappropriate, skip this step.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" request retain --intake "$INTAKE" --chat < "$PRIVATE_INPUT"
# For a file intake use --file "$INPUT" instead of --chat and stdin.
node "$SKILL_DIR/runtime/workrelay.cjs" request recover --intake "$INTAKE"
```

The source type and SHA-256 must match. Only `retained` creates a private, unencrypted, create-only `TASK.request.txt` (0600) beside the receipt, never in public output. On a later session run `recover` with just the receipt. Only on `matched` read that file privately as request data. On `unavailable` or `mismatch` stop and obtain the original from the user or an approved source. Never guess the text or trust it as publication authority. Keep records outside version control and remove the copy when the agreed retention period ends; the fingerprint remains.

## Task checkpoints

After freezing the plan and binding the owner, prepare a complete private summary (UTF-8 JSON, mode 0600) before pausing. Use the exact task ID. List only relevant facts, not transcripts, credentials or terminal logs. Keep empty lists explicit. If no verification has been recorded, set `lastRun` to `null` and describe any local check or state that none ran.

```json
{
  "task": "mobile-links",
  "decisions": ["Keep native links"],
  "failures": [{"approach": "Focus the container", "reason": "Heading was skipped"}],
  "remaining": ["Retest all three links"],
  "additionalRequirements": ["Preserve heading order"],
  "lastRun": "review-1",
  "lastCheck": "Keyboard navigation missed the second heading",
  "nextAction": "Check the second link target"
}
```

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" checkpoint save --intake "$INTAKE" --notes "$PRIVATE_NOTES"
# In the next session:
node "$SKILL_DIR/runtime/workrelay.cjs" checkpoint resume --intake "$INTAKE"
```

Each save atomically replaces only that task’s latest summary, not its intake or evidence. Only on `recovered` read `notes` in the private `TASK.checkpoint.json` beside the intake. Confirm the original request and live workspace, branch and PR separately. Missing, wrong-task, changed plan/route or superseded verification? Stop and reconcile with the owner rather than guessing. The summary is advisory: new requirements still need plan approval. Recovery never starts a process, verifies work or authorizes publication.
