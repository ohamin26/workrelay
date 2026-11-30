---
description: Run validation for an orchestration session
agent: build
---

Run repo-specific validation for an existing orchestration worktree and write a validation summary.

User arguments:

```text
$ARGUMENTS
```

## Required syntax

```text
/validate-session [--dry-run] [--agent <agent>] <repo> <task-slug>
```

Examples:

```text
/validate-session example-web feature-reservation-flow
/validate-session --dry-run example-web feature-reservation-flow
```

`--agent` is optional and defaults to `opencode`.

## Execution rules

1. Parse `$ARGUMENTS` using the required syntax above. If `--agent` is omitted, use `opencode`.
2. If any required field is missing, stop and show the required syntax. Do not guess.
3. Do not infer the repo from free-form text.
4. Do not read `.env*`, `*.pem`, API keys, tokens, certificates, keystores, `google-services.json`, `GoogleService-Info.plist`, or provisioning profiles.
5. Do not commit, push, merge, cherry-pick, patch, squash, discard, or clean up.
6. Run validation through the orchestrator with an explicit `ORCHESTRATION_CONFIG` value.

## Config discovery

Before running validation, discover the config path explicitly by walking upward from the current working directory until `orchestration.config.yml` is found. If no config is found, stop and explain that the command must be run from inside a workspace with `orchestration.config.yml`.
Use the discovered path as `<config-path>` below. Do not rely on implicit config discovery for global commands.

## Command to run

After parsing the arguments, run one of these shell commands with proper quoting:

```bash
ORCHESTRATION_CONFIG="<config-path>" {{ORCHESTRATOR_COMMAND}} validate-session <repo> <task-slug>
```

or, for preview only:

```bash
ORCHESTRATION_CONFIG="<config-path>" {{ORCHESTRATOR_COMMAND}} validate-session --dry-run <repo> <task-slug>
```

Then report:

- validation summary path under `<workspace-root>/logs/<date>/<repo>/`
- command exit status
- reminder that final completion and integration remain a human decision
