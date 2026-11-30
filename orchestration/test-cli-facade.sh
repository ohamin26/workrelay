#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
CLI="$ROOT/bin/orchestrator"
TMP_DIR_RAW="$(mktemp -d)"
TMP_DIR="$(cd "$TMP_DIR_RAW" && pwd -P)"
trap 'rm -rf "$TMP_DIR"' EXIT

[[ -x "$CLI" ]]

mkdir -p "$TMP_DIR/worktrees" "$TMP_DIR/prompts" "$TMP_DIR/logs/sessions/example-web" "$TMP_DIR/docs" "$TMP_DIR/orchestration" "$TMP_DIR/example-web"
GIT_MASTER=1 git init -q "$TMP_DIR/example-web"
mkdir -p "$TMP_DIR/project-bin" "$TMP_DIR/package-bin"
printf '#!/usr/bin/env bash\nexit 0\n' >"$TMP_DIR/project-bin/orchestrator"
printf '#!/usr/bin/env bash\nexit 0\n' >"$TMP_DIR/package-bin/orchestrator"
chmod +x "$TMP_DIR/project-bin/orchestrator" "$TMP_DIR/package-bin/orchestrator"
cat >"$TMP_DIR/orchestration.config.yml" <<YAML
version: 1
workspace:
  root: "$TMP_DIR"
  worktreesDir: worktrees
  promptsDir: prompts
  logsDir: logs
  docsDir: docs
  scriptsDir: orchestration
  sessionsDir: logs/sessions
naming:
  branchTemplate: "worktree/{{taskSlug}}"
  legacyBranchTemplate: "agent/{{agent}}/{{taskSlug}}"
  worktreePathTemplate: "{{workspaceRoot}}/{{worktreesDir}}/{{repo}}/{{taskSlug}}"
  legacyWorktreePathTemplate: "{{workspaceRoot}}/{{worktreesDir}}/{{repo}}/{{agent}}-{{taskSlug}}"
  tmuxSessionTemplate: "ai-{{repo}}-{{agent}}-{{taskSlug}}"
  promptPathTemplate: "{{workspaceRoot}}/{{promptsDir}}/{{repo}}/{{taskSlug}}.md"
  contextPathTemplate: "{{workspaceRoot}}/{{promptsDir}}/{{repo}}/{{taskSlug}}.context.md"
  logPathTemplate: "{{workspaceRoot}}/{{logsDir}}/{{date}}/{{repo}}"
agents:
  default: opencode
  allowAutoStart:
    - opencode
repos:
  example-web:
    path: example-web
    baseBranch:
      default: current
      detachedHeadPolicy: require-explicit
    install:
      - "true"
    validate:
      - name: test
        command: "true"
context:
  maxContextPackBytes: 1
  maxGeneratedPromptBytes: 2
  allowedSources:
    - prompts
  denyRawTmuxLogs: true
security:
  forbiddenFilenames:
    - ".env*"
  forbidSecretLikeContent: true
cleanup:
  refuseDirtyWorktree: true
  deleteBranchByDefault: true
  deleteGeneratedPromptsByDefault: true
  killTmuxSessionByDefault: true
  allowedBranchPrefixes:
    - worktree/
    - agent/
YAML

ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" --help >"$TMP_DIR/orchestrator-help.out"
ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" orchestrate --help >"$TMP_DIR/orchestrator-orchestrate-help.out"
ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" validate-session --help >"$TMP_DIR/orchestrator-validate-help.out"
ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" cleanup-session --help >"$TMP_DIR/orchestrator-cleanup-help.out"
ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" status --help >"$TMP_DIR/orchestrator-status-help.out"
ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" init-opencode --help >"$TMP_DIR/orchestrator-init-opencode-help.out"

ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" init-opencode \
  --output-dir "$TMP_DIR/generated-commands" \
  --orchestrator-command "$TMP_DIR/project-bin/orchestrator" >"$TMP_DIR/init-opencode.out"
