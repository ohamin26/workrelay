#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
source "$SCRIPT_DIR/lib/config-shell.sh"

usage() {
  cat <<'USAGE'
Usage:
  orchestrator resume-session [--agent AGENT] --target OWNER/REPO
    [--verified-head SHA] [--open-pr --title TITLE --body-file FILE] <repo> <task-slug>

Inspect an existing worktree and reconcile its pull request with GitHub.
By default only reads GitHub. --open-pr explicitly allows opening a PR for
an already-pushed and verified SHA. Never commits, pushes, merges, or starts an agent.
USAGE
}

fail() {
  local code="$1"
  shift
  printf 'Error: %s\n' "$*" >&2
  exit "$code"
}

AGENT=""
TARGET=""
VERIFIED_HEAD=""
OPEN_PR=0
TITLE=""
BODY_FILE=""
ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --agent|--target|--verified-head|--title|--body-file)
      [[ $# -ge 2 && -n "$2" ]] || fail 64 "$1 requires a value."
      case "$1" in
        --agent) AGENT="$2" ;;
        --target) TARGET="$2" ;;
        --verified-head) VERIFIED_HEAD="$2" ;;
        --title) TITLE="$2" ;;
        --body-file) BODY_FILE="$2" ;;
      esac
      shift 2
      ;;
    --open-pr)
      OPEN_PR=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --*)
      fail 64 "unknown option: $1"
      ;;
    *)
      ARGS+=("$1")
      shift
      ;;
  esac
done

