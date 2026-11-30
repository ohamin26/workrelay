#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

WORKSPACE="$TMP_DIR/workspace"
mkdir -p "$WORKSPACE/worktrees" "$WORKSPACE/prompts" "$WORKSPACE/logs" "$WORKSPACE/docs" "$WORKSPACE/orchestration"
GIT_MASTER=1 git init -q "$WORKSPACE/example-web"

CONFIG="$TMP_DIR/orchestration.config.yml"
cat >"$CONFIG" <<YAML
version: 1
workspace:
  root: "$WORKSPACE"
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
    - docs
    - logs/**/*.summary.md
  denyRawTmuxLogs: true
security:
  forbiddenFilenames:
    - ".env*"
    - "service-account*.json"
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

source "$ROOT/orchestration/lib/config-shell.sh"
ORCHESTRATION_CONFIG_FILE="$CONFIG"
load_orchestration_config

DISCOVERED_CONFIG="$(cd "$WORKSPACE/example-web" && orchestration_find_config "$PWD")"
[[ "$DISCOVERED_CONFIG" == "$CONFIG" ]]

[[ -x "$ROOT/orchestration/lib/path-policy.rb" ]]
[[ -x "$ROOT/orchestration/lib/session-registry.rb" ]]
[[ "$ORCHESTRATION_ROOT" == "$WORKSPACE" ]]
[[ "$ORCHESTRATION_DEFAULT_AGENT" == "opencode" ]]
[[ "$ORCHESTRATION_SESSION_ROOT" == "$WORKSPACE/logs/sessions" ]]

is_known_repo example-web
if is_known_repo unknown-repo; then
  printf 'Expected unknown repo to be rejected.\n' >&2
  exit 1
fi

is_allowed_agent opencode
if is_allowed_agent unknown-agent; then
  printf 'Expected unknown agent to be rejected.\n' >&2
  exit 1
fi

orchestration_is_safe_slug reservation-flow
if orchestration_is_safe_slug '-bad-slug' || orchestration_is_safe_slug 'bad/slug'; then
  printf 'Expected unsafe slug to be rejected.\n' >&2
  exit 1
fi

[[ "$(orchestration_repo_path example-web)" == "$WORKSPACE/example-web" ]]
[[ "$(orchestration_repo_install_command example-web)" == "true" ]]
[[ "$(orchestration_repo_validation_commands example-web | paste -sd ',' -)" == "true" ]]
[[ "$(orchestration_context_max_bytes)" == "1" ]]
[[ "$(orchestration_prompt_max_bytes)" == "2" ]]
[[ "$(orchestration_cleanup_refuse_dirty_worktree)" == "true" ]]
[[ "$(orchestration_branch_name reservation-flow)" == "worktree/reservation-flow" ]]
[[ "$(orchestration_legacy_branch_name opencode reservation-flow)" == "agent/opencode/reservation-flow" ]]
[[ "$(orchestration_worktree_path example-web reservation-flow)" == "$WORKSPACE/worktrees/example-web/reservation-flow" ]]
[[ "$(orchestration_session_name example-web opencode reservation-flow)" == "ai-example-web-opencode-reservation-flow" ]]
[[ "$(orchestration_prompt_path example-web reservation-flow)" == "$WORKSPACE/prompts/example-web/reservation-flow.md" ]]
[[ "$(orchestration_context_path example-web reservation-flow)" == "$WORKSPACE/prompts/example-web/reservation-flow.context.md" ]]
[[ "$(orchestration_log_dir example-web 2026-06-12)" == "$WORKSPACE/logs/2026-06-12/example-web" ]]
[[ "$(orchestration_task_board_path)" == "$WORKSPACE/orchestration/task-board.md" ]]
[[ "$(orchestration_session_metadata_path example-web opencode reservation-flow)" == "$WORKSPACE/logs/sessions/example-web/opencode-reservation-flow.json" ]]

