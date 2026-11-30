#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
source "$SCRIPT_DIR/lib/config-shell.sh"

AGENT=""
INSTALL_DEPS=1

set_repo_install_command() {
  INSTALL_COMMAND="$(orchestration_repo_install_command "$1")"
}

shell_join() {
  local output=""
  local part

  for part in "$@"; do
    output+=" $(printf '%q' "$part")"
  done

  printf '%s' "${output# }"
}

usage() {
  cat <<'USAGE'
Usage:
  orchestration/start-session.sh [--agent <agent>] [--skip-install] <repo> <task-slug> [base-branch]

Example:
  orchestration/start-session.sh example-web feature-reservation-flow main
  orchestration/start-session.sh --skip-install example-web feature-reservation-flow main
  orchestration/start-session.sh --agent opencode example-web feature-reservation-flow main

Creates:
  - git worktree: <workspace-root>/worktrees/<repo>/<task-slug>
  - branch:       determined by naming.branchTemplate (e.g. feature/reservation-flow)
  - tmux session: ai-<repo>-<agent>-<task-slug>
  - windows:      00-control, 10-<agent>, 20-review, 30-test, 40-git, 90-logs

Notes:
  - Existing worktrees, branches, or tmux sessions are not overwritten.
  - Installs repo dependencies in the new worktree by default; pass --skip-install to opt out.
  - Agent commands are not auto-started; each window opens a shell in the right directory.
USAGE
}

ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --agent)
      if [[ $# -lt 2 ]]; then
        printf 'Error: --agent requires a value.\n' >&2
        exit 64
      fi
      AGENT="$2"
      shift 2
      ;;
    --skip-install)
      INSTALL_DEPS=0
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --*)
      printf 'Error: unknown option: %s\n' "$1" >&2
      exit 64
      ;;
    *)
      ARGS+=("$1")
      shift
      ;;
  esac
done

