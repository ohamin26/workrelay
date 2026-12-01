# frozen_string_literal: true

require_relative 'github_pull_request'

# A github.com transport, not a source of merge approval. Only submit can write.
class WorkRelayMergeRemote
  Blocked = ResumePullRequest::Blocked
  SHA = ResumePullRequest::SHA
  PR_QUERY = <<~GRAPHQL.freeze
    query($owner:String!, $name:String!, $number:Int!) {
      repository(owner:$owner, name:$name) {
        nameWithOwner
        pullRequest(number:$number) {
          number url state headRepository { nameWithOwner }
          baseRefName headRefName baseRefOid headRefOid
          baseRef { target { oid } branchProtectionRule { id } } headRef { target { oid } }
          isDraft mergeable mergeStateStatus reviewDecision mergedAt mergeCommit { oid }
          reviewThreads(first:100) { pageInfo { hasNextPage } nodes { isResolved } }
        }
      }
    }
  GRAPHQL

  def initialize(target:, base:, branch:, pr_url:, head:)
    WorkRelayIntake.destination(target, base, 'Merge target')
    WorkRelayIntake.destination(target, branch, 'Merge branch')
    match = %r{\Ahttps://github\.com/#{Regexp.escape(target)}/pull/([1-9][0-9]{0,9})\z}i.match(pr_url.to_s)
    unless match && head.is_a?(String) && SHA.match?(head) && base != branch
      raise WorkRelayIntake::InvalidInput, 'The PR identity or verified merge commit is invalid.'
    end
    @target, @base, @branch, @url, @head = target, base, branch, pr_url, head
    @number = Integer(match[1], 10)
  end

  def inspect_pr
    @eligible_base = nil
    pull = snapshot
    initial = state(pull)
    return initial unless initial['status'] == 'eligible'

    check_policy
    ancestor!(initial.fetch('baseSha'), @head)
    # Checks are a separate lookup; do not associate them with a new ref or a
    # PR whose review state changed during that lookup.
    final = state(snapshot)
    if final['status'] == 'eligible'
      ensure_that(final['baseSha'] == initial['baseSha'], 'The base moved during inspection; revalidate before merging.')
      @eligible_base = final.fetch('baseSha')
    end
    final
  rescue Blocked => e
    { 'status' => 'blocked', 'reason' => e.message }
  rescue KeyError, TypeError, NoMethodError, ArgumentError
    { 'status' => 'blocked', 'reason' => 'GitHub returned incomplete merge evidence.' }
  end

  # The response is advisory, including after timeouts/409s. The caller must
  # inspect again and persist only the independently confirmed remote result.
  def submit
    return false unless @eligible_base && !@attempted

    base = @eligible_base
    @eligible_base = nil
    @attempted = true
    current = snapshot
    return false unless current['state'] == 'OPEN' && state(current) == { 'status' => 'eligible', 'baseSha' => base }

    result = api('--method', 'PUT', "repos/#{@target}/pulls/#{@number}/merge", '--input', '-',
                 input: JSON.generate(sha: @head, merge_method: 'squash'))
    result.is_a?(Hash) && result['merged'] == true && sha?(result['sha'])
  rescue Blocked, KeyError, TypeError, NoMethodError, ArgumentError
    false
  end

  private

  def ensure_that(condition, hint)
    raise Blocked, hint unless condition
  end

  def sha?(value)
    value.is_a?(String) && SHA.match?(value)
  end

  def gh(*args, input: '')
    stdout, _, status = Open3.capture3(ResumePullRequest::GITHUB_ENV, 'gh', *args, stdin_data: input)
    ensure_that(status.success?, 'GitHub request failed; inspect access, required checks and remote state.')
    JSON.parse(stdout)
  rescue JSON::ParserError, SystemCallError, IOError, EncodingError
    raise Blocked, 'Could not read GitHub merge evidence; check access and connectivity.'
  end

  def api(*args, input: '')
    gh('api', '--hostname', 'github.com', *args, input: input)
  end

  def same_name?(actual, expected)
    actual.is_a?(String) && actual.casecmp?(expected)
  end

  def snapshot
    owner, name = @target.split('/')
    result = api('graphql', '--input', '-', input: JSON.generate(query: PR_QUERY, variables: { owner: owner, name: name, number: @number }))
    ensure_that(result.is_a?(Hash) && !result.key?('errors'), 'GitHub returned incomplete PR data.')
    repo = result.dig('data', 'repository')
    p = repo.fetch('pullRequest')
    ensure_that(same_name?(repo['nameWithOwner'], @target) && same_name?(p.dig('headRepository', 'nameWithOwner'), @target) &&
                p['number'].eql?(@number) && same_name?(p['url'], @url) &&
                p['baseRefName'] == @base && p['headRefName'] == @branch, 'The PR target or source no longer matches the handoff.')
    p
  end

  def state(pull)
    unless pull['headRefOid'] == @head
      return { 'status' => 'head_changed', 'reason' => 'PR HEAD differs from the verified commit; reverify and obtain approval for the new HEAD.' }
    end
    case pull.fetch('state')
    when 'MERGED' then confirmed_merge(pull)
    when 'CLOSED' then { 'status' => 'closed' }
    when 'OPEN' then open_state(pull)
    else raise Blocked, 'GitHub did not confirm the PR lifecycle state.'
    end
  end

  def open_state(pull)
    ensure_that(pull['isDraft'] == false && pull['mergeable'] == 'MERGEABLE' && pull['mergeStateStatus'] == 'CLEAN',
                'The PR must be open, non-draft, mergeable and CLEAN.')
    unless pull.dig('headRef', 'target', 'oid') == @head
      return { 'status' => 'head_changed', 'reason' => 'The published head ref does not match the verified head.' }
    end
    base_sha = pull['baseRefOid']
    ensure_that(sha?(base_sha) && pull.dig('baseRef', 'target', 'oid') == base_sha, 'The current base does not match the PR snapshot.')
    ensure_that(pull.fetch('baseRef').fetch('branchProtectionRule').nil?, 'Overlapping classic branch protection requires manual review.')
    review = pull.fetch('reviewDecision')
    threads = pull.fetch('reviewThreads')
    ensure_that([nil, 'APPROVED'].include?(review) && threads.dig('pageInfo', 'hasNextPage') == false &&
                threads['nodes'].is_a?(Array) && threads['nodes'].all? { |n| n['isResolved'] == true },
                'Reviews are pending, unresolved or could not be enumerated.')
    { 'status' => 'eligible', 'baseSha' => base_sha }
  end

  def check_policy
    rules = api("repos/#{@target}/rules/branches/#{URI.encode_www_form_component(@base)}?per_page=100")
    ensure_that(rules.is_a?(Array) && rules.size < 100 && rules.all? { |r| r.is_a?(Hash) && r['type'].is_a?(String) },
                'Cannot enumerate the effective branch rules.')
    ensure_that(rules.none? { |r| r['type'] == 'merge_queue' }, 'A merge queue requires a separate workflow.')
    prs = rules.select { |r| r['type'] == 'pull_request' }
    checks = rules.select { |r| r['type'] == 'required_status_checks' }
    thread_rule = prs.any? { |r| r.dig('parameters', 'required_review_thread_resolution') == true }
    ensure_that(thread_rule && checks.any? { |r| r.dig('parameters', 'strict_required_status_checks_policy') == true },
                'Active resolved-thread and strict up-to-date required-check rulesets are required.')
    # GitHub's merge API has a head guard, not a base/review guard. Only
    # support active rulesets that cannot be bypassed by the authenticated actor.
    ids = rules.map { |r| r['ruleset_id'] }.uniq
    ids.each do |id|
      ensure_that(id.is_a?(Integer) && id.positive?, 'Cannot identify the effective merge ruleset.')
      detail = api("repos/#{@target}/rulesets/#{id}")
      ensure_that(detail.is_a?(Hash) && detail['id'].eql?(id) && detail['enforcement'] == 'active' && detail['bypass_actors'] == [],
                  'Ruleset bypass actors must be visible and empty.')
    end
    names = checks.flat_map { |r| r.fetch('parameters').fetch('required_status_checks').map { |c| c.fetch('context') } }
    ensure_that(!names.empty? && names.all? { |n| n.is_a?(String) && !n.empty? }, 'No identifiable required check contexts.')
    observed = gh('pr', 'checks', @number.to_s, '--repo', "github.com/#{@target}", '--required', '--json', 'name,bucket,state')
    ensure_that(observed.is_a?(Array) &&
                observed.all? { |c| c['bucket'] == 'pass' && c['state'] == 'SUCCESS' } &&
                (names - observed.map { |c| c['name'] }).empty?, 'Required checks are missing, skipped, pending or failing.')
  end

  def ancestor!(ancestor, descendant)
    return if ancestor == descendant
    comparison = api("repos/#{@target}/compare/#{ancestor}...#{descendant}?per_page=1")
    ensure_that(comparison['status'] == 'ahead' && comparison.dig('merge_base_commit', 'sha') == ancestor,
                'GitHub did not confirm the expected commit ancestry.')
  end

  def confirmed_merge(pull)
    merged_sha = pull.dig('mergeCommit', 'oid')
    tip = pull.dig('baseRef', 'target', 'oid')
    ensure_that(sha?(merged_sha) && sha?(tip) && pull['mergedAt'].is_a?(String) && !pull['mergedAt'].empty?,
                'Missing the actual merge commit, remote base or merge timestamp.')
    detail = api("repos/#{@target}/pulls/#{@number}")
    ensure_that(detail['number'].eql?(@number) && same_name?(detail['html_url'], @url) && detail['state'] == 'closed' &&
                detail['merged'] == true && detail['merge_commit_sha'] == merged_sha &&
                detail.dig('head', 'sha') == @head && detail.dig('head', 'ref') == @branch && detail.dig('base', 'ref') == @base &&
                %w[head base].all? { |ref| same_name?(detail.dig(ref, 'repo', 'full_name'), @target) },
                'GitHub did not independently confirm this exact merged PR and commit.')
    ancestor!(merged_sha, tip)
    { 'status' => 'merged', 'mergeSha' => merged_sha }
  end
end
