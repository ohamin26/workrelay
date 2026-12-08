#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
source "$SCRIPT_DIR/lib/config-shell.sh"

DRY_RUN=0
AGENT=""
INTAKE=""
CRITERION=""
EVIDENCE_RUN=""

usage() {
  cat <<'USAGE'
Usage:
  orchestration/validate-session.sh [options] <repo> <task-slug>

Options:
  --agent <agent>  Agent adapter name. Defaults to opencode.
  --dry-run     Print and record planned validation commands without running them.
  --intake <receipt> --criterion <id> --evidence-run <id>
                Save private evidence for one frozen, configured command.
                All three options and a clean worktree are required; no dry-run.
  -h, --help    Show this help.

Examples:
orchestration/validate-session.sh example-web feature-reservation-flow
orchestration/validate-session.sh --dry-run example-web feature-reservation-flow
orchestration/validate-session.sh --agent opencode example-web feature-reservation-flow

This runs repo-specific validation inside the agent worktree and writes a summary.
It does not decide completion, integrate changes, commit, push, or clean up.
USAGE
}

ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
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
    --intake|--criterion|--evidence-run)
      if [[ $# -lt 2 || -z "$2" || "$2" == --* ]]; then
        printf 'Error: %s requires a value.\n' "$1" >&2
        exit 64
      fi
      case "$1" in
        --intake) VAR=INTAKE ;;
        --criterion) VAR=CRITERION ;;
        --evidence-run) VAR=EVIDENCE_RUN ;;
      esac
      if [[ -n "${!VAR}" ]]; then
        printf 'Error: repeated option: %s\n' "$1" >&2
        exit 64
      fi
      printf -v "$VAR" '%s' "$2"
      shift 2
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
if [[ -n "$INTAKE$CRITERION$EVIDENCE_RUN" ]]; then
  if [[ -z "$INTAKE" || -z "$CRITERION" || -z "$EVIDENCE_RUN" || $DRY_RUN -eq 1 ]]; then
    printf 'Error: runner evidence requires --intake, --criterion and --evidence-run without --dry-run.\n' >&2
    exit 64
  fi
fi

load_orchestration_config
ROOT="$ORCHESTRATION_ROOT"
WORKTREE_ROOT="$ORCHESTRATION_WORKTREE_ROOT"
LOG_ROOT="$ORCHESTRATION_LOG_ROOT"
if [[ -z "$AGENT" ]]; then
  AGENT="$ORCHESTRATION_DEFAULT_AGENT"
fi

if ! is_known_repo "$REPO"; then
  printf 'Error: unknown repo: %s\n' "$REPO" >&2
  exit 64
fi

orchestration_require_safe_slug agent "$AGENT"
orchestration_require_safe_slug task "$TASK_SLUG"

DATE="$(date +%F)"
WORKTREE_DIR="$(orchestration_worktree_path "$REPO" "$TASK_SLUG")"
BRANCH="$(orchestration_branch_name "$TASK_SLUG")"
LEGACY_WORKTREE_DIR="$(orchestration_legacy_worktree_path "$REPO" "$AGENT" "$TASK_SLUG")"
LEGACY_BRANCH="$(orchestration_legacy_branch_name "$AGENT" "$TASK_SLUG")"
LOG_DIR="$(orchestration_log_dir "$REPO" "$DATE")"
SUMMARY_FILE="$(orchestration_validation_summary_path "$REPO" "$AGENT" "$TASK_SLUG" "$DATE")"
OUTPUT_DIR="$(orchestration_validation_output_dir "$REPO" "$AGENT" "$TASK_SLUG" "$DATE")"
SESSION_METADATA_FILE="$(orchestration_session_metadata_path "$REPO" "$AGENT" "$TASK_SLUG")"
VALIDATION_COMMANDS=""

if [[ ! -d "$WORKTREE_DIR" && -d "$LEGACY_WORKTREE_DIR" ]]; then
  WORKTREE_DIR="$LEGACY_WORKTREE_DIR"
  BRANCH="$LEGACY_BRANCH"
fi