orchestration_is_cleanup_branch_allowed worktree/reservation-flow
orchestration_is_cleanup_branch_allowed agent/opencode/reservation-flow
if orchestration_is_cleanup_branch_allowed feature/reservation-flow; then
  printf 'Expected feature branch cleanup to be rejected.\n' >&2
  exit 1
fi

orchestration_is_forbidden_context_pack_name .env.local
orchestration_is_forbidden_context_pack_name service-account-prod.json
if orchestration_is_forbidden_context_pack_name safe.context.md; then
  printf 'Expected safe context filename to be accepted.\n' >&2
  exit 1
fi

orchestration_is_allowed_context_pack "$WORKSPACE/prompts/example-web/reservation-flow.context.md"
orchestration_is_allowed_context_pack "$WORKSPACE/docs/generic.md"
if orchestration_is_allowed_context_pack "$WORKSPACE/logs/2026-06-12/example-web/pane-10.log"; then
  printf 'Expected raw tmux pane log context to be rejected.\n' >&2
  exit 1
fi

orchestration_ensure_path_under "$WORKSPACE/prompts/example-web/reservation-flow.context.md" "$WORKSPACE/prompts"
if orchestration_ensure_path_under "$WORKSPACE/prompts/../outside" "$WORKSPACE/prompts" 2>"$TMP_DIR/path-escape.err"; then
  printf 'Expected lexical path escape to be rejected.\n' >&2
  exit 1
fi

mkdir -p "$TMP_DIR/outside" "$TMP_DIR/managed"
ln -s "$TMP_DIR/outside" "$TMP_DIR/managed/link"
if orchestration_ensure_path_under "$TMP_DIR/managed/link/file.md" "$TMP_DIR/managed" 2>"$TMP_DIR/symlink-escape.err"; then
  printf 'Expected symlink ancestor to be rejected.\n' >&2
  exit 1
fi

orchestration_prepare_directory "$TMP_DIR/managed/new-dir" "$TMP_DIR/managed"
orchestration_prepare_file_parent "$TMP_DIR/managed/new-dir/file.md" "$TMP_DIR/managed"

SESSION_REGISTRY_ROOT="$TMP_DIR/sessions"
SESSION_METADATA_FILE="$SESSION_REGISTRY_ROOT/example-web/opencode-reservation-flow.json"
SECOND_SESSION_METADATA_FILE="$SESSION_REGISTRY_ROOT/example-web/opencode-catalog-flow.json"
mkdir -p "$SESSION_REGISTRY_ROOT"
orchestration_prepare_file_parent "$SESSION_METADATA_FILE" "$SESSION_REGISTRY_ROOT"
orchestration_write_session_metadata \
  --path "$SESSION_METADATA_FILE" \
  --config-path "$CONFIG" \
  --repo example-web \
  --task-slug reservation-flow \
  --agent opencode \
  --base-branch main \
  --branch worktree/reservation-flow \
  --repo-path "$WORKSPACE/example-web" \
  --worktree-path "$WORKSPACE/worktrees/example-web/reservation-flow" \
  --prompt-path "$WORKSPACE/prompts/example-web/reservation-flow.md" \
  --context-path "$WORKSPACE/prompts/example-web/reservation-flow.context.md" \
  --log-dir "$WORKSPACE/logs/2026-06-12/example-web" \
  --summary-path "$WORKSPACE/logs/2026-06-12/example-web/opencode-reservation-flow.summary.md" \
  --install-status skipped \
  --install-command skipped \
  --install-log-path "$WORKSPACE/logs/2026-06-12/example-web/opencode-reservation-flow.install.log" \
  --tmux-session ai-example-web-opencode-reservation-flow
