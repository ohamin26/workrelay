#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
TMP_DIR_RAW="$(mktemp -d)"
TMP_DIR="$(cd "$TMP_DIR_RAW" && pwd -P)"
trap 'rm -rf "$TMP_DIR"' EXIT

mkdir -p "$TMP_DIR/worktrees" "$TMP_DIR/prompts" "$TMP_DIR/logs" "$TMP_DIR/docs" "$TMP_DIR/orchestration"
GIT_MASTER=1 git init -q "$TMP_DIR/sample-repo"
GIT_MASTER=1 git -C "$TMP_DIR/sample-repo" config user.email test@example.invalid
GIT_MASTER=1 git -C "$TMP_DIR/sample-repo" config user.name "Cleanup Test"
printf 'initial\n' >"$TMP_DIR/sample-repo/README.md"
GIT_MASTER=1 git -C "$TMP_DIR/sample-repo" add README.md
GIT_MASTER=1 git -C "$TMP_DIR/sample-repo" commit -q -m initial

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
  sample-repo:
    path: sample-repo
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

source "$ROOT/orchestration/lib/config-shell.sh"
ORCHESTRATION_CONFIG_FILE="$TMP_DIR/orchestration.config.yml"
load_orchestration_config
mkdir -p "$ORCHESTRATION_SESSION_ROOT"

metadata_file() {
  orchestration_session_metadata_path sample-repo opencode "$1"
}

prompt_file() {
  orchestration_prompt_path sample-repo "$1"
}

context_file() {
  orchestration_context_path sample-repo "$1"
}

worktree_dir() {
  orchestration_worktree_path sample-repo "$1"
}

branch_exists() {
  GIT_MASTER=1 git -C "$TMP_DIR/sample-repo" show-ref --verify --quiet "refs/heads/$1"
}

create_worktree() {
  local task_slug="$1"
  local branch="$2"

  mkdir -p "$(dirname "$(worktree_dir "$task_slug")")"
  GIT_MASTER=1 git -C "$TMP_DIR/sample-repo" worktree add -q -b "$branch" "$(worktree_dir "$task_slug")" HEAD
}

create_prompt_artifacts() {
  local task_slug="$1"

  mkdir -p "$(dirname "$(prompt_file "$task_slug")")"
  printf 'prompt\n' >"$(prompt_file "$task_slug")"
  printf 'context\n' >"$(context_file "$task_slug")"
}

write_metadata() {
  local task_slug="$1"
  local branch="$2"
  local session_metadata_file

  session_metadata_file="$(metadata_file "$task_slug")"
  orchestration_prepare_file_parent "$session_metadata_file" "$ORCHESTRATION_SESSION_ROOT"
  orchestration_write_session_metadata \
    --path "$session_metadata_file" \
    --config-path "$TMP_DIR/orchestration.config.yml" \
    --repo sample-repo \
    --task-slug "$task_slug" \
    --agent opencode \
    --base-branch main \
    --branch "$branch" \
    --repo-path "$TMP_DIR/sample-repo" \
    --worktree-path "$(worktree_dir "$task_slug")" \
    --prompt-path "$(prompt_file "$task_slug")" \
    --context-path "$(context_file "$task_slug")" \
    --log-dir "$TMP_DIR/logs/2026-06-12/sample-repo" \
    --summary-path "$TMP_DIR/logs/2026-06-12/sample-repo/opencode-$task_slug.summary.md" \
    --install-status skipped \
    --install-command skipped \
    --install-log-path "$TMP_DIR/logs/2026-06-12/sample-repo/opencode-$task_slug.install.log" \
    --tmux-session "ai-sample-repo-opencode-$task_slug"
}

create_worktree cleanup-guard worktree/cleanup-guard
create_prompt_artifacts cleanup-guard
write_metadata cleanup-guard worktree/cleanup-guard
ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$ROOT/orchestration/cleanup-session.sh" \
  --keep-session sample-repo cleanup-guard >"$TMP_DIR/cleanup-ok.out"
if [[ -d "$(worktree_dir cleanup-guard)" ]]; then
  printf 'Expected cleanup to remove metadata-recorded worktree.\n' >&2
  exit 1
fi
if branch_exists worktree/cleanup-guard; then
  printf 'Expected cleanup to delete metadata-recorded branch.\n' >&2
  exit 1
fi
if [[ -e "$(prompt_file cleanup-guard)" ]] || [[ -e "$(context_file cleanup-guard)" ]]; then
  printf 'Expected cleanup to delete metadata-recorded prompt artifacts.\n' >&2
  exit 1
