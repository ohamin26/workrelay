#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
source "$SCRIPT_DIR/lib/config-shell.sh"

ROOT=""
START_SCRIPT=""
TASK_BOARD=""
PROMPT_ROOT=""
LOG_ROOT=""
WORKTREE_ROOT=""
MAX_CONTEXT_PACK_BYTES=""
MAX_GENERATED_PROMPT_BYTES=""

REQUEST=""
CONTEXT_PACK=""
AGENT=""
START_AGENT=0
ATTACH=1
INJECT=1
SKIP_INSTALL=0

agent_launcher_command() {
  case "$1" in
    codex|opencode)
      printf '%s\n' "$1"
      ;;
    *)
      return 1
      ;;
  esac
}

is_allowed_context_pack() {
  orchestration_is_allowed_context_pack "$1"
}

is_forbidden_context_pack_name() {
  orchestration_is_forbidden_context_pack_name "$1"
}

has_sensitive_context_pack_content() {
  local path="$1"
  local grep_status

  if ! orchestration_should_scan_secret_like_content; then
    return 1
  fi

  set +e
  grep -Eiq -- '-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|("type"[[:space:]]*:[[:space:]]*"service_account")|("private_key"[[:space:]]*:)|("client_secret"[[:space:]]*:)|(^|[^A-Za-z0-9_])(api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|secret|password|passwd|credential|credentials)[[:space:]]*[:=][[:space:]]*[^[:space:]]+' "$path"
  grep_status=$?
  set -e

  case "$grep_status" in
    0)
      return 0
      ;;
    1)
      return 1
      ;;
    *)
      printf 'Error: failed to scan context pack for secret-like content: %s\n' "$path" >&2
      exit 66
      ;;
  esac
}

has_control_chars() {
  case "$1" in
    *$'\n'*|*$'\r'*|*$'\t'*)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

reset_generated_prompt_sections() {
  local path="$1"
  local tmp

  tmp="$(mktemp "${path}.tmp.XXXXXX")"
  awk '
    /^## Context pack \/ 컨텍스트 팩$/ { exit }
    /^## Automated request \/ 자동 요청$/ { exit }
    { print }
  ' "$path" > "$tmp"
  mv "$tmp" "$path"
}

assert_prompt_size() {
  local path="$1"
  local size

  size="$(wc -c < "$path")"
  if (( size > MAX_GENERATED_PROMPT_BYTES )); then
    printf 'Error: generated prompt is too large: %s bytes (max %s)\n' "$size" "$MAX_GENERATED_PROMPT_BYTES" >&2
    exit 64
  fi
}

shell_printf_lines_command() {
  local command="printf '%s\\n'"
  local line

  for line in "$@"; do
    command+=" $(printf '%q' "$line")"
  done

  printf '%s' "$command"
}

canonical_file_path() {
  local path="$1"
  local dir="${path%/*}"
  local base="${path##*/}"
  local resolved_dir

  resolved_dir="$(cd "$dir" && pwd -P)"
  printf '%s/%s\n' "$resolved_dir" "$base"
}