orchestration_prepare_file_parent "$SECOND_SESSION_METADATA_FILE" "$SESSION_REGISTRY_ROOT"
orchestration_write_session_metadata \
  --path "$SECOND_SESSION_METADATA_FILE" \
  --config-path "$CONFIG" \
  --repo example-web \
  --task-slug catalog-flow \
  --agent opencode \
  --base-branch main \
  --branch worktree/catalog-flow \
  --repo-path "$WORKSPACE/example-web" \
  --worktree-path "$WORKSPACE/worktrees/example-web/catalog-flow" \
  --prompt-path "$WORKSPACE/prompts/example-web/catalog-flow.md" \
  --context-path "$WORKSPACE/prompts/example-web/catalog-flow.context.md" \
  --log-dir "$WORKSPACE/logs/2026-06-12/example-web" \
  --summary-path "$WORKSPACE/logs/2026-06-12/example-web/opencode-catalog-flow.summary.md" \
  --install-status skipped \
  --install-command skipped \
  --install-log-path "$WORKSPACE/logs/2026-06-12/example-web/opencode-catalog-flow.install.log" \
  --tmux-session ai-example-web-opencode-catalog-flow

orchestration_list_session_metadata --root "$SESSION_REGISTRY_ROOT" >"$TMP_DIR/session-list.tsv"
if [[ "$(wc -l <"$TMP_DIR/session-list.tsv" | tr -d ' ')" != "2" ]]; then
  printf 'Expected session metadata list to include two sessions.\n' >&2
  exit 1
fi
grep -F $'opencode-catalog-flow.json\texample-web\tcatalog-flow\topencode\tworktree/catalog-flow' "$TMP_DIR/session-list.tsv" >/dev/null
if [[ -n "$(orchestration_list_session_metadata --root "$TMP_DIR/missing-sessions")" ]]; then
  printf 'Expected missing session metadata root to list no sessions.\n' >&2
  exit 1
fi
INVALID_SESSION_ROOT="$TMP_DIR/invalid-sessions"
mkdir -p "$INVALID_SESSION_ROOT/example-web"
printf '{not-json' >"$INVALID_SESSION_ROOT/example-web/opencode-invalid.json"
if orchestration_list_session_metadata --root "$INVALID_SESSION_ROOT" >"$TMP_DIR/session-invalid-list.out" 2>"$TMP_DIR/session-invalid-list.err"; then
  printf 'Expected invalid session metadata list to fail.\n' >&2
  exit 1
fi

orchestration_validate_session_metadata \
  --path "$SESSION_METADATA_FILE" \
  --config-path "$CONFIG" \
  --repo example-web \
  --task-slug reservation-flow \
  --agent opencode \
  --branch worktree/reservation-flow \
  --repo-path "$WORKSPACE/example-web" \
  --worktree-path "$WORKSPACE/worktrees/example-web/reservation-flow" \
  --prompt-path "$WORKSPACE/prompts/example-web/reservation-flow.md" \
  --context-path "$WORKSPACE/prompts/example-web/reservation-flow.context.md" \
  --tmux-session ai-example-web-opencode-reservation-flow

if [[ "$(orchestration_session_metadata_field --path "$SESSION_METADATA_FILE" --key branch)" != "worktree/reservation-flow" ]]; then
  printf 'Expected session metadata field reader to return branch.\n' >&2
  exit 1
fi

TYPED_CONFIG="$TMP_DIR/typed.yml"
sed 's|branchTemplate: "worktree/{{taskSlug}}"|branchTemplate: "{{typedTask}}"|' "$CONFIG" > "$TYPED_CONFIG"
ORCHESTRATION_CONFIG_FILE="$TYPED_CONFIG"
load_orchestration_config
for type in feature fix refactor docs test ci chore; do
  actual="$(orchestration_branch_name "$type-issue-21-check")"
  if [[ "$actual" != "$type/issue-21-check" ]]; then
    printf 'Expected %s to use its task-type branch prefix, got %s.\n' "$type" "$actual" >&2
    exit 1
  fi
done

for slug in feat-account codex-account reservation feature feature- fix--retry ci-Run docs-release-; do
  if orchestration_branch_name "$slug" > "$TMP_DIR/typed-reject.out" 2> "$TMP_DIR/typed-reject.err"; then
    printf 'Expected typed branch naming to reject %s.\n' "$slug" >&2
    exit 1
  fi
  [[ ! -s "$TMP_DIR/typed-reject.out" && -s "$TMP_DIR/typed-reject.err" ]]
done

printf 'config-shell tests passed\n'
