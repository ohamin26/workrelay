#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
source "$SCRIPT_DIR/lib/config-shell.sh"

FORCE=0
REMOVE_BRANCH=""
KILL_SESSION=""
REMOVE_PROMPTS=""
REFUSE_DIRTY_WORKTREE=""
AGENT=""

usage() {
  cat <<'USAGE'
Usage:
  orchestration/cleanup-session.sh [options] <repo> <task-slug>

Options:
  --agent <agent>    Agent adapter name. Defaults to opencode.
  --force           Remove worktree even if it has local changes.
  --keep-branch     Keep the local branch instead of deleting it.
  --remove-branch   Deprecated compatibility option; branch deletion is the default.
  --keep-prompts    Keep generated prompt/context files instead of deleting them.
  --keep-session    Do not kill the tmux session.
  -h, --help        Show this help.

Example:
  orchestration/cleanup-session.sh example-web feature-reservation-flow
  orchestration/cleanup-session.sh --force example-web feature-reservation-flow
  orchestration/cleanup-session.sh --keep-branch example-web feature-reservation-flow
  orchestration/cleanup-session.sh --keep-prompts example-web feature-reservation-flow
  orchestration/cleanup-session.sh --agent opencode example-web feature-reservation-flow

Safety:
  - Refuses to remove dirty worktrees unless --force is passed.
  - Refuses to clean a worktree if its current branch does not match the session branch.
  - Refuses to clean when session metadata is missing or does not match derived paths.
  - Deletes only the recorded session branch under a configured cleanup prefix unless --keep-branch is passed.
  - Deletes only the prompt/context artifacts recorded in session metadata unless --keep-prompts is passed.
USAGE
}

ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --force)
      FORCE=1
      shift
      ;;
    --agent)
      if [[ $# -lt 2 ]]; then
        printf 'Error: --agent requires a value.\n' >&2
        exit 64
      fi
      AGENT="$2"
      shift 2
      ;;
    --remove-branch)
      REMOVE_BRANCH=true
      shift
      ;;
    --keep-branch)
      REMOVE_BRANCH=false
      shift
      ;;
    --keep-prompts)
      REMOVE_PROMPTS=false
      shift
      ;;
    --keep-session)
      KILL_SESSION=false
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