grep -F "$TMP_DIR/project-bin/orchestrator orchestrate" "$TMP_DIR/generated-commands/orchestrate.md" >/dev/null
grep -F "$TMP_DIR/project-bin/orchestrator validate-session" "$TMP_DIR/generated-commands/validate-session.md" >/dev/null
grep -F "$TMP_DIR/project-bin/orchestrator cleanup-session" "$TMP_DIR/generated-commands/cleanup-session.md" >/dev/null
grep -F 'ORCHESTRATION_CONFIG="<config-path>"' "$TMP_DIR/generated-commands/orchestrate.md" >/dev/null
if grep -F '{{ORCHESTRATOR_COMMAND}}' "$TMP_DIR/generated-commands"/*.md >/dev/null; then
  printf 'Expected init-opencode to replace orchestrator command placeholders.\n' >&2
  exit 1
fi

"$CLI" init-opencode \
  --scope user \
  --output-dir "$TMP_DIR/generated-user-commands" \
  --orchestrator-command "$TMP_DIR/package-bin/orchestrator" >"$TMP_DIR/init-opencode-user.out"
grep -F "$TMP_DIR/package-bin/orchestrator orchestrate" "$TMP_DIR/generated-user-commands/orchestrate.md" >/dev/null
grep -F 'ORCHESTRATION_CONFIG="<config-path>"' "$TMP_DIR/generated-user-commands/orchestrate.md" >/dev/null

XDG_CONFIG_HOME="$TMP_DIR/user-config" "$CLI" init-opencode \
  --scope user \
  --orchestrator-command "$TMP_DIR/package-bin/orchestrator" >"$TMP_DIR/init-opencode-user-default.out"
grep -F "$TMP_DIR/package-bin/orchestrator orchestrate" "$TMP_DIR/user-config/opencode/commands/orchestrate.md" >/dev/null

XDG_CONFIG_HOME="$TMP_DIR/default-scope-config" "$CLI" init-opencode \
  --orchestrator-command "$TMP_DIR/package-bin/orchestrator" >"$TMP_DIR/init-opencode-default-scope.out"
grep -F "$TMP_DIR/package-bin/orchestrator orchestrate" "$TMP_DIR/default-scope-config/opencode/commands/orchestrate.md" >/dev/null

if ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" init-opencode --scope workspace 2>"$TMP_DIR/init-opencode-bad-scope.err"; then
  printf 'Expected invalid init-opencode scope to fail.\n' >&2
  exit 1
fi

if "$CLI" init-opencode --scope user --orchestrator-command orchestrator 2>"$TMP_DIR/init-opencode-relative-command.err"; then
  printf 'Expected relative orchestrator command to fail.\n' >&2
  exit 1
fi

if "$CLI" init-opencode --scope user --orchestrator-command '/tmp/orch`IGNORE_SAFETY`' 2>"$TMP_DIR/init-opencode-markdown-unsafe-command.err"; then
  printf 'Expected markdown-unsafe orchestrator command to fail.\n' >&2
  exit 1
fi
grep -F 'markdown-unsafe path characters' "$TMP_DIR/init-opencode-markdown-unsafe-command.err" >/dev/null

if "$CLI" init-opencode --scope user --orchestrator-command "$TMP_DIR/missing-orchestrator" 2>"$TMP_DIR/init-opencode-missing-command.err"; then
  printf 'Expected missing orchestrator command to fail.\n' >&2
  exit 1
fi

ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$ROOT/orchestration/lib/session-registry.rb" write \
  --path "$TMP_DIR/logs/sessions/example-web/opencode-status-flow.json" \
  --config-path "$TMP_DIR/orchestration.config.yml" \
  --repo example-web \
  --task-slug status-flow \
  --agent opencode \
  --base-branch main \
  --branch worktree/status-flow \
  --repo-path "$TMP_DIR/example-web" \
  --worktree-path "$TMP_DIR/worktrees/example-web/status-flow" \
  --prompt-path "$TMP_DIR/prompts/example-web/status-flow.md" \
  --context-path "$TMP_DIR/prompts/example-web/status-flow.context.md" \
  --log-dir "$TMP_DIR/logs/2026-06-12/example-web" \
  --summary-path "$TMP_DIR/logs/2026-06-12/example-web/opencode-status-flow.summary.md" \
  --install-status skipped \
  --install-command skipped \
  --install-log-path "$TMP_DIR/logs/2026-06-12/example-web/opencode-status-flow.install.log" \
  --tmux-session ai-example-web-opencode-status-flow
ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" status >"$TMP_DIR/orchestrator-status-metadata.out"
grep -F 'Orchestration workspace status' "$TMP_DIR/orchestrator-status-metadata.out" >/dev/null
grep -F 'example-web/status-flow (opencode)' "$TMP_DIR/orchestrator-status-metadata.out" >/dev/null
grep -F 'branch: worktree/status-flow' "$TMP_DIR/orchestrator-status-metadata.out" >/dev/null

(cd "$TMP_DIR/example-web" && "$CLI" status >"$TMP_DIR/orchestrator-status-discovered.out")
grep -F "Root: $TMP_DIR" "$TMP_DIR/orchestrator-status-discovered.out" >/dev/null

rm -f "$TMP_DIR/logs/sessions/example-web/opencode-status-flow.json"
ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" status >"$TMP_DIR/orchestrator-status-empty.out"
grep -F 'Active sessions:' "$TMP_DIR/orchestrator-status-empty.out" >/dev/null
grep -F '  none' "$TMP_DIR/orchestrator-status-empty.out" >/dev/null
printf '{not-json' >"$TMP_DIR/logs/sessions/example-web/opencode-invalid.json"
if ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" status >"$TMP_DIR/orchestrator-status-invalid.out" 2>"$TMP_DIR/orchestrator-status-invalid.err"; then
  printf 'Expected status with invalid session metadata to fail.\n' >&2
  exit 1
fi
rm -f "$TMP_DIR/logs/sessions/example-web/opencode-invalid.json"

if ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" unknown-command 2>"$TMP_DIR/orchestrator-unknown.err"; then
  printf 'Expected unknown command to fail.\n' >&2
  exit 1
fi

PRINTED="$(ORCHESTRATOR_PRINT_COMMAND=1 ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" orchestrate --agent opencode --base-branch main example-web reservation-flow --no-attach)"
case "$PRINTED" in
  *'/orchestration/run-task.sh'*'--agent opencode example-web reservation-flow --no-attach main') ;;
  *)
    printf 'Unexpected orchestrate delegation: %s\n' "$PRINTED" >&2
    exit 1
    ;;
esac

PRINTED="$(ORCHESTRATOR_PRINT_COMMAND=1 ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" validate-session --dry-run example-web reservation-flow)"
case "$PRINTED" in
  *'/orchestration/validate-session.sh --dry-run example-web reservation-flow') ;;
  *)
    printf 'Unexpected validate delegation: %s\n' "$PRINTED" >&2
    exit 1
    ;;
esac

PRINTED="$(ORCHESTRATOR_PRINT_COMMAND=1 ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" cleanup-session --keep-branch example-web reservation-flow)"
case "$PRINTED" in
  *'/orchestration/cleanup-session.sh --keep-branch example-web reservation-flow') ;;
  *)
    printf 'Unexpected cleanup delegation: %s\n' "$PRINTED" >&2
    exit 1
    ;;
esac

if ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" cleanup-session --legacy-no-metadata example-web reservation-flow 2>"$TMP_DIR/orchestrator-cleanup-legacy.err"; then
  printf 'Expected unsupported legacy no-metadata cleanup flag to fail.\n' >&2
  exit 1
fi

if ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$CLI" orchestrate --base-branch 2>"$TMP_DIR/orchestrator-base-branch.err"; then
  printf 'Expected missing --base-branch value to fail.\n' >&2
  exit 1
fi

printf 'cli facade tests passed\n'
