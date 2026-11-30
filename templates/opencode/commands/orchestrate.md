---
description: Start a safe tmux/worktree orchestration task
agent: build
---

Start a human-in-the-loop orchestration task from this slash command.
Before creating the worktree/tmux session, create a curated context pack from the current opencode session so the spawned agent can continue from the prior conversation.

User arguments:

```text
$ARGUMENTS
```

## Required syntax

```text
/orchestrate [--agent <agent>] [--skip-install] <repo> <task-slug> [base-branch] -- <request>
```

Example:

```text
/orchestrate example-web feature-reservation-flow -- Review the reservation flow and propose fixes
```

If `base-branch` is omitted, the orchestrator resolves the target repo's current checkout branch through the existing orchestration flow. Provide `base-branch` only when you need to override that default or when the target repo is detached.

`--agent` is optional and defaults to `opencode`. Keep it omitted unless a future agent adapter is explicitly supported.
Dependency installation runs by default in the new worktree before the agent starts. Use `--skip-install` only when dependencies are already prepared or installation is intentionally deferred.

## Supported repos

Use repo ids from the discovered workspace `orchestration.config.yml`.

## Config discovery

Before running any orchestrator command, discover the config path explicitly by walking upward from the current working directory until `orchestration.config.yml` is found. If no config is found, stop and explain that the command must be run from inside a workspace with `orchestration.config.yml`.
Use the discovered path as `<config-path>` in the commands below. Do not rely on implicit config discovery for global commands.

## Execution rules

1. Parse `$ARGUMENTS` using the required syntax above. If `--agent` is omitted, use `opencode`. If `base-branch` is omitted, do not invent one; let the orchestrator resolve it through the existing orchestration flow.
2. If any required field is missing, stop and show the required syntax. Do not guess.
3. Do not infer the repo from free-form text.
4. Do not read `.env*`, `*.pem`, API keys, tokens, certificates, keystores, `google-services.json`, `GoogleService-Info.plist`, or provisioning profiles.
5. Do not commit, push, merge, cherry-pick, patch, squash, discard, or clean up automatically.
6. Create a context pack before starting the new orchestration session.
7. Start only the allowlisted agent via `ORCHESTRATION_CONFIG="<config-path>" {{ORCHESTRATOR_COMMAND}} orchestrate --start-agent` and submit the generated prompt file.
8. Use `--no-attach` so this command does not take over the current opencode session.

## Context pack / 컨텍스트 팩

Create this file before running the orchestrator:

```text
<workspace-root>/prompts/<repo>/<task-slug>.context.md
```

The context pack is a curated handoff summary from the current opencode session plus explicit attachments mentioned by the user. It is not a full transcript dump.
Create the parent directory if needed, then write the context pack as Markdown.
Keep the context pack under `<workspace-root>/prompts/<repo>/`. The CLI validates the file before session creation, rejects secret-like filenames/content, and replaces prior generated context/request sections if the same task slug is reused after cleanup.

Use this structure:

```md
# Context pack / 컨텍스트 팩

## Source / 출처
- Scope: current opencode session summary + explicit user-mentioned attachments only
- Repo: <repo>
- Agent: <agent, defaults to opencode>
- Task slug: <task-slug>
- Base branch: <base-branch or "target repo current branch">

## Current goal / 현재 목표
- <What the user is trying to accomplish>

## User intent / 사용자 의도
- <Important preferences, priorities, or decisions from the current conversation>

## Decisions made / 결정사항
- <Decision> — <brief rationale>

## Constraints and safety / 제약 및 안전
- Do not read, print, copy, summarize, edit, or log secrets.
- Do not commit, push, merge, integrate, clean up, or mark complete automatically.
- Work only inside the generated worktree.

## Relevant artifacts / 관련 자료
- <Paths, docs, screenshots, logs, or URLs explicitly discussed and safe to include>

## Verification context / 검증 컨텍스트
- <Commands already discussed or expected validation commands>

## Open questions / 미해결 사항
- <Only if relevant>

## Next request / 이번 요청
<request>
```

Include only task-relevant context:

- current goal and user intent
- decisions already made and rationale
- constraints, non-goals, and safety rules
- repo/worktree expectations
- relevant files, docs, logs, screenshots, or artifact paths explicitly discussed
- commands/results already verified in this session
- blockers, open questions, and next concrete step
- the new `<request>` from this `/orchestrate` invocation

Do not include by default:

- full conversation transcript
- unrelated old sessions
- raw tmux pane logs
- arbitrary command output logs; use curated `*.summary.md`, `*.validation.md`, or `*.context.md` summaries only
- `.env*`, private keys, certificates, tokens, API keys, production credentials, or secret-bearing output
- large raw command outputs unless the user explicitly asks and the content is non-secret

If there is little useful prior context, still create the context pack and say so briefly.

## Command to run

After parsing the arguments and writing the context pack, run this shell command with proper quoting. Include `--skip-install` only if the user provided it:

```bash
ORCHESTRATION_CONFIG="<config-path>" {{ORCHESTRATOR_COMMAND}} orchestrate [--agent <agent>] [--skip-install] <repo> <task-slug> [base-branch] \
  --request "<request>" \
  --context-pack "<workspace-root>/prompts/<repo>/<task-slug>.context.md" \
  --start-agent \
  --no-attach
```

Then report:

- tmux attach command: `tmux attach -t ai-<repo>-opencode-<task-slug>` unless `--agent` overrides the adapter
- worktree path: `<workspace-root>/worktrees/<repo>/<task-slug>`
- context pack path: `<workspace-root>/prompts/<repo>/<task-slug>.context.md`
- validation command: `ORCHESTRATION_CONFIG="<config-path>" {{ORCHESTRATOR_COMMAND}} validate-session <repo> <task-slug>`
- cleanup command: `ORCHESTRATION_CONFIG="<config-path>" {{ORCHESTRATOR_COMMAND}} cleanup-session <repo> <task-slug>`

The spawned agent should start work from the generated prompt file and context pack. Final completion/integration remains a human decision after reviewing diff, validation summary, and handoff notes.
