# Resume an interrupted task

[English](usage.md) | [한국어](usage.ko.md)

Start with **how you launched the task**. Sending the same request under a new task ID can duplicate work that is still running.

| What happened | Next step |
|---|---|
| You saved a checkpoint in chat | [Continue in a new conversation](#chat) |
| The terminal closed after `supervise run` | [Check the last saved status](#status) |
| You lost the response while opening a PR | [Look for the existing PR](../pr-handoff/usage.md#resume-safely) |

These commands use the [local Node build](../installation/quickstart.md). Set `SKILL_DIR` to the installed skill directory and `INTAKE` to the original `<task ID>.intake.json` path. For npm 1.2.0, use the [versioned checkpoint guide](https://github.com/ohamin26/workrelay/blob/v1.2.0/skills/workrelay/references/execution.md#task-checkpoints).

<a id="chat"></a>

## Continue in a new conversation

Open the same project. Substitute the original task ID and records directory. For Claude Code, replace the first word with `/workrelay`.

```text
$workrelay My task ID is readme-check and my records are in ~/private/review/records.
Check the original request and the latest checkpoint, then tell me where we left off.
Continue with the remaining work without repeating completed steps.
```

A checkpoint captures decisions, unsuccessful attempts, the last check and the next step. You can also inspect it from the terminal.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" checkpoint resume --intake "$INTAKE"
```

On `recovered`, read `notes` in the private `<task ID>.checkpoint.json` file. This command launches no processes. Provide the original request if you did not retain a copy. [Requests and checkpoints](../../skills/workrelay/references/execution.md#request-recovery)

<a id="status"></a>

## Check the last saved status

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise status --intake "$INTAKE"
```

`state` shows the last saved report. A background task can survive a closed terminal, and a stale `running` report can survive a reboot.

| State | Next step |
|---|---|
| `running`, `restarting`, `repairing`, `verifying` | Wait if the supervisor is still running. If it exited, follow the recovery steps below. |
| `needs_input` | Read `reason` and `notice.nextAction`. For `unknown_delivery`, check the existing worker and private records. Do not resend the request while delivery is uncertain. |
| `verified` | Independent validation passed. If you need a PR, keep the `run` value and follow [PR handoff](../pr-handoff/usage.md). |
| `idle`, `cancelled` | No report is available yet or the run was cancelled. Check startup output or the reason for cancellation. |

## If the supervisor also exited

Use the original request file (`ORIGINAL`), provider (`PROVIDER`), and validator (`VALIDATOR`). Choose `codex` for Codex or `claude` for Claude Code. Repeat any original options such as `--verify-first`. This example assumes permission to run and repair the task.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" supervise resume \
  --intake "$INTAKE" --request "$ORIGINAL" --provider "$PROVIDER" \
  --validator "$VALIDATOR" --access allowed
```

- **Result saved before interruption.** WorkRelay checks the saved result against the original attempt and the current checkout. If they match, it skips the completed model request and proceeds to any remaining independent checks.
- **Waiting for approval.** Only after approval, append `--wait "$WAIT_ID" --decision "$DECISION_ID"`. Use the reported `waitId` and the ID of the decision approving that specific request. Omit these options for errors without a `waitId`.
- **Request, validator or records changed.** Check the original files and environment. Preserve the records and task ID so WorkRelay can reconcile the previous attempt.

[Restart and repair limits](../../skills/workrelay/references/supervision.md#resume) · [Restore a previous installation](../installation/npm.md#roll-back-or-resume-a-task)

## Using the archived standalone runner

The old `resume-session` command belongs to the standalone runner. Preserve the original worktree, prompts and logs. See the [original instructions](https://github.com/ohamin26/workrelay/blob/standalone-runner-v0.1.0/docs/task-resume/usage.md) and [compatibility notes](../standalone-runner/archive.md).