if [[ ${#ARGS[@]} -ne 2 ]]; then
  usage >&2
  exit 64
fi

REPO="${ARGS[0]}"
TASK_SLUG="${ARGS[1]}"

load_orchestration_config
ROOT="$ORCHESTRATION_ROOT"
WORKTREE_ROOT="$ORCHESTRATION_WORKTREE_ROOT"
PROMPT_ROOT="$ORCHESTRATION_PROMPT_ROOT"
if [[ -z "$AGENT" ]]; then
  AGENT="$ORCHESTRATION_DEFAULT_AGENT"
fi
[[ -n "$REMOVE_BRANCH" ]] || REMOVE_BRANCH="$(orchestration_cleanup_delete_branch_by_default)"
[[ -n "$KILL_SESSION" ]] || KILL_SESSION="$(orchestration_cleanup_kill_tmux_session_by_default)"
[[ -n "$REMOVE_PROMPTS" ]] || REMOVE_PROMPTS="$(orchestration_cleanup_delete_generated_prompts_by_default)"
REFUSE_DIRTY_WORKTREE="$(orchestration_cleanup_refuse_dirty_worktree)"

if ! is_known_repo "$REPO"; then
  printf 'Error: unknown repo: %s\n' "$REPO" >&2
  exit 64
fi

orchestration_require_safe_slug agent "$AGENT"
orchestration_require_safe_slug task "$TASK_SLUG"

REPO_DIR="$(orchestration_repo_path "$REPO")"
WORKTREE_DIR="$(orchestration_worktree_path "$REPO" "$TASK_SLUG")"
BRANCH="$(orchestration_branch_name "$TASK_SLUG")"
LEGACY_WORKTREE_DIR="$(orchestration_legacy_worktree_path "$REPO" "$AGENT" "$TASK_SLUG")"
LEGACY_BRANCH="$(orchestration_legacy_branch_name "$AGENT" "$TASK_SLUG")"
SESSION="$(orchestration_session_name "$REPO" "$AGENT" "$TASK_SLUG")"
SESSION_METADATA_FILE="$(orchestration_session_metadata_path "$REPO" "$AGENT" "$TASK_SLUG")"
RESUME_RECEIPT="$SESSION_METADATA_FILE.resume"
PROMPT_ROOT_REAL="$(cd "$PROMPT_ROOT" && pwd -P)"
PROMPT_FILE="$(orchestration_prompt_path "$REPO" "$TASK_SLUG")"
CONTEXT_PACK_FILE="$(orchestration_context_path "$REPO" "$TASK_SLUG")"

orchestration_ensure_path_under "$WORKTREE_DIR" "$WORKTREE_ROOT"
orchestration_ensure_path_under "$PROMPT_FILE" "$PROMPT_ROOT_REAL"
orchestration_ensure_path_under "$CONTEXT_PACK_FILE" "$PROMPT_ROOT_REAL"
orchestration_ensure_path_under "$SESSION_METADATA_FILE" "$ORCHESTRATION_SESSION_ROOT"

if [[ -L "$SESSION_METADATA_FILE" ]]; then
  printf 'Error: refusing to read session metadata symlink: %s\n' "$SESSION_METADATA_FILE" >&2
  exit 76
fi

if [[ ! -d "$REPO_DIR/.git" ]]; then
  printf 'Error: repo is not a Git repository: %s\n' "$REPO_DIR" >&2
  exit 66
fi

if [[ ! -d "$WORKTREE_DIR" ]]; then
  if [[ -d "$LEGACY_WORKTREE_DIR" ]]; then
    WORKTREE_DIR="$LEGACY_WORKTREE_DIR"
    BRANCH="$LEGACY_BRANCH"
  elif git -C "$REPO_DIR" show-ref --verify --quiet "refs/heads/$LEGACY_BRANCH"; then
    BRANCH="$LEGACY_BRANCH"
  fi
fi

orchestration_ensure_path_under "$WORKTREE_DIR" "$WORKTREE_ROOT"

unset ORCHESTRATION_METADATA_WORKTREE_PATH \
  ORCHESTRATION_METADATA_BRANCH \
  ORCHESTRATION_METADATA_PROMPT_PATH \
  ORCHESTRATION_METADATA_CONTEXT_PATH \
  ORCHESTRATION_METADATA_TMUX_SESSION
cleanup_targets="$(orchestration_session_cleanup_targets \
  --path "$SESSION_METADATA_FILE" \
  --config-path "$ORCHESTRATION_CONFIG_FILE" \
  --repo "$REPO" \
  --task-slug "$TASK_SLUG" \
  --agent "$AGENT" \
  --branch "$BRANCH" \
  --repo-path "$REPO_DIR" \
  --worktree-path "$WORKTREE_DIR" \
  --prompt-path "$PROMPT_FILE" \
  --context-path "$CONTEXT_PACK_FILE" \
  --tmux-session "$SESSION")" || exit $?
eval "$cleanup_targets"
: "${ORCHESTRATION_METADATA_WORKTREE_PATH:?missing cleanup metadata worktreePath}"
: "${ORCHESTRATION_METADATA_BRANCH:?missing cleanup metadata branch}"
: "${ORCHESTRATION_METADATA_PROMPT_PATH:?missing cleanup metadata promptPath}"
: "${ORCHESTRATION_METADATA_CONTEXT_PATH:?missing cleanup metadata contextPath}"
: "${ORCHESTRATION_METADATA_TMUX_SESSION:?missing cleanup metadata tmuxSession}"

WORKTREE_DIR="$ORCHESTRATION_METADATA_WORKTREE_PATH"
BRANCH="$ORCHESTRATION_METADATA_BRANCH"
PROMPT_FILE="$ORCHESTRATION_METADATA_PROMPT_PATH"
CONTEXT_PACK_FILE="$ORCHESTRATION_METADATA_CONTEXT_PATH"
SESSION="$ORCHESTRATION_METADATA_TMUX_SESSION"

orchestration_ensure_path_under "$WORKTREE_DIR" "$WORKTREE_ROOT"
orchestration_ensure_path_under "$PROMPT_FILE" "$PROMPT_ROOT_REAL"
orchestration_ensure_path_under "$CONTEXT_PACK_FILE" "$PROMPT_ROOT_REAL"
orchestration_ensure_path_under "$SESSION_METADATA_FILE" "$ORCHESTRATION_SESSION_ROOT"
orchestration_ensure_path_under "$RESUME_RECEIPT" "$ORCHESTRATION_SESSION_ROOT"
if [[ -e "$RESUME_RECEIPT" && ! -f "$RESUME_RECEIPT" ]]; then
  printf 'Error: refuses non-regular resume receipt: %s\n' "$RESUME_RECEIPT" >&2
  exit 76
fi

if [[ -d "$WORKTREE_DIR" ]]; then
  CURRENT_BRANCH="$(git -C "$WORKTREE_DIR" branch --show-current)"
  if [[ "$CURRENT_BRANCH" != "$BRANCH" ]]; then
    printf 'Error: worktree branch mismatch. expected=%s actual=%s\n' "$BRANCH" "$CURRENT_BRANCH" >&2
    exit 76
  fi

  if [[ -f "$REPO_DIR/AGENTS.md" && -f "$WORKTREE_DIR/AGENTS.md" ]] && \
    ! git -C "$WORKTREE_DIR" ls-files --error-unmatch AGENTS.md >/dev/null 2>&1 && \
    cmp -s "$REPO_DIR/AGENTS.md" "$WORKTREE_DIR/AGENTS.md"; then
    rm -f "$WORKTREE_DIR/AGENTS.md"
  fi

  DIRTY="$(git -C "$WORKTREE_DIR" status --porcelain)"
  if [[ -n "$DIRTY" && "$REFUSE_DIRTY_WORKTREE" == "true" && $FORCE -ne 1 ]]; then
    printf 'Error: worktree has local changes. Review or rerun with --force.\n' >&2
    printf '%s\n' "$DIRTY" >&2
    exit 75
  fi

  if [[ $FORCE -eq 1 || "$REFUSE_DIRTY_WORKTREE" == "false" ]]; then
    git -C "$REPO_DIR" worktree remove --force "$WORKTREE_DIR"
  else
    git -C "$REPO_DIR" worktree remove "$WORKTREE_DIR"
  fi
  printf 'Removed worktree: %s\n' "$WORKTREE_DIR"
else
  printf 'Worktree not found, skipping: %s\n' "$WORKTREE_DIR"
fi

if [[ "$KILL_SESSION" == "true" ]] && tmux has-session -t "$SESSION" 2>/dev/null; then
  tmux kill-session -t "$SESSION"
  printf 'Killed tmux session: %s\n' "$SESSION"
fi

if [[ "$REMOVE_BRANCH" == "true" ]]; then
  if ! orchestration_is_cleanup_branch_allowed "$BRANCH"; then
    printf 'Error: refusing to delete non-orchestration branch: %s\n' "$BRANCH" >&2
    exit 76
  fi

  if git -C "$REPO_DIR" show-ref --verify --quiet "refs/heads/$BRANCH"; then
    git -C "$REPO_DIR" branch -D "$BRANCH"
    printf 'Deleted branch: %s\n' "$BRANCH"
  else
    printf 'Branch not found, skipping: %s\n' "$BRANCH"
  fi
fi

if [[ "$REMOVE_PROMPTS" == "true" ]]; then
  for PROMPT_ARTIFACT in "$PROMPT_FILE" "$CONTEXT_PACK_FILE"; do
    orchestration_ensure_path_under "$PROMPT_ARTIFACT" "$PROMPT_ROOT_REAL"

    if [[ -L "$PROMPT_ARTIFACT" ]]; then
      printf 'Error: refusing to delete prompt symlink: %s\n' "$PROMPT_ARTIFACT" >&2
      exit 76
    fi

    if [[ -f "$PROMPT_ARTIFACT" ]]; then
      rm -f "$PROMPT_ARTIFACT"
      printf 'Deleted prompt artifact: %s\n' "$PROMPT_ARTIFACT"
    else
      printf 'Prompt artifact not found, skipping: %s\n' "$PROMPT_ARTIFACT"
    fi
  done
fi

if [[ -L "$SESSION_METADATA_FILE" ]]; then
  printf 'Error: refusing to delete session metadata symlink: %s\n' "$SESSION_METADATA_FILE" >&2
  exit 76
fi

if [[ -f "$SESSION_METADATA_FILE" ]]; then
  orchestration_ensure_path_under "$RESUME_RECEIPT" "$ORCHESTRATION_SESSION_ROOT"
  rm -f "$SESSION_METADATA_FILE"
  printf 'Deleted session metadata: %s\n' "$SESSION_METADATA_FILE"
  if [[ -f "$RESUME_RECEIPT" ]]; then
    rm -f "$RESUME_RECEIPT"
    printf 'Deleted resume receipt: %s\n' "$RESUME_RECEIPT"
  fi
else
  printf 'Session metadata not found, skipping: %s\n' "$SESSION_METADATA_FILE"
fi

printf '\nCleanup complete.\n'
printf 'Repo:    %s\n' "$REPO_DIR"
printf 'Session: %s\n' "$SESSION"
printf 'Branch:  %s\n' "$BRANCH"
printf 'Prompts: %s\n' "$([[ "$REMOVE_PROMPTS" == "true" ]] && printf deleted || printf preserved)"
