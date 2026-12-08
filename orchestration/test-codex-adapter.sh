#!/usr/bin/env bash
# Exercise the public CLI with disposable git data and recording substitutes for tmux and both agents.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
tmp="$(cd "$tmp" && pwd -P)"
workspace="$tmp/work space"
export ORCHESTRATION_CONFIG="$workspace/orchestration.config.yml"
export CAPTURE="$tmp/capture" GIT_MASTER=1 SHELL=/usr/bin/true
mkdir -p "$workspace"/{worktrees,prompts/templates,logs,docs,orchestration} "$tmp/bin" "$CAPTURE"
repo="$workspace/example-web"
git init -q -b main "$repo"
git -C "$repo" -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false commit -qm initial --allow-empty
printf '%s\n' '# Task template' > "$workspace/prompts/templates/agent-task.md"
printf '%s\n' 'Curated handoff' > "$workspace/docs/input.md"
configure() {
  ruby -ryaml -e '
    source, output, root, use_example_naming, *allowed = ARGV
    cfg = YAML.load_file(source)
    cfg.fetch("workspace")["root"] = root
    unless use_example_naming == "true"
      cfg.fetch("naming")["branchTemplate"] = "worktree/{{taskSlug}}"
      cfg.fetch("cleanup")["allowedBranchPrefixes"] = ["worktree/", "agent/"]
    end
    cfg["agents"] = {"default" => "codex", "allowAutoStart" => allowed}
    File.write(output, YAML.dump(cfg))
  ' "$root/examples/orchestration.config.yml" "$ORCHESTRATION_CONFIG" "$workspace" "${use_example_naming:-false}" "$@"
}
cat > "$tmp/bin/tmux" <<'MOCK'
#!/usr/bin/env bash
set -eu
echo "$1" >> "$CAPTURE/tmux"
case "$1" in
  has-session) exit 1 ;;
  respawn-pane)
    shift
    while [[ $# -gt 0 ]]; do
      case "$1" in -k) shift ;; -c|-t) shift 2 ;; *) break ;; esac
    done
    exec "$@"
    ;;
esac
MOCK
cat > "$tmp/bin/codex" <<'MOCK'
#!/usr/bin/env bash
set -eu
printf '%s\n' "$#" "$1" "$2" > "$CAPTURE/codex-args"
pwd -P > "$CAPTURE/cwd"
cat > "$CAPTURE/prompt"
MOCK
cat > "$tmp/bin/opencode" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$@" >> "$CAPTURE/opencode-args"
MOCK
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH"
run_task() {
  "$root/bin/orchestrator" orchestrate example-web "$1" main --skip-install --no-attach --no-inject "${@:2}"
}
reject() {
  local status=0 slug="$1" expected="$2" message="$3"; shift 3
  run_task "$slug" "$@" > "$tmp/rejected" 2>&1 || status=$?
  if [[ "$status" != "$expected" ]] || ! grep -Fq "$message" "$tmp/rejected"; then
    cat "$tmp/rejected" >&2; return 1
  fi
  [[ ! -e "$workspace/worktrees/example-web/$slug" && ! -f "$CAPTURE/tmux" ]]
  ! git -C "$repo" show-ref --verify --quiet "refs/heads/worktree/$slug"
}
configure codex unknown
reject denied 64 'not allowlisted' --agent opencode --start-agent
reject unknown 64 'unsupported auto-start adapter' --agent unknown --start-agent
# With a deterministic utility-only PATH there cannot be a real Codex fallback.
mkdir "$tmp/utils"
original_path="$PATH"; for utility in bash dirname ruby; do ln -s "$(type -P "$utility")" "$tmp/utils/$utility"; done
PATH="$tmp/utils:/usr/bin:/bin"
if ! type -P codex >/dev/null; then
  reject absent 127 'CLI not found on PATH' --start-agent
