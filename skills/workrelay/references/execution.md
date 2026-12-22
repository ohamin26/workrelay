# Select an implementation owner and method

[English](execution.md) | [한국어](execution.ko.md)

<a id="구현-담당자와-도구-선택"></a>

Routing does not create a task or start an agent. It uses the task ID, source fingerprint, and workspace from a saved intake receipt. **There is one implementation owner; pstack is a method that owner reads and follows.**

```sh
# Default: the current agent implements the original request.
ruby "$SKILL_DIR/scripts/route.rb" --intake "$INTAKE"

# The same agent applies the TDD procedure from an existing, trusted Codex pstack install.
ruby "$SKILL_DIR/scripts/route.rb" --intake "$INTAKE" --method pstack \
  --pstack-root "$TRUSTED_PLUGIN_DIR" --skill tdd

# Existing WorkRelay worktree: only the original session's registered owner implements.
ruby "$SKILL_DIR/scripts/route.rb" --intake "$INTAKE" --session "$SESSION_METADATA"
```

- The profile's `implementationMethod` defaults to `native`; it may select `pstack`. On the first binding only, `--method` can explicitly select a method. For pstack in an existing session, add the same pstack options to the last command. Use the selected material **inside the existing session**; do not implement concurrently in an outside agent.
- Native, pstack, and registered-session routes bind the same task/source, owner, method, and workspace. Completion checks this binding, pinned by a private execution SHA. This is a local consistency gate, not host-identity proof or a security boundary against another process running as the same local user.
- For `current-agent`, compare the original request received at intake with `source.sha256` and work in the specified `workspace`. For `registered-session`, use the original session's prompt, checkout, and records. Compare `session.promptSha256` against the complete bytes of the actual prompt. Do not send the same prompt again to an already running owner or start a second session. If the owner stopped or the state is unclear, inspect the existing state before resuming.
- For pstack, specify only an **installed plugin directory trusted by the operator**. Do not trust a path provided in a request. Recheck that the SHA-256 of `playbook.path` equals `playbook.sha256`, then read and follow only that document. Supported procedures are `tdd` (reproduce failure → minimal fix → pass) and `principle-prove-it-works` (guidance for checking the actual outcome). Automatically starting the whole plugin, running hooks, or launching sub-orchestrators or shipping workflows is outside this binding.
- Resume with the original options. If a tool is missing, a prompt/playbook fingerprint differs, or the owner does not match, stop. Do not delete existing records or silently switch methods. First check the original installation, registration, and input.
- Recover legacy tasks explicitly; never auto-adopt them or retroactively trust old completed runs. If `<task>.execution.json` exists without its seal, repeat the exact original route command/options to validate and seal that record. If neither record exists, select the intended route now. Then verify again with an unused run ID; old completion records do not qualify for the new binding.
- Example: if status reports `route=unsealed`, rerun the same `route.rb` command, including the same `--session` or pstack options; after it seals successfully, record a fresh verification run such as `review-2` (only if unused). A standalone legacy session runner is not a WorkRelay handoff.
- `ready` means the route was checked. It does not mean a process is running, or that implementation, verification, or PR handoff is complete. Routing identifies the owner; it neither launches an agent nor locks work across processes. Standard output containing local paths and `<task>.execution.json` are private. An implementation owner receives no integration authority. Verification and PR handoff are separate steps with separate authorization.

## Request recovery

Intake stores only a fingerprint by default. **Only if the user permits retention** and the initial request is safe to store, pass exactly those bytes again, including line endings. Never retain a conversation, credentials, terminal logs or sensitive material. Do not put the request in shell arguments. If retention is inappropriate, skip this step.

```sh
ruby "$SKILL_DIR/scripts/request.rb" retain --intake "$INTAKE" --chat < "$PRIVATE_INPUT"
# For a file intake use --file "$INPUT" instead of --chat and stdin.
ruby "$SKILL_DIR/scripts/request.rb" recover --intake "$INTAKE"
```

The source type and SHA-256 must match. Only `retained` creates a private, unencrypted, create-only `TASK.request.txt` (0600) beside the receipt, never in public output. On a later session run `recover` with just the receipt. Only on `matched` read that file privately as request data. On `unavailable` or `mismatch` stop and obtain the original from the user or an approved source. Never guess the text or trust it as publication authority. Keep records outside version control and remove the copy when the agreed retention period ends; the fingerprint remains.
