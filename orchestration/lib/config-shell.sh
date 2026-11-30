#!/usr/bin/env bash

if [[ -n "${ORCHESTRATION_CONFIG_SHELL_LOADED:-}" ]]; then
  return 0
fi
ORCHESTRATION_CONFIG_SHELL_LOADED=1

orchestration_config_shell_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
source "$orchestration_config_shell_dir/policy-shell.sh"
ORCHESTRATOR_SCRIPTS_ROOT="$(cd "$orchestration_config_shell_dir/.." && pwd -P)"
ORCHESTRATOR_ROOT="$(cd "$ORCHESTRATOR_SCRIPTS_ROOT/.." && pwd -P)"
ORCHESTRATION_CONFIG_LOADER="$orchestration_config_shell_dir/config-loader.rb"
ORCHESTRATION_PATH_POLICY="$orchestration_config_shell_dir/path-policy.rb"
ORCHESTRATION_SESSION_REGISTRY="$orchestration_config_shell_dir/session-registry.rb"

orchestration_find_config() {
  local dir
  dir="$(cd "${1:-$PWD}" && pwd -P)" || return 1

  while true; do
    if [[ -f "$dir/orchestration.config.yml" ]]; then
      printf '%s\n' "$dir/orchestration.config.yml"
      return 0
    fi

    if [[ "$dir" == "/" ]]; then
      return 1
    fi

    dir="$(dirname "$dir")"
  done
}

if [[ -n "${ORCHESTRATION_CONFIG:-}" ]]; then
  ORCHESTRATION_CONFIG_FILE="$ORCHESTRATION_CONFIG"
else
  ORCHESTRATION_CONFIG_FILE="$(orchestration_find_config "$PWD" 2>/dev/null || printf '%s/orchestration.config.yml\n' "$PWD")"
fi

orchestration_require_executable() {
  local label="$1"
  local path="$2"

  if [[ ! -x "$path" ]]; then
    printf 'Error: %s is missing or not executable: %s\n' "$label" "$path" >&2
    exit 66
  fi
}

orchestration_require_loader() {
  orchestration_require_executable "config loader" "$ORCHESTRATION_CONFIG_LOADER"
}

orchestration_require_path_policy() {
  orchestration_require_executable "path policy helper" "$ORCHESTRATION_PATH_POLICY"
}

orchestration_require_session_registry() {
  orchestration_require_executable "session registry helper" "$ORCHESTRATION_SESSION_REGISTRY"
}

load_orchestration_config() {
  local shell_config

  orchestration_require_loader
  shell_config="$("$ORCHESTRATION_CONFIG_LOADER" --config "$ORCHESTRATION_CONFIG_FILE" --check-filesystem --format shell)" || return $?
  eval "$shell_config"
  export ORCHESTRATOR_ROOT ORCHESTRATOR_SCRIPTS_ROOT
}

orchestration_config_json() {
  orchestration_require_loader
  "$ORCHESTRATION_CONFIG_LOADER" --config "$ORCHESTRATION_CONFIG_FILE" --format json
}

orchestration_config_json_query() {
  local expression="$1"
  shift || true

  orchestration_require_loader
  ruby -rjson -e '
    config = JSON.parse(STDIN.read)
    expression = ARGV.shift
    result = eval(expression)
    case result
    when Array
      result.each { |item| puts item }
    when Hash
      puts JSON.generate(result)
    else
      puts result unless result.nil?
    end
  ' "$expression" "$@" < <("$ORCHESTRATION_CONFIG_LOADER" --config "$ORCHESTRATION_CONFIG_FILE" --format json)
}

orchestration_config_bool_query() {
  local expression="$1"
  shift || true
  local result

  if ! result="$(orchestration_config_json_query "$expression" "$@")"; then
    printf 'Error: config boolean query failed.\n' >&2
    exit 78
  fi

  case "$result" in
    true)
      return 0
      ;;
    false)
      return 1
      ;;
    *)
      printf 'Error: config boolean query returned non-boolean value: %s\n' "$result" >&2
      exit 78
      ;;
  esac
}

orchestration_ensure_path_under() {
  local path="$1"
  local parent="$2"

  orchestration_require_path_policy
  "$ORCHESTRATION_PATH_POLICY" ensure-under "$path" "$parent"
}

orchestration_prepare_directory() {
  local path="$1"
  local parent="$2"

  orchestration_ensure_path_under "$path" "$parent"
  mkdir -p "$path"
  orchestration_ensure_path_under "$path" "$parent"
}