orchestration_ensure_path_under "$WORKTREE_DIR" "$WORKTREE_ROOT"
orchestration_ensure_path_under "$LOG_DIR" "$LOG_ROOT"
orchestration_ensure_path_under "$SESSION_METADATA_FILE" "$ORCHESTRATION_SESSION_ROOT"

if [[ ! -d "$WORKTREE_DIR" ]]; then
  printf 'Error: worktree not found: %s\n' "$WORKTREE_DIR" >&2
  exit 66
fi

CURRENT_BRANCH="$(git -C "$WORKTREE_DIR" branch --show-current)"
if [[ "$CURRENT_BRANCH" != "$BRANCH" ]]; then
  printf 'Error: worktree branch mismatch. expected=%s actual=%s\n' "$BRANCH" "$CURRENT_BRANCH" >&2
  exit 76
fi

orchestration_validate_session_metadata \
  --path "$SESSION_METADATA_FILE" \
  --config-path "$ORCHESTRATION_CONFIG_FILE" \
  --repo "$REPO" \
  --task-slug "$TASK_SLUG" \
  --agent "$AGENT" \
  --branch "$BRANCH" \
  --repo-path "$(orchestration_repo_path "$REPO")" \
  --worktree-path "$WORKTREE_DIR" \
  --prompt-path "$(orchestration_prompt_path "$REPO" "$TASK_SLUG")" \
  --context-path "$(orchestration_context_path "$REPO" "$TASK_SLUG")" \
  --tmux-session "$(orchestration_session_name "$REPO" "$AGENT" "$TASK_SLUG")"

EVIDENCE_INDEX=0
if [[ -n "$INTAKE" ]]; then
  # Preserve configured command boundaries until the helper verifies the match.
  CONFIGURED_COMMANDS="$(orchestration_config_json_query 'JSON.generate(config.fetch("repos").fetch(ARGV.fetch(0)).fetch("validate").map { |item| item.fetch("command") })' "$REPO")"
  EVIDENCE_HELPER="$SCRIPT_DIR/lib/runner-evidence.rb"
  EVIDENCE_ARGS=("$INTAKE" "$TASK_SLUG" "$WORKTREE_DIR" "$BRANCH" "$CRITERION" "$EVIDENCE_RUN")
  EVIDENCE_PLAN="$(ruby "$EVIDENCE_HELPER" prepare "${EVIDENCE_ARGS[@]}" <<< "$CONFIGURED_COMMANDS")"
  IFS=' ' read -r EVIDENCE_HEAD EVIDENCE_PLAN_SHA EVIDENCE_INTAKE_SHA EVIDENCE_INDEX <<< "${EVIDENCE_PLAN%%$'\n'*}"
  VALIDATION_COMMANDS="${EVIDENCE_PLAN#*$'\n'}"
  EVIDENCE_LOG="$(umask 077; mktemp "${TMPDIR:-/tmp}/workrelay-runner.XXXXXXXX")"
  trap 'rm -f -- "$EVIDENCE_LOG"' EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
elif ! VALIDATION_COMMANDS="$(orchestration_repo_validation_commands "$REPO")"; then
  printf 'Error: failed to load validation commands for repo: %s\n' "$REPO" >&2
  exit 78
fi

orchestration_prepare_directory "$LOG_DIR" "$LOG_ROOT"
orchestration_prepare_directory "$OUTPUT_DIR" "$LOG_ROOT"
orchestration_prepare_file_parent "$SUMMARY_FILE" "$LOG_ROOT"

safe_name() {
  printf '%s' "$1" | tr -c 'A-Za-z0-9._-' '_'
}

STATUS=0
COMMAND_INDEX=0
EVIDENCE_EXIT=""

{
  printf '# Validation summary / 검증 요약\n\n'
  printf -- '- Date: %s\n' "$(date '+%F %T')"
  printf -- '- Repo: `%s`\n' "$REPO"
  printf -- '- Agent: `%s`\n' "$AGENT"
  printf -- '- Task: `%s`\n' "$TASK_SLUG"
  printf -- '- Worktree: `%s`\n' "$WORKTREE_DIR"
  printf -- '- Branch: `%s`\n' "$BRANCH"
  printf -- '- Mode: `%s`\n\n' "$([[ $DRY_RUN -eq 1 ]] && printf 'dry-run' || printf 'run')"
  printf '## Commands / 명령\n\n'
} > "$SUMMARY_FILE"

