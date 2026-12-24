# Portable Work Intake and Profiles

[English](usage.md) | [한국어](usage.ko.md)

<a id="범용-작업-접수와-프로필"></a>

WorkRelay keeps the **source of a request** separate from the **destination for its result**. The `intake` command reads a profile and a request, then prints an intake receipt. It works outside a Git repository. It does **not** create a PR, access a remote repository, perform the task, or run verification.

New to WorkRelay? Install it using the [Codex and Claude Code quick start](../../README.md#1-install). This guide shows how to run the same intake operation directly.

<a id="프로필-준비"></a>

## Prepare profiles

Set `SKILL_DIR` to the installed WorkRelay skill directory. These examples require Node.js 22 or later and the installed Node edition. You can use them outside a Git repository. Replace `/path/to/skills/workrelay` with the real path to your installed skill.

```sh
SKILL_DIR="/path/to/skills/workrelay"
PRIVATE_DIR="$(mktemp -d)"
mkdir -p "$PRIVATE_DIR/dev/records" "$PRIVATE_DIR/docs/records"
cp "$SKILL_DIR/assets/development.example.json" "$PRIVATE_DIR/dev/profile.json"
cp "$SKILL_DIR/assets/document-review.example.json" "$PRIVATE_DIR/docs/profile.json"
cd "$PRIVATE_DIR"
```

In each profile, `workspace.path` and `recordsDir` are relative to that profile file or absolute paths. Both directories must exist before you run the command. In the examples, `.` is the profile's directory and `records` is its child directory. When using `--record`, the records directory must be owned by the current user and not writable by the group or other users. `workspace.mode` records one of `current`, `directory`, or `worktree`; intake does not create a directory or worktree. Do not put request text or secrets in a public repository.

| Profile field | Meaning |
|---|---|
| `schemaVersion`, `id`, `version` | Profile schema and user-managed profile identity/version |
| `sources` | Request sources allowed for the profile: `chat` or `file` |
| `workspace`, `recordsDir` | Work area and private intake-record directory |
| `roles` | Descriptions of the implementer and verifier; these do not launch agents |
| `implementationMethod` | Optional `native` (default) or `pstack`; the actual route and owner are resolved later in [execution routing](../execution-routing/usage.md) |
| `verification` | `method` and observable `outcome` entries; describe a result, not just a tool |
| `defaults` | Optional suggested `target` and `base`; these are not a destination selection or permission |

The development example asks whether three links can be opened by keyboard on mobile. The document-review example requires preserving the original and attaching an evidence paragraph to each finding. Copy and adapt an example to your actual workspace.

<a id="채팅-요청-접수"></a>

## Intake from a chat request

When the user has selected a destination for this task, pass both `--target` and `--base`. Here, `example/web` and `main` illustrate the format; this command does not publish anything. `--chat` reads the request from standard input.

```sh
printf '%s\n' 'Make the three links usable by keyboard on mobile.' | node "$SKILL_DIR/runtime/workrelay.cjs" intake --profile "$PRIVATE_DIR/dev/profile.json" --task mobile-links --chat --target example/web --base main --record
```

Inspect `source.type`, `destination`, `skillVersion`, `profile.id`, and `profile.version` in the JSON output. With `--record`, intake creates `$PRIVATE_DIR/dev/records/mobile-links.intake.json` with mode `0600`. It never overwrites an existing receipt with the same name. The record stores a request hash, not the request text. For optional, private retention and recovery, see [request recovery](../../skills/workrelay/references/execution.md#request-recovery).

<a id="파일-요청-접수"></a>

## Intake from a file

The request file and the repository that will receive the result can be different. This example reads a document-review request without selecting a destination:

```sh
printf '%s\n' 'Preserve the original and prepare a document-review report.' > request.txt
node "$SKILL_DIR/runtime/workrelay.cjs" intake --profile "$PRIVATE_DIR/docs/profile.json" --task document-review --file request.txt
```

## Choose a destination after intake

If you recorded a task before choosing a destination, keep its original receipt. Use the following commands only with the repository and base branch the user explicitly selected. Keep the output of `show` private.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" destination show --intake "$INTAKE"
node "$SKILL_DIR/runtime/workrelay.cjs" destination confirm --intake "$INTAKE" --target "$TARGET" --base "$BASE"
node "$SKILL_DIR/runtime/workrelay.cjs" destination show --intake "$INTAKE"
```

The source changes from `unselected` to `confirmation` while `intakeSha256` stays the same. A choice made at intake has source `intake` and cannot be replaced. A later choice creates one private, task-bound event beside the intake. A preview, profile default or Git remote is not a confirmation. Handoff and merge both check that choice against the actual PR. If absent, ambiguous or inconsistent, stop. Confirmation performs no remote writes: reading an existing PR, publishing a branch or PR, and approving a merge for a specific PR and HEAD are separate actions. If an older skill already saved a feedback stop (including `handoff_blocked`), preserve it, resolve the cause and verify again under a new run ID; confirmation cannot clear a stop.

<a id="제출-전-경계"></a>

## Before handing work off

`destination` is the repository and base branch explicitly selected for this task; `suggestedDestination` is only a profile suggestion. Even when a destination is present, the output's `publicationAuthority` remains `not_granted`. Neither a profile nor a selected destination grants permission to publish. Before submission, separately confirm that the user requested the publication action and that the account can access the destination. Do not publish when either is unclear.

Intake only **configures** verification methods and desired outcomes; it does not run checks or assert that they passed. Hand off a verified change using the separate [PR handoff command](../pr-handoff/usage.md). For the distinction between current behavior and the complete design goal, see the [portable PR workflow design](../pr-workflow/design.md).
