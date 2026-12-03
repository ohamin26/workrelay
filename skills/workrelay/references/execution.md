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
- For `current-agent`, compare the original request received at intake with `source.sha256` and work in the specified `workspace`. For `registered-session`, use the original session's prompt, checkout, and records. Compare `session.promptSha256` against the complete bytes of the actual prompt. Do not send the same prompt again to an already running owner or start a second session. If the owner stopped or the state is unclear, inspect the existing state before resuming.
- For pstack, specify only an **installed plugin directory trusted by the operator**. Do not trust a path provided in a request. Recheck that the SHA-256 of `playbook.path` equals `playbook.sha256`, then read and follow only that document. Supported procedures are `tdd` (reproduce failure → minimal fix → pass) and `principle-prove-it-works` (guidance for checking the actual outcome). Automatically starting the whole plugin, running hooks, or launching sub-orchestrators or shipping workflows is outside this binding.
- Resume with the original options. If a tool is missing, a prompt/playbook fingerprint differs, or the owner does not match, stop. Do not delete existing records or silently switch methods. First check the original installation, registration, and input.
- `ready` means the route was checked. It does not mean a process is running, or that implementation, verification, or PR handoff is complete. Routing identifies the owner; it neither launches an agent nor locks work across processes. Standard output containing local paths and `<task>.execution.json` are private. An implementation owner receives no integration authority. Verification and PR handoff are separate steps with separate authorization.
