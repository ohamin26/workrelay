#!/usr/bin/env bash
# Real Git worktrees and session metadata; tmux and GitHub are deterministic doubles.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
tmp="$(cd "$tmp" && pwd -P)"
workspace="$tmp/work space"
repo="$workspace/example-web"
task=feature-resume-test
branch=feature/resume-test
target=example-org/example-web
worktree="$workspace/worktrees/example-web/$task"
metadata="$workspace/logs/sessions/example-web/codex-$task.json"
pr_url="https://github.com/$target/pull/42"
export ORCHESTRATION_CONFIG="$workspace/orchestration.config.yml"
export RESUME_FIXTURE="$tmp/fixture" RESUME_TARGET="$target" RESUME_BRANCH="$branch" SHELL=/usr/bin/true

mkdir -p "$workspace"/{worktrees,prompts/templates,logs,docs,orchestration} "$tmp/bin" "$RESUME_FIXTURE"
ruby -ryaml -e '
  source, dest, workspace = ARGV
  config = YAML.load_file(source)
  config.fetch("workspace")["root"] = workspace
  config.fetch("agents")["default"] = "codex"
  config.fetch("agents")["allowAutoStart"] = ["codex"]
  File.write(dest, YAML.dump(config))
' "$root/examples/orchestration.config.yml" "$ORCHESTRATION_CONFIG" "$workspace"
printf '# Work request\n' > "$workspace/prompts/templates/agent-task.md"
printf 'Resumable fixture\n' > "$tmp/body.md"

cat > "$tmp/bin/tmux" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$1" >> "$RESUME_FIXTURE/tmux.log"
[[ "$1" != has-session ]]
MOCK
cat > "$tmp/bin/gh" <<'MOCK'
#!/usr/bin/env ruby
require 'json'

def abort_fixture(message)
  warn "Unexpected gh fixture call: #{message}"
  exit 99
end

dir = ENV.fetch('RESUME_FIXTURE')
target = ENV.fetch('RESUME_TARGET')
branch = ENV.fetch('RESUME_BRANCH')
args = ARGV
file = ->(name) { File.join(dir, name) }
puts_error = ->(message) { warn message; exit 1 }
abort_fixture(args.inspect) unless args.shift == 'api' && args.each_cons(2).include?(%w[--hostname github.com])
endpoint = args.find { |a| a.start_with?('repos/') }
method = (args[args.index('--method') + 1] if args.include?('--method')) || 'GET'
File.open(file.call('gh.log'), 'a') { |f| f.puts("#{method} #{endpoint}") }
if File.exist?(file.call('api-down'))
  puts_error.call('gh: Not authorized (HTTP 403)')
end
prs = JSON.parse(File.read(file.call('prs.json')))
case [method, endpoint]
when ['GET', "repos/#{target}"]
  puts JSON.generate('full_name' => target, 'fork' => false)
when ['GET', "repos/#{target}/pulls"]
  filters = ["state=all", "head=#{target.split('/').first}:#{branch}", 'per_page=100']
  actual = args.each_cons(2).select { |flag, _| flag == '-f' }.map(&:last)
  abort_fixture(args.inspect) unless args.include?('--paginate') && args.include?('--slurp') &&
    [filters.sort, (filters + ['base=main']).sort].include?(actual.sort)
  # Return multiple pages to exercise candidate selection across the whole response.
  published = file.call('publish-after-lookup.json')
  File.rename(published, file.call('prs.json')) if File.exist?(published)
  puts JSON.generate([prs.take(1), prs.drop(1)])
when ['GET', "repos/#{target}/git/ref/heads/main"]
  puts JSON.generate('ref' => 'refs/heads/main',
                     'object' => { 'type' => 'commit', 'sha' => File.read(file.call('base')).strip })
when ['GET', "repos/#{target}/git/ref/heads/#{branch}"]
  path = file.call('head')
  puts_error.call('gh: Not Found (HTTP 404)') unless File.exist?(path)
  observed = File.read(path).strip
  drift = file.call('advance-head-after-read')
  if File.exist?(drift)
    File.rename(drift, path)
  end
  puts JSON.generate('ref' => "refs/heads/#{branch}",
                     'object' => { 'type' => 'commit', 'sha' => observed })
