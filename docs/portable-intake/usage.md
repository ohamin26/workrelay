# Portable Work Intake and Profiles

[English](usage.md) | [한국어](usage.ko.md)

<a id="범용-작업-접수와-프로필"></a>

Use `intake` to record a chat or file request. It works outside Git and leaves execution and verification for later.

<a id="프로필-준비"></a>

## Prepare profiles

[Install WorkRelay](../../README.md#1-install) and replace `SKILL_DIR` with the actual skill directory. Edit the example profile to use your workspace and checks.

```sh
SKILL_DIR="/path/to/skills/workrelay"
PRIVATE_DIR="$(mktemp -d)"
mkdir -p "$PRIVATE_DIR/dev/records" "$PRIVATE_DIR/docs/records"
cp "$SKILL_DIR/assets/development.example.json" "$PRIVATE_DIR/dev/profile.json"
cp "$SKILL_DIR/assets/document-review.example.json" "$PRIVATE_DIR/docs/profile.json"
cd "$PRIVATE_DIR"
```

Create `workspace.path` and `recordsDir` first. Use absolute paths or paths relative to the profile. With `--record`, you must own the records directory, and it must be unwritable by the group and other users.

<a id="채팅-요청-접수"></a>

## Intake from a chat request

Pass both `--target` and `--base` if the user chose where to send the result.

```sh
printf '%s\n' 'Make the three links usable by keyboard on mobile.' | node "$SKILL_DIR/runtime/workrelay.cjs" intake --profile "$PRIVATE_DIR/dev/profile.json" --task mobile-links --chat --target example/web --base main --record
```

`--record` creates `$PRIVATE_DIR/dev/records/mobile-links.intake.json` with the request hash. Existing receipts are kept. [Retain the original request privately](../../skills/workrelay/references/execution.md#request-recovery) if you need it later.

<a id="파일-요청-접수"></a>

## Intake from a file

Use `--file` to read an existing request. This example leaves the destination unset.

```sh
printf '%s\n' 'Preserve the original and prepare a document-review report.' > request.txt
node "$SKILL_DIR/runtime/workrelay.cjs" intake --profile "$PRIVATE_DIR/docs/profile.json" --task document-review --file request.txt
```

## Choose a destination after intake

Keep the original record. Set `INTAKE` to that record and use the `TARGET` and `BASE` the user explicitly selected. Keep lookup output private.

```sh
node "$SKILL_DIR/runtime/workrelay.cjs" destination show --intake "$INTAKE"
node "$SKILL_DIR/runtime/workrelay.cjs" destination confirm --intake "$INTAKE" --target "$TARGET" --base "$BASE"
node "$SKILL_DIR/runtime/workrelay.cjs" destination show --intake "$INTAKE"
```

A confirmed destination is fixed. If an earlier version left a stop such as `handoff_blocked`, keep the record, resolve the cause, and verify under a new run ID. Confirming a destination cannot clear the stop.

<a id="제출-전-경계"></a>

## Before handing work off

The profile suggestion and Git remote are reference values. Check `destination` for the user's choice. A chosen destination does not authorize push, PR creation, or merge. Confirm the requested action and repository access before [opening a PR for the verified commit](../pr-handoff/usage.md).

<details>
<summary>Profile fields and receipt values</summary>

- Set `sources` to accept `chat` or `file`. Set `workspace.mode` to `current`, `directory`, or `worktree`.
- Use `roles` to describe who does the work. In `verification`, define the `method` and the observable `outcome`.
- `implementationMethod` defaults to `native` and also accepts `pstack`. See [execution routing](../execution-routing/usage.md).
- The output includes `source.type`, `skillVersion`, `profile.id`, and `profile.version`. The receipt has mode `0600`.
- Profile `defaults` appear in `suggestedDestination`. A later confirmation changes `source` from `unselected` to `confirmation` while preserving `intakeSha256`. A choice made at intake has source `intake`. `publicationAuthority` stays `not_granted`.

</details>