while IFS= read -r CMD; do
  COMMAND_INDEX=$((COMMAND_INDEX + 1))
  [[ -n "$CMD" ]] || continue
  printf -- '- `%s`\n' "$CMD" >> "$SUMMARY_FILE"

  if [[ $DRY_RUN -eq 1 ]]; then
    continue
  fi

  if [[ $COMMAND_INDEX -eq $EVIDENCE_INDEX ]]; then
    ruby "$EVIDENCE_HELPER" check "$WORKTREE_DIR" "$BRANCH" "$EVIDENCE_HEAD"
    OUT_FILE="$EVIDENCE_LOG"
  else
    OUT_FILE="$OUTPUT_DIR/$(safe_name "$CMD").log"
    orchestration_prepare_file_parent "$OUT_FILE" "$LOG_ROOT"
  fi
  STARTED_AT="$(date '+%F %T')"
  set +e
  if [[ -n "$INTAKE" ]]; then
    # A login profile can change directory; select the worktree again after startup.
    # CMD comes from the existing operator config, not the intake or frozen plan.
    (cd "$WORKTREE_DIR" && bash -lc '
      builtin cd -- "$1" || exit
      _workrelay_validation_command="$2"
      shift 2
      builtin eval "$_workrelay_validation_command"
    ' bash "$WORKTREE_DIR" "$CMD") </dev/null >"$OUT_FILE" 2>&1
    EXIT_CODE=$?
  else
    (cd "$WORKTREE_DIR" && bash -lc "$CMD") >"$OUT_FILE" 2>&1
    EXIT_CODE=$?
  fi
  set -e

  if [[ $COMMAND_INDEX -eq $EVIDENCE_INDEX ]]; then
    ruby "$EVIDENCE_HELPER" check "$WORKTREE_DIR" "$BRANCH" "$EVIDENCE_HEAD"
    EVIDENCE_COMMAND="$CMD"
    EVIDENCE_EXIT="$EXIT_CODE"
    OUT_FILE='Private runner evidence (if recorded)'
  fi

  {
    printf '\n### `%s`\n\n' "$CMD"
    printf -- '- Started: %s\n' "$STARTED_AT"
    printf -- '- Exit code: %s\n' "$EXIT_CODE"
    printf -- '- Output: `%s`\n' "$OUT_FILE"
  } >> "$SUMMARY_FILE"

  if [[ $EXIT_CODE -ne 0 ]]; then
    STATUS=1
  fi
done <<< "$VALIDATION_COMMANDS"

{
  printf '\n## Human decision required / 사용자 판단 필요\n\n'
  printf 'This validation summary does not mark the task complete and does not integrate changes.\n'
  printf '이 검증 요약은 작업 완료 판정이나 통합을 수행하지 않는다.\n\n'
  printf 'Review diff, validation output, and handoff notes before choosing patch, cherry-pick, squash, merge, or discard.\n'
  printf 'diff, 검증 출력, handoff를 확인한 뒤 patch/cherry-pick/squash/merge/discard 중 하나를 선택한다.\n'
} >> "$SUMMARY_FILE"

if [[ -n "$INTAKE" ]]; then
  if [[ -z "$EVIDENCE_EXIT" ]]; then
    printf 'Error: configured evidence command did not run.\n' >&2
    exit 76
  fi
  if [[ $STATUS -ne 0 && $EVIDENCE_EXIT -eq 0 ]]; then
    printf 'Runner evidence not recorded: another configured validation command failed.\n' >&2
  else
    ruby "$EVIDENCE_HELPER" record "${EVIDENCE_ARGS[@]}" "$EVIDENCE_HEAD" "$EVIDENCE_PLAN_SHA" \
      "$EVIDENCE_INTAKE_SHA" "$EVIDENCE_COMMAND" "$EVIDENCE_EXIT" "$EVIDENCE_LOG"
  fi
  printf 'Validation status: %s\n' "$STATUS"
  exit "$STATUS"
fi

cat <<DONE
Validation summary written.

Summary: $SUMMARY_FILE
Output:  $OUTPUT_DIR
Status:  $STATUS
DONE

exit "$STATUS"
