# Worktree Orchestrator

[English](overview.md) | [한국어](overview.ko.md)

Config-driven shell/Ruby orchestration for human-in-the-loop agent work in isolated Git worktrees and tmux sessions.

## Layout

- `bin/orchestrator` — public CLI facade.
- `orchestration/*.sh` — command implementations.
- `orchestration/lib/*` — configuration, policy, path, and session-registry helpers.
- `templates/opencode/commands/*` — generic OpenCode command templates.
- `examples/orchestration.config.yml` — sanitized example project configuration.

## OpenCode integration

Install reusable user-level OpenCode commands from the standalone package:

```bash
orchestrator init-opencode --scope user --orchestrator-command /path/to/orchestrator/bin/orchestrator
```

Each workspace should contain only its own `orchestration.config.yml`. User-level commands discover that configuration from the active workspace and pass it explicitly to the standalone CLI.

The package must not contain private repository names, absolute workspace paths, prompts, logs, worktrees, or validation output.