fi
export PATH="$original_path"
run_task prepare --request prepare > /dev/null
[[ -d "$workspace/worktrees/example-web/prepare" && ! -f "$CAPTURE/prompt" ]]
[[ "$(git -C "$workspace/worktrees/example-web/prepare" branch --show-current)" == "worktree/prepare" ]]
grep -Fq -- '- CLI 자동 시작 요청: 아니요' "$workspace/prompts/example-web/prepare.md"
request='Literal shell text: "$(false)" and spaces; do not evaluate.'
run_task launch --start-agent --context-pack "$workspace/docs/input.md" --request "$request" > /dev/null
prompt="$workspace/prompts/example-web/launch.md"
cmp "$prompt" "$CAPTURE/prompt"
grep -Fq -- '- CLI 자동 시작 요청: 예' "$CAPTURE/prompt"
grep -Fq "$request" "$CAPTURE/prompt"
grep -Fq 'Curated handoff' "$CAPTURE/prompt"
[[ "$(cat "$CAPTURE/cwd")" == "$workspace/worktrees/example-web/launch" ]]
[[ "$(head -n 2 "$CAPTURE/codex-args")" == $'2\nexec' ]]
grep -Fq 'Do not commit, push, merge, integrate, clean up, or mark the task complete.' "$CAPTURE/codex-args"
[[ ! -f "$CAPTURE/opencode-args" ]]

configure codex opencode
run_task legacy --agent opencode --start-agent > /dev/null
[[ "$(head -n 4 "$CAPTURE/opencode-args")" == "$(printf '%s\n' run --file "$workspace/prompts/example-web/legacy.md" --)" ]]
[[ "$(tail -n 1 "$CAPTURE/opencode-args")" == '--continue' ]]
printf '%s\n' 'Codex adapter, opt-in preflights, and legacy OpenCode dispatch: passed'

use_example_naming=true configure codex
typed=feature-user-profile
typed_worktree="$workspace/worktrees/example-web/$typed"
typed_metadata="$workspace/logs/sessions/example-web/codex-$typed.json"

# Refusing an invalid typed slug must not create a branch, session, or prompt.
bad_slug=feat-user-profile
status=0
git -C "$repo" branch feature/unrelated main
refs_before="$(git -C "$repo" for-each-ref refs/heads)"
tmux_before="$(cat "$CAPTURE/tmux")"
run_task "$bad_slug" > "$tmp/typed-rejected" 2>&1 || status=$?
if [[ "$status" != 64 ]] || ! grep -Fq "task slug" "$tmp/typed-rejected"; then
  printf 'Expected a usage error for an unknown typed branch prefix.\n' >&2
  cat "$tmp/typed-rejected" >&2
  exit 1
fi
[[ "$(git -C "$repo" for-each-ref refs/heads)" == "$refs_before" ]]
[[ "$(cat "$CAPTURE/tmux")" == "$tmux_before" ]]
[[ ! -e "$workspace/worktrees/example-web/$bad_slug" ]]
[[ ! -e "$workspace/prompts/example-web/$bad_slug.md" ]]
[[ ! -e "$workspace/logs/sessions/example-web/codex-$bad_slug.json" ]]

run_task "$typed" --request 'Typed branch check' >/dev/null
[[ "$(git -C "$typed_worktree" branch --show-current)" == "feature/user-profile" ]]
[[ -f "$typed_metadata" ]]
"$root/bin/orchestrator" validate-session example-web "$typed" >/dev/null
ruby "$root/orchestration/test-runner-evidence.rb" "$typed_worktree" "$typed" "$tmp"
"$root/bin/orchestrator" cleanup-session --keep-session example-web "$typed" >/dev/null
[[ ! -e "$typed_worktree" && ! -e "$typed_metadata" ]]
if git -C "$repo" show-ref --verify --quiet refs/heads/feature/user-profile; then
  printf 'Expected cleanup to remove the recorded typed branch.\n' >&2
  exit 1
fi
git -C "$repo" show-ref --verify --quiet refs/heads/worktree/prepare
git -C "$repo" show-ref --verify --quiet refs/heads/feature/unrelated
printf '%s\n' 'Typed branch lifecycle and invalid input preflight: passed'