if [[ ${#ARGS[@]} -ne 2 || ! "$TARGET" =~ ^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+$ ||
      "${TARGET#*/}" == "." || "${TARGET#*/}" == ".." ]]; then
  usage >&2
  exit 64
fi
if [[ -n "$VERIFIED_HEAD" && ! "$VERIFIED_HEAD" =~ ^[a-f0-9]{40}$ ]]; then
  fail 64 "--verified-head must be a full GitHub commit SHA."
fi
if [[ $OPEN_PR -eq 1 ]]; then
  [[ -n "$VERIFIED_HEAD" && -n "$TITLE" && -n "$BODY_FILE" ]] ||
    fail 64 "--open-pr requires --verified-head, --title, and --body-file."
elif [[ -n "$TITLE" || -n "$BODY_FILE" ]]; then
  fail 64 "--title and --body-file require --open-pr."
fi

REPO="${ARGS[0]}"
TASK_SLUG="${ARGS[1]}"
load_orchestration_config
AGENT="${AGENT:-$ORCHESTRATION_DEFAULT_AGENT}"

is_known_repo "$REPO" || fail 64 "unknown repo: $REPO"
orchestration_require_safe_slug agent "$AGENT"
orchestration_require_safe_slug task "$TASK_SLUG"

REPO_DIR="$(orchestration_repo_path "$REPO")"
WORKTREE_DIR="$(orchestration_worktree_path "$REPO" "$TASK_SLUG")"
BRANCH="$(orchestration_branch_name "$TASK_SLUG")"
LEGACY_WORKTREE_DIR="$(orchestration_legacy_worktree_path "$REPO" "$AGENT" "$TASK_SLUG")"
SESSION_METADATA_FILE="$(orchestration_session_metadata_path "$REPO" "$AGENT" "$TASK_SLUG")"
RECEIPT="$SESSION_METADATA_FILE.resume"

if [[ ! -d "$WORKTREE_DIR" && -d "$LEGACY_WORKTREE_DIR" ]]; then
  WORKTREE_DIR="$LEGACY_WORKTREE_DIR"
  BRANCH="$(orchestration_legacy_branch_name "$AGENT" "$TASK_SLUG")"
fi

orchestration_ensure_path_under "$WORKTREE_DIR" "$ORCHESTRATION_WORKTREE_ROOT"
orchestration_ensure_path_under "$SESSION_METADATA_FILE" "$ORCHESTRATION_SESSION_ROOT"
orchestration_ensure_path_under "$RECEIPT" "$ORCHESTRATION_SESSION_ROOT"
[[ ! -e "$RECEIPT" || -f "$RECEIPT" ]] || fail 76 "resume receipt must be a regular file: $RECEIPT"
[[ -f "$SESSION_METADATA_FILE" ]] ||
  fail 66 "session metadata not found: $SESSION_METADATA_FILE. Confirm the repo, task, and recorded agent."
[[ -d "$WORKTREE_DIR" && -f "$WORKTREE_DIR/.git" && ! -L "$WORKTREE_DIR/.git" ]] ||
  fail 66 "registered linked worktree not found: $WORKTREE_DIR. Recover the original worktree before resuming."

orchestration_validate_session_metadata \
  --path "$SESSION_METADATA_FILE" \
  --config-path "$ORCHESTRATION_CONFIG_FILE" \
  --repo "$REPO" --task-slug "$TASK_SLUG" --agent "$AGENT" --branch "$BRANCH" \
  --repo-path "$REPO_DIR" --worktree-path "$WORKTREE_DIR" \
  --prompt-path "$(orchestration_prompt_path "$REPO" "$TASK_SLUG")" \
  --context-path "$(orchestration_context_path "$REPO" "$TASK_SLUG")" \
  --tmux-session "$(orchestration_session_name "$REPO" "$AGENT" "$TASK_SLUG")"

BASE="$(orchestration_session_metadata_field --path "$SESSION_METADATA_FILE" --key baseBranch)"
session_identity() {
  ruby -rdigest -e '
    File.open(ARGV.fetch(0), "rb") do |f|
      stat = f.stat
      puts Digest::SHA256.hexdigest([stat.dev, stat.ino, stat.ctime.to_i, stat.ctime.nsec, f.read].join("\0"))
    end
  ' "$SESSION_METADATA_FILE"
}
SESSION_ID="$(session_identity)"

# Git reports the actual paths and checked-out branch independently of the registry.
# Its repository-local environment settings would otherwise override -C.
GIT_LOCAL_VARS="$(git rev-parse --local-env-vars)"
for name in $GIT_LOCAL_VARS; do
  unset "$name"
done
REPO_REAL="$(cd "$REPO_DIR" && pwd -P)"
WORKTREE_REAL="$(cd "$WORKTREE_DIR" && pwd -P)"
[[ "$(git -C "$REPO_REAL" rev-parse --show-toplevel)" == "$REPO_REAL" ]] ||
  fail 76 "configured repository path is not a Git root."
[[ "$(git -C "$WORKTREE_REAL" rev-parse --show-toplevel)" == "$WORKTREE_REAL" ]] ||
  fail 76 "registered path is not the worktree root."
REPO_COMMON="$(git -C "$REPO_REAL" rev-parse --path-format=absolute --git-common-dir)"
WORKTREE_COMMON="$(git -C "$WORKTREE_REAL" rev-parse --path-format=absolute --git-common-dir)"
[[ "$REPO_COMMON" == "$WORKTREE_COMMON" ]] ||
  fail 76 "registered worktree belongs to a different Git repository."
[[ "$(git -C "$WORKTREE_REAL" symbolic-ref -q HEAD)" == "refs/heads/$BRANCH" ]] ||
  fail 76 "registered worktree is not on branch $BRANCH."
git -C "$REPO_REAL" worktree list --porcelain -z |
  ruby -e '
    path, branch = ARGV
    entries = STDIN.read.split("\0\0").map { |row| row.split("\0") }
    expected = ["worktree #{path}", "branch refs/heads/#{branch}"]
    abort "Error: worktree is not registered to the configured Git repository and branch." unless
      entries.any? { |row| (expected - row).empty? && row.none? { |field| field.start_with?("prunable ") } }
  ' "$WORKTREE_REAL" "$BRANCH"
LOCAL_HEAD="$(git -C "$WORKTREE_REAL" rev-parse --verify 'HEAD^{commit}')"

# A prior SHA helps detect staleness on inspection, but cannot authorize publication.
if [[ $OPEN_PR -eq 0 && -z "$VERIFIED_HEAD" && -f "$RECEIPT" ]]; then
  VERIFIED_HEAD="$(ruby -rjson -e '
    path, target, base, identity = ARGV
    begin
      receipt = JSON.parse(File.read(path))
      if receipt.is_a?(Hash) && receipt.values_at("target", "baseBranch", "sessionIdentity") == [target, base, identity]
        sha = receipt["verifiedHead"]
        puts sha if sha.is_a?(String) && sha.match?(/\A[a-f0-9]{40}\z/)
      end
    rescue JSON::ParserError
      # A malformed observation is not authority; re-read GitHub without it.
    end
  ' "$RECEIPT" "$TARGET" "$BASE" "$SESSION_ID")"
fi

OPTIONS=(--target "$TARGET" --base "$BASE" --head "$BRANCH" --local-head "$LOCAL_HEAD"
  --task "$TASK_SLUG" --worktree "$WORKTREE_REAL")
if [[ -n "$VERIFIED_HEAD" ]]; then
  OPTIONS+=(--verified-head "$VERIFIED_HEAD")
fi
if [[ $OPEN_PR -eq 1 ]]; then
  OPTIONS+=(--open-pr --title "$TITLE" --body-file "$BODY_FILE")
fi
RESULT=0
OUTPUT="$(ruby "$SCRIPT_DIR/lib/resume-pr.rb" "${OPTIONS[@]}")" || RESULT=$?

# Persist an observation without introducing a second *.json session-registry record.
# Atomic rename replaces the regular file, never follows a target symlink.
orchestration_ensure_path_under "$RECEIPT" "$ORCHESTRATION_SESSION_ROOT"
orchestration_ensure_path_under "$SESSION_METADATA_FILE" "$ORCHESTRATION_SESSION_ROOT"
[[ -f "$SESSION_METADATA_FILE" && "$(session_identity)" == "$SESSION_ID" ]] ||
  fail 76 "session changed during resume; identify the existing PR before trying again."
printf '%s\n' "$OUTPUT" | ruby -rjson -rtempfile -rtime -e '
  path, target, base, identity, task, branch, worktree, local_head = ARGV
  begin
    data = JSON.parse(STDIN.read)
    unless data.is_a?(Hash) && data["status"].is_a?(String) &&
        data.values_at("task", "branch", "worktree") == [task, branch, worktree] &&
        data["localHead"].is_a?(String) && data["localHead"].match?(/\A[a-f0-9]{40}\z/) &&
        (data["localHead"] == local_head || %w[head_changed blocked].include?(data["status"]))
      abort "Error: invalid resume result; no receipt was written."
    end
    if File.symlink?(path) || (File.exist?(path) && !File.file?(path))
      abort "Error: refusing non-regular resume receipt."
    end
    Tempfile.create([".resume-", ".tmp"], File.dirname(path)) do |file|
      file.chmod(0600)
      file.puts JSON.pretty_generate(data.merge("target" => target, "baseBranch" => base,
        "sessionIdentity" => identity, "observedAt" => Time.now.utc.iso8601))
      file.close
      File.rename(file.path, path)
    end
  rescue JSON::ParserError, SystemCallError
    abort "Error: resume result could not be recorded; run resume-session to rediscover the remote state."
  end
' "$RECEIPT" "$TARGET" "$BASE" "$SESSION_ID" "$TASK_SLUG" "$BRANCH" "$WORKTREE_REAL" "$LOCAL_HEAD"

printf '%s\n' "$OUTPUT"
exit "$RESULT"