orchestration_prepare_file_parent() {
  local path="$1"
  local parent="$2"
  local dir="${path%/*}"

  orchestration_ensure_path_under "$path" "$parent"
  orchestration_prepare_directory "$dir" "$parent"
  orchestration_ensure_path_under "$path" "$parent"
}

is_known_repo() {
  local candidate="$1"
  local repo
  for repo in $ORCHESTRATION_REPOS; do
    if [[ "$repo" == "$candidate" ]]; then
      return 0
    fi
  done
  return 1
}

is_allowed_agent() {
  local candidate="$1"
  local agent
  for agent in $ORCHESTRATION_AUTO_START_AGENTS; do
    if [[ "$agent" == "$candidate" ]]; then
      return 0
    fi
  done
  return 1
}

orchestration_repo_path() {
  local repo="$1"
  orchestration_config_json_query 'config.fetch("repos").fetch(ARGV.fetch(0)).fetch("absolutePath")' "$repo"
}

orchestration_repo_install_command() {
  local repo="$1"
  orchestration_config_json_query 'config.fetch("repos").fetch(ARGV.fetch(0)).fetch("install").fetch(0)' "$repo"
}

orchestration_repo_validation_commands() {
  local repo="$1"
  orchestration_config_json_query 'config.fetch("repos").fetch(ARGV.fetch(0)).fetch("validate").map { |item| item.fetch("command") }' "$repo"
}

orchestration_context_max_bytes() {
  orchestration_config_json_query 'config.fetch("context").fetch("maxContextPackBytes")'
}

orchestration_prompt_max_bytes() {
  orchestration_config_json_query 'config.fetch("context").fetch("maxGeneratedPromptBytes")'
}

orchestration_cleanup_refuse_dirty_worktree() {
  orchestration_config_json_query 'config.fetch("cleanup").fetch("refuseDirtyWorktree")'
}

orchestration_cleanup_delete_branch_by_default() {
  orchestration_config_json_query 'config.fetch("cleanup").fetch("deleteBranchByDefault")'
}

orchestration_cleanup_delete_generated_prompts_by_default() {
  orchestration_config_json_query 'config.fetch("cleanup").fetch("deleteGeneratedPromptsByDefault")'
}

orchestration_cleanup_kill_tmux_session_by_default() {
  orchestration_config_json_query 'config.fetch("cleanup").fetch("killTmuxSessionByDefault")'
}

orchestration_forbid_secret_like_content() {
  orchestration_config_json_query 'config.fetch("security").fetch("forbidSecretLikeContent")'
}

orchestration_is_cleanup_branch_allowed() {
  local branch="$1"

  orchestration_config_bool_query '
    branch = ARGV.fetch(0)
    allowed = config.fetch("cleanup").fetch("allowedBranchPrefixes").any? { |prefix| branch.start_with?(prefix) }
    allowed ? "true" : "false"
  ' "$branch"
}

orchestration_is_forbidden_context_pack_name() {
  local name="$1"

  orchestration_config_bool_query '
    name = ARGV.fetch(0).downcase
    forbidden = config.fetch("security").fetch("forbiddenFilenames").any? do |pattern|
      File.fnmatch?(pattern.downcase, name, File::FNM_CASEFOLD)
    end
    forbidden ? "true" : "false"
  ' "$name"
}

orchestration_is_allowed_context_pack() {
  local path="$1"

  orchestration_config_bool_query '
    path = File.expand_path(ARGV.fetch(0))
    root = config.fetch("workspace").fetch("root")
    relative = path.delete_prefix(root.end_with?("/") ? root : "#{root}/")
    deny_raw_tmux_logs = config.fetch("context").fetch("denyRawTmuxLogs")
    raw_tmux_log = relative.match?(%r{(^|/)tmux/|(^|/)pane-[^/]*\.log\z})
    allowed = !raw_tmux_log || !deny_raw_tmux_logs
    allowed &&= config.fetch("context").fetch("allowedSources").any? do |source|
      relative == source || relative.start_with?("#{source}/") || File.fnmatch?(source, relative, File::FNM_PATHNAME | File::FNM_EXTGLOB)
    end
    allowed ? "true" : "false"
  ' "$path"
}

orchestration_should_scan_secret_like_content() {
  orchestration_config_bool_query 'config.fetch("security").fetch("forbidSecretLikeContent") ? "true" : "false"'
}