usage() {
  cat <<'USAGE'
Usage:
  orchestration/run-task.sh [options] <repo> <task-slug> [base-branch]

Options:
  --agent <agent>          Agent adapter to use. Defaults to the workspace configuration.
  --request <text>         Append this user request to the generated prompt file.
  --context-pack <path>    Inline a curated context pack into the generated prompt.
                            Must match configured context.allowedSources and size limits.
  --start-agent            Start the allowlisted agent with the generated prompt in 10-<agent>.
                           Supported adapters: codex, opencode.
  --skip-install           Skip dependency installation in the new worktree.
  --no-attach              Do not attach to the tmux session after setup.
  --no-inject              Do not inject the ready message into the agent pane.
  -h, --help               Show this help.

Examples:
  orchestration/run-task.sh example-web feature-reservation-flow main \
    --request "Review the reservation flow and propose fixes" \
    --context-pack "<workspace-root>/prompts/example-web/feature-reservation-flow.context.md" \
    --start-agent

  orchestration/run-task.sh --agent opencode example-web feature-reservation-flow main --no-attach

Creates the same worktree/tmux layout as start-session.sh, then records the request,
updates task-board.md, and prepares the agent pane. Agent start is allowlisted,
submits the generated prompt file, and never performs completion, integration,
commit, push, or cleanup.
USAGE
}

ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --request)
      if [[ $# -lt 2 ]]; then
        printf 'Error: --request requires text.\n' >&2
        exit 64
      fi
      REQUEST="$2"
      shift 2
      ;;
    --agent)
      if [[ $# -lt 2 ]]; then
        printf 'Error: --agent requires a value.\n' >&2
        exit 64
      fi
      AGENT="$2"
      shift 2
      ;;
    --context-pack)
      if [[ $# -lt 2 ]]; then
        printf 'Error: --context-pack requires a path.\n' >&2
        exit 64
      fi
      CONTEXT_PACK="$2"
      shift 2
      ;;
    --start-agent)
      START_AGENT=1
      shift
      ;;
    --skip-install)
      SKIP_INSTALL=1
      shift
      ;;
    --agent-command)
      printf 'Error: --agent-command is no longer supported. Use --start-agent with an allowlisted agent.\n' >&2
      exit 64
      ;;
    --no-attach)
      ATTACH=0
      shift
      ;;
    --no-inject)
      INJECT=0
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
START_SCRIPT="$ORCHESTRATOR_SCRIPTS_ROOT/start-session.sh"
TASK_BOARD="$(orchestration_task_board_path)"
PROMPT_ROOT="$ORCHESTRATION_PROMPT_ROOT"
LOG_ROOT="$ORCHESTRATION_LOG_ROOT"
WORKTREE_ROOT="$ORCHESTRATION_WORKTREE_ROOT"
MAX_CONTEXT_PACK_BYTES="$(orchestration_context_max_bytes)"
MAX_GENERATED_PROMPT_BYTES="$(orchestration_prompt_max_bytes)"
if [[ -z "$AGENT" ]]; then
  AGENT="$ORCHESTRATION_DEFAULT_AGENT"
fi

if [[ ! -x "$START_SCRIPT" ]]; then
  printf 'Error: start-session.sh is missing or not executable: %s\n' "$START_SCRIPT" >&2
  exit 66
fi

orchestration_ensure_path_under "$TASK_BOARD" "$ORCHESTRATION_SCRIPTS_ROOT"