if [[ ${#ARGS[@]} -lt 2 || ${#ARGS[@]} -gt 3 ]]; then
  usage >&2
  exit 64
fi

REPO="${ARGS[0]}"
TASK_SLUG="${ARGS[1]}"
BASE_BRANCH="${ARGS[2]:-}"

load_orchestration_config
ROOT="$ORCHESTRATION_ROOT"
WORKTREE_ROOT="$ORCHESTRATION_WORKTREE_ROOT"
PROMPT_ROOT="$ORCHESTRATION_PROMPT_ROOT"
LOG_ROOT="$ORCHESTRATION_LOG_ROOT"
SESSION_ROOT="$ORCHESTRATION_SESSION_ROOT"
if [[ -z "$AGENT" ]]; then
  AGENT="$ORCHESTRATION_DEFAULT_AGENT"
fi

if ! is_known_repo "$REPO"; then
  printf 'Error: unknown repo: %s\n' "$REPO" >&2
  exit 64
fi

orchestration_require_safe_slug agent "$AGENT"
orchestration_require_safe_slug task "$TASK_SLUG"

if [[ -n "$BASE_BRANCH" && "$BASE_BRANCH" == -* ]]; then
  printf 'Error: base branch/ref must not start with dash: %s\n' "$BASE_BRANCH" >&2
  exit 64
fi

REPO_DIR="$(orchestration_repo_path "$REPO")"
WORKTREE_DIR="$(orchestration_worktree_path "$REPO" "$TASK_SLUG")"
BRANCH="$(orchestration_branch_name "$TASK_SLUG")"
LEGACY_WORKTREE_DIR="$(orchestration_legacy_worktree_path "$REPO" "$AGENT" "$TASK_SLUG")"
LEGACY_BRANCH="$(orchestration_legacy_branch_name "$AGENT" "$TASK_SLUG")"
DATE="$(date +%F)"
LOG_DIR="$(orchestration_log_dir "$REPO" "$DATE")"
PROMPT_FILE="$(orchestration_prompt_path "$REPO" "$TASK_SLUG")"
CONTEXT_PACK_FILE="$(orchestration_context_path "$REPO" "$TASK_SLUG")"
SESSION="$(orchestration_session_name "$REPO" "$AGENT" "$TASK_SLUG")"
INSTALL_LOG="$(orchestration_install_log_path "$REPO" "$AGENT" "$TASK_SLUG" "$DATE")"
SESSION_METADATA_FILE="$(orchestration_session_metadata_path "$REPO" "$AGENT" "$TASK_SLUG")"

orchestration_ensure_path_under "$WORKTREE_DIR" "$WORKTREE_ROOT"
orchestration_ensure_path_under "$LOG_DIR" "$LOG_ROOT"
orchestration_ensure_path_under "$PROMPT_FILE" "$PROMPT_ROOT"
orchestration_ensure_path_under "$CONTEXT_PACK_FILE" "$PROMPT_ROOT"
orchestration_ensure_path_under "$SESSION_ROOT" "$LOG_ROOT"
orchestration_require_session_registry

if [[ ! -d "$REPO_DIR/.git" ]]; then
  printf 'Error: repo is not a Git repository: %s\n' "$REPO_DIR" >&2
  exit 66
fi

if ! command -v tmux >/dev/null 2>&1; then
  printf 'Error: tmux is required.\n' >&2
  exit 69
fi

PROMPT_TEMPLATE="$PROMPT_ROOT/templates/agent-task.md"
if [[ ! -f "$PROMPT_TEMPLATE" ]]; then
  printf 'Error: prompt template missing: %s\n' "$PROMPT_TEMPLATE" >&2
  exit 66
fi

if [[ -e "$WORKTREE_DIR" ]]; then
  printf 'Error: worktree path already exists: %s\n' "$WORKTREE_DIR" >&2
  exit 73
fi

if [[ -e "$LEGACY_WORKTREE_DIR" ]]; then
  printf 'Error: legacy worktree path already exists for this task slug: %s\n' "$LEGACY_WORKTREE_DIR" >&2
  exit 73
fi

if tmux has-session -t "$SESSION" 2>/dev/null; then
  printf 'Error: tmux session already exists: %s\n' "$SESSION" >&2
  exit 73
fi

orchestration_prepare_directory "$WORKTREE_ROOT/$REPO" "$WORKTREE_ROOT"
orchestration_prepare_directory "$LOG_DIR" "$LOG_ROOT"
orchestration_prepare_directory "$SESSION_ROOT" "$LOG_ROOT"
orchestration_prepare_directory "$PROMPT_ROOT/$REPO" "$PROMPT_ROOT"
orchestration_prepare_file_parent "$PROMPT_FILE" "$PROMPT_ROOT"
orchestration_prepare_file_parent "$INSTALL_LOG" "$LOG_ROOT"
orchestration_prepare_file_parent "$SESSION_METADATA_FILE" "$SESSION_ROOT"
orchestration_preflight_session_metadata --path "$SESSION_METADATA_FILE"

if [[ -z "$BASE_BRANCH" ]]; then
  BASE_BRANCH="$(git -C "$REPO_DIR" branch --show-current)"
fi

if [[ -z "$BASE_BRANCH" ]]; then
  printf 'Error: could not determine base branch. Pass it explicitly.\n' >&2
  exit 65
fi

if git -C "$REPO_DIR" show-ref --verify --quiet "refs/heads/$BRANCH"; then
  printf 'Error: branch already exists: %s\n' "$BRANCH" >&2
  exit 73
fi

if git -C "$REPO_DIR" show-ref --verify --quiet "refs/heads/$LEGACY_BRANCH"; then
  printf 'Error: legacy branch already exists for this task slug: %s\n' "$LEGACY_BRANCH" >&2
  exit 73
fi

if ! git -C "$REPO_DIR" rev-parse --verify --quiet "$BASE_BRANCH^{commit}" >/dev/null; then
  printf 'Error: base branch/ref not found: %s\n' "$BASE_BRANCH" >&2
  exit 65
fi

git -C "$REPO_DIR" worktree add -b "$BRANCH" "$WORKTREE_DIR" "$BASE_BRANCH"

if [[ -f "$REPO_DIR/AGENTS.md" && ! -f "$WORKTREE_DIR/AGENTS.md" ]]; then
  cp "$REPO_DIR/AGENTS.md" "$WORKTREE_DIR/AGENTS.md"
fi

INSTALL_STATUS="skipped"
INSTALL_COMMAND="skipped"
if [[ $INSTALL_DEPS -eq 1 ]]; then
  if [[ -L "$INSTALL_LOG" ]]; then
    printf 'Error: dependency install log must not be a symlink: %s\n' "$INSTALL_LOG" >&2
    exit 73
  fi
  orchestration_prepare_file_parent "$INSTALL_LOG" "$LOG_ROOT"

  set_repo_install_command "$REPO"
  if [[ -z "$INSTALL_COMMAND" ]]; then
    printf 'Error: no dependency install command configured for repo: %s\n' "$REPO" >&2
    exit 66
  fi

  INSTALL_BIN="${INSTALL_COMMAND%% *}"
  if ! command -v "$INSTALL_BIN" >/dev/null 2>&1; then
    printf 'Error: dependency installer not found: %s\n' "$INSTALL_BIN" >&2
    printf 'Install it or rerun with --skip-install.\n' >&2
    exit 69
  fi

  printf 'Installing dependencies in worktree: %s\n' "$INSTALL_COMMAND"
  printf 'Install log: %s\n' "$INSTALL_LOG"
  if (cd "$WORKTREE_DIR" && bash -lc "$INSTALL_COMMAND") > "$INSTALL_LOG" 2>&1; then
    INSTALL_STATUS="succeeded"
  else
    printf 'Error: dependency install failed. Review log: %s\n' "$INSTALL_LOG" >&2
    exit 70
  fi
else
  INSTALL_STATUS="skipped by --skip-install"
fi

if [[ ! -f "$PROMPT_FILE" ]]; then
  orchestration_prepare_file_parent "$PROMPT_FILE" "$PROMPT_ROOT"
  cp "$PROMPT_TEMPLATE" "$PROMPT_FILE"
fi

SUMMARY_FILE="$(orchestration_summary_path "$REPO" "$AGENT" "$TASK_SLUG" "$DATE")"
orchestration_prepare_file_parent "$SUMMARY_FILE" "$LOG_ROOT"
cat > "$SUMMARY_FILE" <<SUMMARY
# $REPO / $TASK_SLUG

## 요약

- 상태: 생성됨
- 목적: AI 오케스트레이션 세션의 작업 경로, 브랜치, 프롬프트, 로그 위치를 기록한다.

## Summary

- Date: $(date +%F)
- Agent: $AGENT
- Base branch: $BASE_BRANCH
- Worktree branch: $BRANCH
- Repo: $REPO_DIR
- Worktree: $WORKTREE_DIR
- Prompt: $PROMPT_FILE
- Pane log directory: $LOG_DIR
- Dependency install: $INSTALL_STATUS
- Dependency install command: $INSTALL_COMMAND
- Dependency install log: $INSTALL_LOG
- Integration method: TBD - patch / cherry-pick / squash / merge / discard

## Handoff notes / 인수인계 메모

- Pending / 대기 중.
SUMMARY

tmux new-session -d -s "$SESSION" -n "00-control" -c "$ROOT"
tmux send-keys -t "$SESSION:00-control" "printf '%s\\n' 'Session: ${SESSION}' 'Repo: ${REPO_DIR}' 'Worktree: ${WORKTREE_DIR}' 'Branch: ${BRANCH}' 'Prompt: ${PROMPT_FILE}'" Enter

tmux new-window -t "$SESSION" -n "10-$AGENT" -c "$WORKTREE_DIR"
tmux send-keys -t "$SESSION:10-$AGENT" "printf '%s\\n' 'Agent worktree ready.' 'Run your agent here. Example: $AGENT'" Enter

tmux new-window -t "$SESSION" -n "20-review" -c "$WORKTREE_DIR"
tmux send-keys -t "$SESSION:20-review" "git status --short && printf '\\nReview with: git diff --stat && git diff'" Enter

tmux new-window -t "$SESSION" -n "30-test" -c "$WORKTREE_DIR"
tmux send-keys -t "$SESSION:30-test" "printf '%s\\n' 'Run repo validation here. See repo guide and $ORCHESTRATION_SCRIPTS_ROOT/repo-map.md.'" Enter

tmux new-window -t "$SESSION" -n "40-git" -c "$REPO_DIR"
tmux send-keys -t "$SESSION:40-git" "git worktree list && printf '\\nWorktree branch: $BRANCH\\n'" Enter

tmux new-window -t "$SESSION" -n "90-logs" -c "$LOG_DIR"
tmux send-keys -t "$SESSION:90-logs" "printf '%s\\n' 'Logs directory: $LOG_DIR' 'Use Prefix+P in an agent pane to toggle tmux pane logging.' && ls -la" Enter

tmux select-window -t "$SESSION:00-control"

if ! orchestration_write_session_metadata \
  --path "$SESSION_METADATA_FILE" \
  --config-path "$ORCHESTRATION_CONFIG_FILE" \
  --repo "$REPO" \
  --task-slug "$TASK_SLUG" \
  --agent "$AGENT" \
  --base-branch "$BASE_BRANCH" \
  --branch "$BRANCH" \
  --repo-path "$REPO_DIR" \
  --worktree-path "$WORKTREE_DIR" \
  --prompt-path "$PROMPT_FILE" \
  --context-path "$CONTEXT_PACK_FILE" \
  --log-dir "$LOG_DIR" \
  --summary-path "$SUMMARY_FILE" \
  --install-status "$INSTALL_STATUS" \
  --install-command "$INSTALL_COMMAND" \
  --install-log-path "$INSTALL_LOG" \
  --tmux-session "$SESSION"; then
  printf 'Error: failed to write session metadata after creating session.\n' >&2
  printf 'Session:  %s\n' "$SESSION" >&2
  printf 'Worktree: %s\n' "$WORKTREE_DIR" >&2
  printf 'Branch:   %s\n' "$BRANCH" >&2
  printf 'Metadata: %s\n' "$SESSION_METADATA_FILE" >&2
  printf 'Review these artifacts before retrying or cleaning up manually.\n' >&2
  exit 70
fi

cat <<DONE
Created orchestration session.

Session:  $SESSION
Repo:     $REPO_DIR
Worktree: $WORKTREE_DIR
Branch:   $BRANCH
Prompt:   $PROMPT_FILE
Install:  $INSTALL_STATUS
Logs:     $LOG_DIR
Metadata: $SESSION_METADATA_FILE

Attach:
  tmux attach -t $SESSION
DONE