when ['POST', "repos/#{target}/pulls"]
  abort_fixture(args.inspect) unless args.each_cons(2).include?(%w[--input -])
  request = JSON.parse($stdin.read)
  abort_fixture('PR write fields') unless request.values_at('head', 'base', 'title', 'body') ==
    [branch, 'main', 'Resume fixture', "Resumable fixture\n"]
  abort_fixture('duplicate PR POST') unless prs.empty?
  created = {
    'number' => 42, 'html_url' => "https://github.com/#{target}/pull/42", 'state' => 'open',
    'base' => { 'ref' => 'main', 'repo' => { 'full_name' => target } },
    'head' => { 'ref' => branch, 'repo' => { 'full_name' => target },
                'sha' => File.read(file.call('head')).strip }
  }
  File.write(file.call('prs.json'), JSON.generate([created]))
  if File.exist?(file.call('lose-create-response'))
    puts_error.call('gh: transport interrupted after submission')
  end
  puts JSON.generate(created)
else
  number = endpoint.to_s[%r{\Arepos/#{Regexp.escape(target)}/pulls/(\d+)\z}, 1]
  pr = prs.find { |v| v['number'] == number.to_i } if number && method == 'GET'
  abort_fixture(args.inspect) unless pr
  puts JSON.generate(pr)
end
MOCK
chmod +x "$tmp/bin/tmux" "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH"

git init -q -b main "$repo"
git -C "$repo" remote add origin "https://github.com/$target.git"
commit() {
  git -C "$1" -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false \
    commit -qm "$2" --allow-empty
}
commit "$repo" baseline
git -C "$repo" rev-parse HEAD > "$RESUME_FIXTURE/base"
"$root/bin/orchestrator" orchestrate example-web "$task" main \
  --skip-install --no-attach --no-inject --request 'Resume test' >/dev/null
test -f "$metadata"
commit "$worktree" change
git -C "$worktree" rev-parse HEAD > "$RESUME_FIXTURE/head"
sha="$(cat "$RESUME_FIXTURE/head")"
export RESUME_SHA="$sha"
printf '[]\n' > "$RESUME_FIXTURE/prs.json"
refs_before="$(git -C "$repo" for-each-ref refs/heads)"
worktrees_before="$(git -C "$repo" worktree list --porcelain)"
tmux_before="$(cat "$RESUME_FIXTURE/tmux.log")"

run() {
  "$root/bin/orchestrator" resume-session --target "$target" "$@" example-web "$task"
}
expect() {
  local behavior="$1" outcome="$2" expected="$3" code=0; shift 3
  run "$@" > "$tmp/out" 2> "$tmp/err" || code=$?
  if { [[ "$outcome" == ok ]] && [[ "$code" != 0 ]]; } ||
     { [[ "$outcome" == blocked ]] && [[ "$code" == 0 ]]; }; then
    printf 'FAIL: %s (exit %s)\n' "$behavior" "$code" >&2
    cat "$tmp/out" "$tmp/err" >&2
    return 1
  fi
  if [[ ! -s "$tmp/out" ]]; then
    printf 'FAIL: %s returned no resume JSON (exit %s)\n' "$behavior" "$code" >&2
    cat "$tmp/err" >&2
    return 1
  fi
  ruby -rjson -e '
    path, status, task, branch, worktree, behavior = ARGV
    raw = File.read(path)
    result = JSON.parse(raw)
    abort "#{behavior}: expected status #{status}, got #{raw}" unless status.split("|").include?(result.fetch("status"))
    abort "#{behavior}: wrong session identity: #{raw}" unless
      result.values_at("task", "branch", "worktree") == [task, branch, worktree]
  ' "$tmp/out" "$expected" "$task" "$branch" "$worktree" "$behavior"
  printf 'PASS: %s\n' "$behavior"
}
assert_pr_url() {
  ruby -rjson -e 'abort "expected #{ARGV[1]}" unless JSON.parse(File.read(ARGV[0])).fetch("prUrl") == ARGV[1]' \
    "$tmp/out" "$pr_url"
}
pr_writes() {
  grep -c '^POST ' "$RESUME_FIXTURE/gh.log" || :
}
open_args=(--open-pr --title 'Resume fixture' --body-file "$tmp/body.md")

expect 'restart before PR does not publish by default' ok no_pr --verified-head "$sha"
test "$(pr_writes)" -eq 0
expect 'explicit publication opens one verified PR' ok 'created|open' --verified-head "$sha" "${open_args[@]}"
assert_pr_url
test "$(pr_writes)" -eq 1
test "$(ruby -rjson -e 'puts JSON.parse(File.read(ARGV[0])).length' "$RESUME_FIXTURE/prs.json")" -eq 1

# Simulate a completed remote write followed by loss of the local URL record.
receipt="$metadata.resume"
test -f "$receipt"
mv "$receipt" "$tmp/lost-receipt"
expect 'restart after remote write recovers the original PR URL' ok open --verified-head "$sha" "${open_args[@]}"
assert_pr_url
ruby -rjson -e '
  receipt = JSON.parse(File.read(ARGV[0]))
  abort "wrong recovered receipt" unless receipt.values_at("target", "baseBranch", "prUrl") == ARGV[1..3]
  abort "receipt is not private" unless (File.stat(ARGV[0]).mode & 0o777) == 0o600
' "$receipt" "$target" main "$pr_url"
test "$(pr_writes)" -eq 1
expect 'repeated reconciliation opens no second PR' ok open --verified-head "$sha" "${open_args[@]}"
test "$(pr_writes)" -eq 1
test "$(git -C "$repo" for-each-ref refs/heads)" = "$refs_before"
test "$(git -C "$repo" worktree list --porcelain)" = "$worktrees_before"
test "$(cat "$RESUME_FIXTURE/tmux.log")" = "$tmux_before"

cp "$RESUME_FIXTURE/prs.json" "$tmp/open-pr.json"
rewrite_prs() {
  ruby -rjson -e '
    input, mode = ARGV
    prs = JSON.parse(File.read(input))
    pr = prs.first
    case mode
    when "ambiguous"
      other = Marshal.load(Marshal.dump(pr))
      other["number"] = 43
      other["html_url"].sub!(/42$/, "43")
      prs << other
    when "closed", "merged"
      pr["state"] = "closed"
      pr["merged"] = mode == "merged"
    when "unrelated"
      other = Marshal.load(Marshal.dump(pr))
      other["number"] = 43
      other["html_url"].sub!(/42$/, "43")
      other["base"]["ref"] = "develop"
      pr["head"]["repo"]["full_name"] = "other-org/example-web"
      prs << other
    else
      abort "Unknown PR fixture #{mode}"
    end
    puts JSON.generate(prs)
  ' "$tmp/open-pr.json" "$1" > "$RESUME_FIXTURE/prs.json"
}
rewrite_prs ambiguous
expect 'second exact match is ambiguous, even on the next page' blocked ambiguous --verified-head "$sha" "${open_args[@]}"
test "$(pr_writes)" -eq 1

rewrite_prs closed
expect 'closed unmerged PR requires intervention' blocked closed --verified-head "$sha" "${open_args[@]}"
assert_pr_url
test "$(pr_writes)" -eq 1
rewrite_prs merged
mv "$RESUME_FIXTURE/head" "$tmp/head.saved"
expect 'merged PR is recognized after removal of its remote branch' ok merged --verified-head "$sha"
assert_pr_url
test "$(pr_writes)" -eq 1
mv "$tmp/head.saved" "$RESUME_FIXTURE/head"

rewrite_prs unrelated
expect 'different base and fork PRs are not adopted' ok no_pr --verified-head "$sha"
expect 'same-branch PR targeting another base blocks a new publication' blocked blocked --verified-head "$sha" "${open_args[@]}"
test "$(pr_writes)" -eq 1

other_sha="$(cat "$RESUME_FIXTURE/base")"
printf '%s\n' "$other_sha" > "$RESUME_FIXTURE/head"
printf '[]\n' > "$RESUME_FIXTURE/prs.json"
expect 'changed remote HEAD cannot be published' blocked head_changed --verified-head "$sha" "${open_args[@]}"
expect 'cached verification flags the same stale HEAD on inspection' blocked head_changed
test "$(pr_writes)" -eq 1
mv "$RESUME_FIXTURE/head" "$tmp/head.saved"
expect 'absent published branch is distinct from a missing PR' 'blocked' remote_head_missing --verified-head "$sha" "${open_args[@]}"
printf '%s\n' "$sha" > "$RESUME_FIXTURE/head"
test "$(pr_writes)" -eq 1

# The first ref read observes the verified SHA, then the remote branch advances.
printf '%s\n' "$other_sha" > "$RESUME_FIXTURE/advance-head-after-read"
expect 'remote HEAD drift during preflight prevents POST' blocked head_changed --verified-head "$sha" "${open_args[@]}"
test ! -e "$RESUME_FIXTURE/advance-head-after-read"
test "$(pr_writes)" -eq 1
printf '%s\n' "$sha" > "$RESUME_FIXTURE/head"

printf 'not committed\n' > "$worktree/uncommitted"
expect 'dirty local worktree is not published' blocked blocked --verified-head "$sha" "${open_args[@]}"
mv "$worktree/uncommitted" "$tmp/uncommitted"
test "$(pr_writes)" -eq 1
touch "$RESUME_FIXTURE/api-down"
expect 'API permission failure is not treated as missing PR' blocked blocked --verified-head "$sha" "${open_args[@]}"
mv "$RESUME_FIXTURE/api-down" "$tmp/api-down"
test "$(pr_writes)" -eq 1

gh_before="$(cat "$RESUME_FIXTURE/gh.log")"
git -C "$repo" remote set-url origin 'https://github.com/other-org/example-web.git'
expect 'wrong origin does not trigger GitHub requests' blocked blocked --verified-head "$sha" "${open_args[@]}"
test "$(cat "$RESUME_FIXTURE/gh.log")" = "$gh_before"
git -C "$repo" remote set-url origin "https://github.com/$target.git"
mv "$metadata" "$tmp/missing-metadata"
if run --verified-head "$sha" "${open_args[@]}" > "$tmp/out" 2> "$tmp/err"; then
  printf 'FAIL: missing session metadata should not create a PR\n' >&2; exit 1
fi
test "$(cat "$RESUME_FIXTURE/gh.log")" = "$gh_before"
mv "$tmp/missing-metadata" "$metadata"

# Another invocation may finish publishing between the initial lookup and the recheck.
cp "$tmp/open-pr.json" "$RESUME_FIXTURE/publish-after-lookup.json"
expect 'matching PR that appears during preflight is reused without POST' ok open --verified-head "$sha" "${open_args[@]}"
assert_pr_url
test ! -e "$RESUME_FIXTURE/publish-after-lookup.json"
test "$(pr_writes)" -eq 1
printf '[]\n' > "$RESUME_FIXTURE/prs.json"

touch "$RESUME_FIXTURE/lose-create-response"
expect 'uncertain POST response is reconciled without another POST' ok 'created|open' --verified-head "$sha" "${open_args[@]}"
assert_pr_url
test "$(pr_writes)" -eq 2
test "$(git -C "$repo" for-each-ref refs/heads)" = "$refs_before"
test "$(git -C "$repo" worktree list --porcelain)" = "$worktrees_before"

# A successful cleanup only removes the receipt attached to the validated session.
echo untouched > "$workspace/logs/sessions/example-web/unrelated.json.resume"
test -f "$receipt"
"$root/bin/orchestrator" cleanup-session --keep-session example-web "$task" >/dev/null
test ! -e "$receipt"
test "$(cat "$workspace/logs/sessions/example-web/unrelated.json.resume")" = untouched
printf 'PASS: cleanup removes only the matching resume receipt\n'
printf 'Resume-session regression tests passed\n'