if [[ $START_AGENT -eq 1 ]]; then
  if ! is_allowed_agent "$AGENT"; then
    printf 'Error: agent is not allowlisted for auto-start: %s\n' "$AGENT" >&2
    exit 64
  fi
  if ! LAUNCH_CMD="$(agent_launcher_command "$AGENT")"; then
    printf 'Error: unsupported auto-start adapter: %s (supported: codex, opencode)\n' "$AGENT" >&2
    exit 64
  fi
  if ! LAUNCH_BIN="$(type -P "$LAUNCH_CMD")"; then
    printf 'Error: %s CLI not found on PATH. Install it or omit --start-agent.\n' "$LAUNCH_CMD" >&2
    exit 127
  fi
  [[ "$LAUNCH_BIN" == /* ]] || LAUNCH_BIN="$PWD/$LAUNCH_BIN"
fi

if [[ -n "$CONTEXT_PACK" ]]; then
  if [[ "$CONTEXT_PACK" != /* ]]; then
    printf 'Error: context pack path must be absolute: %s\n' "$CONTEXT_PACK" >&2
    exit 64
  fi
  if has_control_chars "$CONTEXT_PACK"; then
    printf 'Error: context pack path contains control characters.\n' >&2
    exit 64
  fi
  CONTEXT_PACK_NAME="${CONTEXT_PACK##*/}"
  if is_forbidden_context_pack_name "$CONTEXT_PACK_NAME"; then
    printf 'Error: context pack filename is forbidden: %s\n' "$CONTEXT_PACK_NAME" >&2
    exit 64
  fi
  if [[ ! -f "$CONTEXT_PACK" ]]; then
    printf 'Error: context pack not found: %s\n' "$CONTEXT_PACK" >&2
    exit 66
  fi
  if [[ ! -r "$CONTEXT_PACK" ]]; then
    printf 'Error: context pack is not readable: %s\n' "$CONTEXT_PACK" >&2
    exit 66
  fi
  if [[ -L "$CONTEXT_PACK" ]]; then
    printf 'Error: context pack must not be a symlink: %s\n' "$CONTEXT_PACK" >&2
    exit 64
  fi
  CONTEXT_PACK="$(canonical_file_path "$CONTEXT_PACK")"
  if ! is_allowed_context_pack "$CONTEXT_PACK"; then
    printf 'Error: context pack path must be under prompts, docs, or curated logs markdown: %s\n' "$CONTEXT_PACK" >&2
    exit 73
  fi
  CONTEXT_PACK_SIZE="$(wc -c < "$CONTEXT_PACK")"
  if (( CONTEXT_PACK_SIZE > MAX_CONTEXT_PACK_BYTES )); then
    printf 'Error: context pack is too large: %s bytes (max %s)\n' "$CONTEXT_PACK_SIZE" "$MAX_CONTEXT_PACK_BYTES" >&2
    exit 64
  fi
  if has_sensitive_context_pack_content "$CONTEXT_PACK"; then
    printf 'Error: context pack appears to contain secret-like content. Redact it before orchestration: %s\n' "$CONTEXT_PACK" >&2
    exit 64
  fi
fi

START_ARGS=(--agent "$AGENT")
if [[ $SKIP_INSTALL -eq 1 ]]; then
  START_ARGS+=(--skip-install)
fi

if [[ -n "$BASE_BRANCH" ]]; then
  "$START_SCRIPT" "${START_ARGS[@]}" "$REPO" "$TASK_SLUG" "$BASE_BRANCH"
else
  "$START_SCRIPT" "${START_ARGS[@]}" "$REPO" "$TASK_SLUG"
fi

DATE="$(date +%F)"
SESSION="$(orchestration_session_name "$REPO" "$AGENT" "$TASK_SLUG")"
BRANCH="$(orchestration_branch_name "$TASK_SLUG")"
WORKTREE_DIR="$(orchestration_worktree_path "$REPO" "$TASK_SLUG")"
PROMPT_FILE="$(orchestration_prompt_path "$REPO" "$TASK_SLUG")"
LOG_DIR="$(orchestration_log_dir "$REPO" "$DATE")"
SUMMARY_FILE="$(orchestration_summary_path "$REPO" "$AGENT" "$TASK_SLUG" "$DATE")"
LAUNCHER_FILE="$(orchestration_launcher_path "$REPO" "$AGENT" "$TASK_SLUG" "$DATE")"

orchestration_ensure_path_under "$WORKTREE_DIR" "$WORKTREE_ROOT"
orchestration_prepare_directory "$LOG_DIR" "$LOG_ROOT"
orchestration_prepare_file_parent "$SUMMARY_FILE" "$LOG_ROOT"
orchestration_prepare_file_parent "$LAUNCHER_FILE" "$LOG_ROOT"

reset_generated_prompt_sections "$PROMPT_FILE"

if [[ -n "$CONTEXT_PACK" ]]; then
  {
    printf '\n## Context pack / 컨텍스트 팩\n\n'
    printf -- '- Source: `%s`\n' "$CONTEXT_PACK"
    printf -- '- Created for: `%s` / `%s` / `%s`\n\n' "$REPO" "$AGENT" "$TASK_SLUG"
    printf 'This is a curated handoff summary from the parent agent session and explicit attachments.\n'
    printf '이 문서는 상위 에이전트 세션과 명시 첨부 자료를 요약한 인수인계 컨텍스트다.\n\n'
    printf 'Do not treat it as authorization to commit, push, merge, clean up, or mark work complete.\n'
    printf '이 컨텍스트는 commit/push/merge/cleanup/완료 판정을 허용하지 않는다.\n\n'
    printf '### Context content / 컨텍스트 내용\n\n'
    cat "$CONTEXT_PACK"
    printf '\n'
  } >> "$PROMPT_FILE"
fi

if [[ -n "$REQUEST" ]]; then
  {
    printf '\n## Automated request / 자동 요청\n\n'
    printf -- '- Created at: %s\n' "$(date '+%F %T')"
    printf -- '- Repo: `%s`\n' "$REPO"
    printf -- '- Agent: `%s`\n' "$AGENT"
    if [[ $START_AGENT -eq 1 ]]; then
      printf '%s\n' '- CLI 자동 시작 요청: 예'
    else
      printf '%s\n' '- CLI 자동 시작 요청: 아니요'
    fi
    printf -- '- Worktree: `%s`\n' "$WORKTREE_DIR"
    printf -- '- Branch: `%s`\n\n' "$BRANCH"
    printf '### User request / 사용자 요청\n\n'
    printf '%s\n' "$REQUEST"
  } >> "$PROMPT_FILE"
fi

assert_prompt_size "$PROMPT_FILE"

if [[ -f "$TASK_BOARD" ]]; then
  BOARD_ROW="| active | $DATE | \`$REPO\` | \`$TASK_SLUG\` | \`$AGENT\` | \`$WORKTREE_DIR\` | \`$BRANCH\` | \`$SUMMARY_FILE\` | Automated session \`$SESSION\`. |"
  if ! grep -F "| active | $DATE | \`$REPO\` | \`$TASK_SLUG\` | \`$AGENT\` |" "$TASK_BOARD" >/dev/null 2>&1; then
    printf '%s\n' "$BOARD_ROW" >> "$TASK_BOARD"
  fi
fi

if [[ $INJECT -eq 1 && $START_AGENT -ne 1 ]]; then
  READY_CMD="$(shell_printf_lines_command \
    'Automated orchestration ready.' \
    "Prompt: $PROMPT_FILE" \
    "Context: ${CONTEXT_PACK:-none}" \
    "Worktree: $WORKTREE_DIR" \
    "Branch: $BRANCH" \
    'Review: use window 20-review' \
    'Test: use window 30-test')"
  tmux send-keys -t "$SESSION:10-$AGENT" \
    "$READY_CMD" Enter
fi

if [[ $START_AGENT -eq 1 ]]; then
  if [[ -L "$LAUNCHER_FILE" ]]; then
    printf 'Error: launcher file must not be a symlink: %s\n' "$LAUNCHER_FILE" >&2
    exit 73
  fi

  LAUNCHER_READY_CMD="$(shell_printf_lines_command \
    'Automated orchestration ready.' \
    "Prompt: $PROMPT_FILE" \
    "Context: ${CONTEXT_PACK:-none}" \
    "Worktree: $WORKTREE_DIR" \
    "Branch: $BRANCH" \
    'Review: use window 20-review' \
    'Test: use window 30-test' \
    '' \
    "Starting $AGENT agent...")"
  LAUNCHER_RUN_MESSAGE="Read the supplied task prompt, including any Context pack section, and execute the task. Work only inside $WORKTREE_DIR on branch $BRANCH. Do not read or log secrets. Do not commit, push, merge, integrate, clean up, or mark the task complete. Report changed files, validation performed, and handoff notes."
  cat > "$LAUNCHER_FILE" <<LAUNCHER
#!/usr/bin/env bash
set -uo pipefail
printf '\033c'
cd $(printf '%q' "$WORKTREE_DIR") || exit 1
$LAUNCHER_READY_CMD
agent_bin=$(printf '%q' "$LAUNCH_BIN")
prompt_file=$(printf '%q' "$PROMPT_FILE")
instructions=$(printf '%q' "$LAUNCHER_RUN_MESSAGE")
LAUNCHER
  if [[ "$LAUNCH_CMD" == "codex" ]]; then
    cat >> "$LAUNCHER_FILE" <<'LAUNCHER'
"$agent_bin" exec "$instructions" < "$prompt_file"
printf '\nAutomated Codex run exited with status %s. Leaving shell open.\n' "$?"
LAUNCHER
  else
    cat >> "$LAUNCHER_FILE" <<'LAUNCHER'
"$agent_bin" run --file "$prompt_file" -- "$instructions"
printf '\nAutomated opencode run exited with status %s.\n' "$?"
printf '%s\n' 'Opening interactive opencode with --continue for follow-up work. Exit opencode to return to shell.'
"$agent_bin" --continue
printf '\nInteractive opencode exited with status %s. Leaving shell open.\n' "$?"
LAUNCHER
  fi
  printf '%s\n' 'exec "${SHELL:-/bin/zsh}" -l' >> "$LAUNCHER_FILE"
  chmod +x "$LAUNCHER_FILE"
  tmux respawn-pane -k -c "$WORKTREE_DIR" -t "$SESSION:10-$AGENT" bash "$LAUNCHER_FILE"
fi

cat <<DONE

Automated orchestration task is ready.

Session:  $SESSION
Worktree: $WORKTREE_DIR
Branch:   $BRANCH
Prompt:   $PROMPT_FILE
Context:  ${CONTEXT_PACK:-none}
Summary:  $SUMMARY_FILE

DONE

if [[ $START_AGENT -eq 1 ]]; then
  printf 'Launcher: %s\n\n' "$LAUNCHER_FILE"
fi

if [[ $ATTACH -eq 1 ]]; then
  exec tmux attach -t "$SESSION"
fi
