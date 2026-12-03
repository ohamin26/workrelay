# Verification observations

[English](verification.md) | [한국어](verification.ko.md)

<a id="검증-관찰-입력"></a>

Read `planSha256` and every criterion ID from the private output of `plan`. Profile verification items become required behavior criteria beginning with `profile-1`. For task-specific criteria, `kind` is `behavior` (the required outcome) or `scope` (what must remain unchanged). At least one scope criterion is required; every scope criterion is required.

The local JSON object passed to `record --results` contains:

- `planSha256`: hash of the plan frozen for this intake.
- `revision`: SHA of the verified Git commit or artifact content, as 40 or 64 lowercase hexadecimal characters. Observe again for a new revision.
- `state`: `running`, `interrupted`, `needs_input` (waiting for a user decision), `blocked`, or `completed`. This records the observed state, not live process status.
- `nextAction`: the specific next step unless complete; an empty string is permitted when complete.
- `checks`: exactly one entry per criterion ID. A pass or failure uses `{"id":"…","status":"pass or fail","evidence":"reproduction steps and observed result"}`. An unchecked criterion uses `{"id":"…","status":"unverified","reason":"why it was not checked"}`.

Record a new observation with the **same task ID and a new run ID**. The plan and detailed results are private local files alongside the intake receipt; existing files are never replaced. Do not copy raw logs, personal data, or credentials into a PR. Standard output from `record` contains only the fixed state and counts by behavior/scope and status. Even `completed` is not PR handoff, publication authority, or merge approval.
