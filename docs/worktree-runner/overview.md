# Worktree Orchestrator

Config-driven shell/Ruby orchestration for human-in-the-loop agent work in isolated git worktrees and tmux sessions.

## Layout

- `bin/orchestrator` - public CLI facade.
- `orchestration/*.sh` - command implementations.
- `orchestration/lib/*` - config, policy, path, and session registry helpers.
- `templates/opencode/commands/*` - generic opencode command templates.
- `examples/orchestration.config.yml` - sanitized example project config.

## Opencode integration

Install reusable user-level opencode commands from the standalone package:

```bash
orchestrator init-opencode --scope user --orchestrator-command /path/to/orchestrator/bin/orchestrator
```

Each workspace should keep only its own `orchestration.config.yml`. User-level commands discover that config from the current workspace and pass it explicitly to the standalone CLI.

The package must not contain private repo names, absolute workspace paths, prompts, logs, worktrees, or validation outputs.