fi
if [[ -e "$(metadata_file cleanup-guard)" ]]; then
  printf 'Expected successful cleanup to delete session metadata.\n' >&2
  exit 1
fi

create_worktree poisoned-env worktree/poisoned-env
create_prompt_artifacts poisoned-env
write_metadata poisoned-env worktree/poisoned-env
rm -f "$(metadata_file poisoned-env)"
if ORCHESTRATION_METADATA_WORKTREE_PATH="$(worktree_dir poisoned-env)" \
  ORCHESTRATION_METADATA_BRANCH=worktree/poisoned-env \
  ORCHESTRATION_METADATA_PROMPT_PATH="$(prompt_file poisoned-env)" \
  ORCHESTRATION_METADATA_CONTEXT_PATH="$(context_file poisoned-env)" \
  ORCHESTRATION_METADATA_TMUX_SESSION=ai-sample-repo-opencode-poisoned-env \
  ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$ROOT/orchestration/cleanup-session.sh" \
    --keep-session sample-repo poisoned-env >"$TMP_DIR/cleanup-poisoned-env.out" 2>"$TMP_DIR/cleanup-poisoned-env.err"; then
  printf 'Expected cleanup with missing metadata and poisoned environment to fail.\n' >&2
  exit 1
fi
if [[ ! -d "$(worktree_dir poisoned-env)" ]] || ! branch_exists worktree/poisoned-env || \
  [[ ! -f "$(prompt_file poisoned-env)" ]] || [[ ! -f "$(context_file poisoned-env)" ]]; then
  printf 'Expected poisoned environment cleanup failure to preserve all targets.\n' >&2
  exit 1
fi

create_worktree keep-guard worktree/keep-guard
create_prompt_artifacts keep-guard
write_metadata keep-guard worktree/keep-guard
ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$ROOT/orchestration/cleanup-session.sh" \
  --keep-branch --keep-prompts --keep-session sample-repo keep-guard >"$TMP_DIR/cleanup-keep.out"
if [[ -d "$(worktree_dir keep-guard)" ]]; then
  printf 'Expected cleanup with keep flags to still remove worktree.\n' >&2
  exit 1
fi
if ! branch_exists worktree/keep-guard; then
  printf 'Expected --keep-branch to preserve branch.\n' >&2
  exit 1
fi
if [[ ! -f "$(prompt_file keep-guard)" ]] || [[ ! -f "$(context_file keep-guard)" ]]; then
  printf 'Expected --keep-prompts to preserve prompt artifacts.\n' >&2
  exit 1
fi
if [[ -e "$(metadata_file keep-guard)" ]]; then
  printf 'Expected successful keep-flag cleanup to delete session metadata.\n' >&2
  exit 1
fi

if ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$ROOT/orchestration/cleanup-session.sh" \
  --keep-branch --keep-prompts --keep-session sample-repo cleanup-guard >"$TMP_DIR/cleanup-missing.out" 2>"$TMP_DIR/cleanup-missing.err"; then
  printf 'Expected cleanup without session metadata to fail.\n' >&2
  exit 1
fi

write_metadata cleanup-guard worktree/wrong-task
if ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$ROOT/orchestration/cleanup-session.sh" \
  --keep-branch --keep-prompts --keep-session sample-repo cleanup-guard >"$TMP_DIR/cleanup-mismatch.out" 2>"$TMP_DIR/cleanup-mismatch.err"; then
  printf 'Expected cleanup with mismatched session metadata to fail.\n' >&2
  exit 1
fi
if [[ ! -f "$(metadata_file cleanup-guard)" ]]; then
  printf 'Expected failed metadata mismatch cleanup to preserve metadata.\n' >&2
  exit 1
fi

write_metadata symlink-guard worktree/symlink-guard
mkdir -p "$(dirname "$(prompt_file symlink-guard)")"
printf 'target\n' >"$TMP_DIR/docs/target.md"
ln -s "$TMP_DIR/docs/target.md" "$(prompt_file symlink-guard)"
printf 'context\n' >"$(context_file symlink-guard)"
if ORCHESTRATION_CONFIG="$TMP_DIR/orchestration.config.yml" "$ROOT/orchestration/cleanup-session.sh" \
  --keep-branch --keep-session sample-repo symlink-guard >"$TMP_DIR/cleanup-symlink.out" 2>"$TMP_DIR/cleanup-symlink.err"; then
  printf 'Expected cleanup with prompt symlink to fail.\n' >&2
  exit 1
fi
if [[ ! -f "$(metadata_file symlink-guard)" ]]; then
  printf 'Expected failed prompt symlink cleanup to preserve metadata.\n' >&2
  exit 1
fi

printf 'cleanup guard tests passed\n'