orchestration_template() {
  local key="$1"
  local repo="${2:-}"
  local task_slug="${3:-}"
  local agent="${4:-}"
  local date_value="${5:-}"

  orchestration_config_json_query '
    key = ARGV.fetch(0)
    task_slug = ARGV.fetch(2)
    template = config.fetch("naming").fetch(key)

    if key == "branchTemplate" && template == "{{typedTask}}"
      typed_task = /\A(feature|fix|refactor|docs|test|ci|chore)-([a-z0-9]+(?:-[a-z0-9]+)*)\z/.match(task_slug)
      unless typed_task
        warn "Error: task slug must use <type>-<lowercase-kebab-name> (types: feature, fix, refactor, docs, test, ci, chore)."
        exit 64
      end
      template = "#{typed_task[1]}/#{typed_task[2]}"
    end

    values = {
      "workspaceRoot" => config.fetch("workspace").fetch("root"),
      "worktreesDir" => config.fetch("workspace").fetch("worktreesDir"),
      "promptsDir" => config.fetch("workspace").fetch("promptsDir"),
      "logsDir" => config.fetch("workspace").fetch("logsDir"),
      "repo" => ARGV.fetch(1),
      "taskSlug" => task_slug,
      "agent" => ARGV.fetch(3),
      "date" => ARGV.fetch(4)
    }
    values.each { |name, value| template = template.gsub("{{#{name}}}", value) }
    template
  ' "$key" "$repo" "$task_slug" "$agent" "$date_value"
}

orchestration_branch_name() {
  orchestration_template branchTemplate "" "$1" "" ""
}

orchestration_legacy_branch_name() {
  orchestration_template legacyBranchTemplate "" "$2" "$1" ""
}

orchestration_worktree_path() {
  orchestration_template worktreePathTemplate "$1" "$2" "" ""
}

orchestration_legacy_worktree_path() {
  orchestration_template legacyWorktreePathTemplate "$1" "$3" "$2" ""
}

orchestration_session_name() {
  orchestration_template tmuxSessionTemplate "$1" "$3" "$2" ""
}

orchestration_prompt_path() {
  orchestration_template promptPathTemplate "$1" "$2" "" ""
}

orchestration_log_dir() {
  orchestration_template logPathTemplate "$1" "" "" "$2"
}

orchestration_context_path() {
  orchestration_template contextPathTemplate "$1" "$2" "" ""
}

orchestration_log_artifact_path() {
  local repo="$1"
  local agent="$2"
  local task_slug="$3"
  local date_value="$4"
  local suffix="$5"
  local log_dir

  log_dir="$(orchestration_log_dir "$repo" "$date_value")"
  printf '%s/%s-%s.%s\n' "$log_dir" "$agent" "$task_slug" "$suffix"
}

orchestration_install_log_path() {
  orchestration_log_artifact_path "$1" "$2" "$3" "$4" install.log
}

orchestration_summary_path() {
  orchestration_log_artifact_path "$1" "$2" "$3" "$4" summary.md
}

orchestration_launcher_path() {
  orchestration_log_artifact_path "$1" "$2" "$3" "$4" launch.sh
}

orchestration_validation_summary_path() {
  orchestration_log_artifact_path "$1" "$2" "$3" "$4" validation.md
}

orchestration_validation_output_dir() {
  orchestration_log_artifact_path "$1" "$2" "$3" "$4" validation-output
}

orchestration_task_board_path() {
  orchestration_config_json_query 'config.fetch("workspace").fetch("paths").fetch("scripts") + "/task-board.md"'
}

orchestration_session_metadata_path() {
  local repo="$1"
  local agent="$2"
  local task_slug="$3"

  printf '%s/%s/%s-%s.json\n' "$ORCHESTRATION_SESSION_ROOT" "$repo" "$agent" "$task_slug"
}

orchestration_write_session_metadata() {
  orchestration_require_session_registry
  "$ORCHESTRATION_SESSION_REGISTRY" write "$@"
}

orchestration_preflight_session_metadata() {
  orchestration_require_session_registry
  "$ORCHESTRATION_SESSION_REGISTRY" preflight "$@"
}

orchestration_read_session_metadata() {
  orchestration_require_session_registry
  "$ORCHESTRATION_SESSION_REGISTRY" read "$@"
}

orchestration_show_session_metadata() {
  orchestration_require_session_registry
  "$ORCHESTRATION_SESSION_REGISTRY" show "$@"
}

orchestration_list_session_metadata() {
  orchestration_require_session_registry
  "$ORCHESTRATION_SESSION_REGISTRY" list "$@"
}

orchestration_session_metadata_field() {
  orchestration_require_session_registry
  "$ORCHESTRATION_SESSION_REGISTRY" field "$@"
}

orchestration_session_cleanup_targets() {
  orchestration_require_session_registry
  "$ORCHESTRATION_SESSION_REGISTRY" cleanup-targets "$@"
}

orchestration_validate_session_metadata() {
  orchestration_require_session_registry
  "$ORCHESTRATION_SESSION_REGISTRY" validate "$@"
}
