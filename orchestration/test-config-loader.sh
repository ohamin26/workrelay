#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
LOADER="$ROOT/orchestration/lib/config-loader.rb"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

assert_fails() {
  local description="$1"
  shift

  if "$@" >"$TMP_DIR/unexpected-success.out" 2>"$TMP_DIR/unexpected-success.err"; then
    printf 'Expected failure but command succeeded: %s\n' "$description" >&2
    exit 1
  fi
}

write_config() {
  local path="$1"
  local workspace_root="$2"
  local repo_key="${3:-example-web}"
  local repo_path="${4:-example-web}"
  local context_source="${5:-prompts}"
  local detached_policy="${6:-require-explicit}"
  local branch_prefix="${7:-worktree/}"
  local agent_default="${8:-opencode}"
  local agent_allow="${9:-$agent_default}"
  local validation_name="${10:-test}"

  cat >"$path" <<YAML
version: 1
workspace:
  root: "$workspace_root"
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
  default: "$agent_default"
  allowAutoStart:
    - "$agent_allow"
repos:
  "$repo_key":
    path: "$repo_path"
    baseBranch:
      default: current
      detachedHeadPolicy: $detached_policy
    install:
      - "true"
    validate:
      - name: "$validation_name"
        command: "true"
context:
  maxContextPackBytes: 1
  maxGeneratedPromptBytes: 2
  allowedSources:
    - $context_source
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
    - $branch_prefix
YAML
}

WORKSPACE="$TMP_DIR/workspace"
mkdir -p "$WORKSPACE/worktrees" "$WORKSPACE/prompts" "$WORKSPACE/logs" "$WORKSPACE/docs" "$WORKSPACE/orchestration"
GIT_MASTER=1 git init -q "$WORKSPACE/example-web"
CONFIG="$TMP_DIR/orchestration.config.yml"
write_config "$CONFIG" "$WORKSPACE"

ruby -c "$LOADER" >/dev/null

printf 'Checking fixture config...\n'
ruby "$LOADER" --config "$CONFIG" --check-filesystem --format json >"$TMP_DIR/config.json"
ruby -e '
  Dir.chdir(ARGV.fetch(0)) do
    output = `#{ARGV.fetch(1)} --format json`
    abort("loader discovery failed") unless $?.success?
    abort("loader discovery mismatch") unless output.include?(ARGV.fetch(2))
  end
' "$WORKSPACE/example-web" "$LOADER" "$WORKSPACE"
ruby -rjson -e '
  config = JSON.parse(File.read(ARGV.fetch(0)))
  root = ARGV.fetch(1)
  abort("repo mismatch") unless config.fetch("repos").keys == ["example-web"]
  abort("default agent mismatch") unless config.dig("agents", "default") == "opencode"
  abort("session path mismatch") unless config.dig("workspace", "paths", "sessions") == File.join(root, "logs/sessions")
  commands = config.dig("repos", "example-web", "validate").map { |entry| entry.fetch("command") }
  abort("validation command mismatch") unless commands == ["true"]
' "$TMP_DIR/config.json" "$WORKSPACE"

printf 'Checking shell output...\n'
ruby "$LOADER" --config "$CONFIG" --format shell >"$TMP_DIR/config.env"
bash -c 'source "$1" && [[ "$ORCHESTRATION_DEFAULT_AGENT" == opencode ]] && [[ "$ORCHESTRATION_SESSION_ROOT" == "$2/logs/sessions" ]]' bash "$TMP_DIR/config.env" "$WORKSPACE"

printf 'Checking missing required field failure...\n'
cat >"$TMP_DIR/missing-workspace.yml" <<'YAML'
version: 1
YAML
assert_fails 'missing workspace' ruby "$LOADER" --config "$TMP_DIR/missing-workspace.yml" --format json

printf 'Checking unsafe repo slug failure...\n'
write_config "$TMP_DIR/unsafe-repo.yml" "$WORKSPACE" '../bad'
assert_fails 'unsafe repo slug' ruby "$LOADER" --config "$TMP_DIR/unsafe-repo.yml" --format json

write_config "$TMP_DIR/leading-dash-repo.yml" "$WORKSPACE" '-bad'
assert_fails 'leading dash repo slug' ruby "$LOADER" --config "$TMP_DIR/leading-dash-repo.yml" --format json

write_config "$TMP_DIR/long-repo.yml" "$WORKSPACE" 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
assert_fails 'too long repo slug' ruby "$LOADER" --config "$TMP_DIR/long-repo.yml" --format json

printf 'Checking unsafe agent slug failure...\n'
write_config "$TMP_DIR/unsafe-agent-default.yml" "$WORKSPACE" example-web example-web prompts require-explicit worktree/ '-bad' '-bad'
assert_fails 'unsafe default agent slug' ruby "$LOADER" --config "$TMP_DIR/unsafe-agent-default.yml" --format json

write_config "$TMP_DIR/unsafe-agent-allow.yml" "$WORKSPACE" example-web example-web prompts require-explicit worktree/ opencode 'bad/agent'
assert_fails 'unsafe allowlist agent slug' ruby "$LOADER" --config "$TMP_DIR/unsafe-agent-allow.yml" --format json

printf 'Checking unsafe validation name failure...\n'
write_config "$TMP_DIR/unsafe-validation-name.yml" "$WORKSPACE" example-web example-web prompts require-explicit worktree/ opencode opencode 'bad/name'
assert_fails 'unsafe validation name slug' ruby "$LOADER" --config "$TMP_DIR/unsafe-validation-name.yml" --format json

printf 'Checking invalid detached policy failure...\n'
write_config "$TMP_DIR/invalid-detached-policy.yml" "$WORKSPACE" example-web example-web prompts guess
assert_fails 'invalid detached policy' ruby "$LOADER" --config "$TMP_DIR/invalid-detached-policy.yml" --format json

printf 'Checking unsafe context source failure...\n'
write_config "$TMP_DIR/unsafe-context.yml" "$WORKSPACE" example-web example-web ../outside
assert_fails 'unsafe context source' ruby "$LOADER" --config "$TMP_DIR/unsafe-context.yml" --format json

printf 'Checking unsafe cleanup branch prefix failure...\n'
write_config "$TMP_DIR/unsafe-cleanup-prefix.yml" "$WORKSPACE" example-web example-web prompts require-explicit '*'
assert_fails 'unsafe cleanup branch prefix' ruby "$LOADER" --config "$TMP_DIR/unsafe-cleanup-prefix.yml" --format json

printf 'Checking sessions directory must be under logs failure...\n'
write_config "$TMP_DIR/sessions-outside-logs.yml" "$WORKSPACE"
ruby -e '
  path = ARGV.fetch(0)
  content = File.read(path).sub("sessionsDir: logs/sessions", "sessionsDir: sessions")
  File.write(path, content)
' "$TMP_DIR/sessions-outside-logs.yml"
assert_fails 'sessions dir outside logs' ruby "$LOADER" --config "$TMP_DIR/sessions-outside-logs.yml" --format json

printf 'Config loader checks passed.\n'
