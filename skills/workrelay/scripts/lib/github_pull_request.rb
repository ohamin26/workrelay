# frozen_string_literal: true

require 'json'
require 'open3'
require 'uri'
require_relative '../intake'

# Reconcile one local WorkRelay task with a same-repository GitHub pull request.
# GitHub is the source of truth: this helper does not store or trust a cached PR URL.
class ResumePullRequest
  SHA = /\A[0-9a-f]{40}\z/
  TARGET = %r{\A[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+\z}
  ORIGIN = %r{\A(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)([^/]+/[^/]+)\z}i
  BODY_LIMIT = 64 * 1024
  # Preserve normal git config/remote semantics but ignore inherited repository,
  # index, ref and command-line config overrides. Never take optional write locks.
  GIT_OVERRIDES = %w[GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_CONFIG GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT
                     GIT_OBJECT_DIRECTORY GIT_DIR GIT_WORK_TREE GIT_IMPLICIT_WORK_TREE GIT_GRAFT_FILE
                     GIT_INDEX_FILE GIT_REPLACE_REF_BASE GIT_PREFIX GIT_SHALLOW_FILE GIT_COMMON_DIR
                     GIT_NAMESPACE GIT_CEILING_DIRECTORIES GIT_DISCOVERY_ACROSS_FILESYSTEM].freeze
  GITHUB_ENV = { 'GH_PROMPT_DISABLED' => '1', 'GH_NO_UPDATE_NOTIFIER' => '1' }.freeze

  class Blocked < StandardError; end
  class Ambiguous < Blocked; end
  class HeadChanged < Blocked; end
  class ApiFailure < Blocked
    attr_reader :http_status

    def initialize(http_status)
      @http_status = http_status
      super(http_status ? "GitHub lookup failed (HTTP #{http_status}). Check access and retry." :
                          'GitHub request failed. Check gh authentication and connectivity before retrying.')
    end
  end

  attr_reader :observation

  def self.git_read(worktree, *argv)
    env = GIT_OVERRIDES.each_with_object({}) { |key, config| config[key] = nil }
    env.update('GIT_OPTIONAL_LOCKS' => '0', 'GIT_NO_REPLACE_OBJECTS' => '1')
    stdout, _, process = Open3.capture3(env, 'git', '-C', worktree, '-c', 'core.fsmonitor=false', *argv)
    raise Blocked, 'Cannot verify the local Git worktree or origin configuration.' unless process.success?

    stdout
  rescue Errno::ENOENT
    raise Blocked, 'Git is required to verify the worktree and origin.'
  end

  def initialize(options)
    @options = options
    @target = options[:target]
    @base = options[:base]
    @head = options[:head]
    @worktree = options[:worktree]
    @verified_head = options[:verified_head]
    @portable = options[:portable_handoff]
    @result = {
      status: nil, task: options[:task], branch: @head, worktree: @worktree, prUrl: nil,
      localHead: options[:local_head], remoteHead: nil, prHead: nil, verifiedHead: @verified_head, nextAction: nil
    }
  end

  def run
    if @portable
      unless @target.is_a?(String) && TARGET.match?(@target) &&
             @target.split('/').none? { |part| %w[. ..].include?(part) }
        raise Blocked, 'Choose a canonical github.com repository.'
      end
      unless @verified_head.is_a?(String) && SHA.match?(@verified_head)
        raise Blocked, 'A verified Git commit SHA is required for handoff.'
      end
    end

    verify_local
    verify_repository
    pr = unique_pull(check_other_base: @portable)
    outcome = reconcile(pr)
    return outcome if outcome

    unless @options[:open_pr]
      option = @portable ? '--publish' : '--open-pr'
      return result('no_pr', "No matching PR exists; use #{option} after verifying and pushing the branch.", @portable ? 1 : 0)
    end

    open_pull
  rescue Ambiguous => e
    result('ambiguous', e.message, 1)
  rescue HeadChanged => e
    result('head_changed', e.message, 1)
  rescue Blocked => e
    result('blocked', e.message, 1)
  rescue SystemCallError, IOError, EncodingError
    result('blocked', 'Cannot read the worktree or publication inputs. Check local paths and permissions.', 1)
  end

  # Validate the exact checkout independently of any GitHub lookup or mutation.
  def verify_checkout!
    verify_local
    verify_origin
  end

  private

  def result(state, next_action, code = 0)
    @observation = @result.merge(status: state, nextAction: next_action)
    code
  end

  def git(*argv)
    return self.class.git_read(@worktree, *argv) if @portable

    stdout, _, process = Open3.capture3('git', '-C', @worktree, *argv)
    raise Blocked, 'Cannot verify the local Git worktree or origin configuration.' unless process.success?

    stdout
  rescue Errno::ENOENT
    raise Blocked, 'Git is required to verify the worktree and origin.'
  end

  def verify_origin
    urls = [git('remote', 'get-url', '--all', 'origin'), git('remote', 'get-url', '--push', '--all', 'origin')]
    same_origin = urls.all? do |each|
      remotes = each.lines.map(&:chomp)
      name = remotes.length == 1 && ORIGIN.match(remotes.first)&.[](1)
      name && name.sub(/\.git\z/i, '').casecmp?(@target)
    end
    unless same_origin
      raise Blocked, 'The origin fetch and push destinations must both be the requested github.com repository.'
    end
  end

  def verify_repository
    verify_origin
    repo = github("repos/#{@target}")
    raise Blocked, 'The requested repository must be a canonical github.com target.' unless same_repo?(repo)
    if @portable && @options[:open_pr]
      permissions = repo['permissions']
      unless permissions.is_a?(Hash) && permissions['push'] == true
        raise Blocked, 'GitHub did not confirm write access to the requested repository; no PR was opened.'
      end
    end
  end

  def verify_local
    refs_valid = [@base, @head].all? do |branch|
      _, _, status = Open3.capture3('git', 'check-ref-format', "refs/heads/#{branch}")
      status.success?
    end
    unless refs_valid && @base != @head && !@base.start_with?('-') && !@head.start_with?('-')
      raise Blocked, 'Choose distinct, valid base and head branch names.'
    end

    actual_top = git('rev-parse', '--show-toplevel').chomp
    unless File.realpath(actual_top) == File.realpath(@worktree) &&
           git('symbolic-ref', '--quiet', 'HEAD').chomp == "refs/heads/#{@head}"
      raise Blocked, 'The current checkout does not match the recorded task worktree and branch.'
    end

    actual_head = git('rev-parse', '--verify', 'HEAD^{commit}').chomp
    raise Blocked, 'The local Git HEAD is not a GitHub commit SHA.' unless SHA.match?(actual_head)

    if actual_head != @options[:local_head]
      @result[:localHead] = actual_head
      raise HeadChanged, 'The local worktree HEAD changed during resume. Re-run resume and review the current checkout.'
    end

    if @portable
      raise HeadChanged, 'The local worktree HEAD is not the verified commit.' unless actual_head == @verified_head

      verify_clean
    end
  end

  def verify_clean
    args = ['status', '--porcelain', '--untracked-files=all']
    args << '--ignore-submodules=none' if @portable
    unless git(*args).empty?
      raise Blocked, 'The task worktree must be clean before handing off a pull request.'
    end
  end

  def github(*argv, input: '')
    stdout, stderr, process = Open3.capture3(GITHUB_ENV, 'gh', 'api', '--hostname', 'github.com', *argv, stdin_data: input)
    raise ApiFailure, stderr[/\(HTTP (\d{3})\)/, 1] unless process.success?

    JSON.parse(stdout)
  rescue Errno::ENOENT
    raise Blocked, 'GitHub CLI (gh) is required to reconcile a pull request.'
  rescue JSON::ParserError
    raise Blocked, 'GitHub returned an invalid response. Do not create a replacement PR.'
  end

  def same_repo?(object)
    object.is_a?(Hash) && object['full_name'].is_a?(String) && object['full_name'].casecmp?(@target)
  end

  def unique_pull(check_other_base: false)
    owner = @target.split('/').first
    filters = ['-f', 'state=all', '-f', "head=#{owner}:#{@head}", '-f', 'per_page=100']
    filters.concat(['-f', "base=#{@base}"]) unless check_other_base
    pages = github('--paginate', '--slurp', '--method', 'GET', pulls_path, *filters)
    unless pages.is_a?(Array) && !pages.empty? && pages.all? { |page| page.is_a?(Array) }
      raise Blocked, 'Cannot verify that all pull request results were read.'
    end

    matches = pages.flatten(1).select { |pull| matching_pull?(pull, exact_base: !check_other_base) }
    if check_other_base && matches.any? { |pull| pull.dig('base', 'ref') != @base }
      raise Blocked, 'This branch already has a PR against another base. Review the target on GitHub; no PR was opened.'
    end
    if matches.length > 1
      raise Ambiguous, 'Multiple PRs match the same repository, base, and head. Resolve the ambiguity on GitHub.'
    end

    matches.first
  end

  def matching_pull?(pull, exact_base: true)
    unless pull.is_a?(Hash) && pull['base'].is_a?(Hash) && pull['head'].is_a?(Hash) &&
           pull['base']['ref'].is_a?(String) && pull['head']['ref'].is_a?(String)
      raise Blocked, 'GitHub returned a pull request with incomplete branch identity.'
    end
    return false if pull['head']['ref'] != @head || (exact_base && pull['base']['ref'] != @base)

    unless same_repo?(pull['base']['repo']) && pull['head']['repo'].is_a?(Hash) &&
           pull['head']['repo']['full_name'].is_a?(String)
      raise Blocked, 'GitHub returned a pull request with incomplete repository identity.'
    end

    same_repo?(pull['head']['repo'])
  end

  def pulls_path
    "repos/#{@target}/pulls"
  end

  def branch_sha(branch)
    encoded = branch.split('/').map { |part| URI.encode_www_form_component(part) }.join('/')
    reference = github("repos/#{@target}/git/ref/heads/#{encoded}")
    object = reference.is_a?(Hash) && reference['object']
    unless object.is_a?(Hash) && reference['ref'] == "refs/heads/#{branch}" && object['type'] == 'commit' &&
           SHA.match?(object['sha'].to_s)
      raise Blocked, 'GitHub returned an unexpected branch reference.'
    end

    object['sha']
  rescue ApiFailure => e
    raise unless e.http_status == '404'

    nil
  end

  def remember_pull(pull)
    number = pull['number']
    url = pull['html_url']
    sha = pull.dig('head', 'sha')
    unless number.is_a?(Integer) && number.positive? && url.is_a?(String) &&
           url.casecmp?("https://github.com/#{@target}/pull/#{number}") && SHA.match?(sha.to_s)
      raise Blocked, 'GitHub returned an unexpected pull request identity.'
    end

    @result[:prUrl] = url
    @result[:prHead] = sha
    number
  end

  def reconcile(pull, opened_status: 'open', after_post: false)
    @result[:prUrl] = @result[:remoteHead] = @result[:prHead] = nil
    if pull
      number = remember_pull(pull)
      if pull['state'] == 'closed'
        detail = github("#{pulls_path}/#{number}")
        unless matching_pull?(detail) && detail['number'] == number && detail['state'] == 'closed' &&
               [true, false].include?(detail['merged'])
          raise Blocked, 'Pull request state changed during reconciliation; re-run resume.'
        end
        remember_pull(detail)
        if after_post && @result[:prHead] != @verified_head
          return result('head_changed', 'The PR was recorded but its HEAD differs from the verified SHA. Inspect the PR; do not retry.', 1)
        end
        different_local = @result[:prHead] != @result[:localHead]
        local_note = different_local ? ' Local HEAD differs from the terminal PR HEAD; inspect it separately.' : ''
        if detail['merged']
          return result('merged', "The matching PR was already merged; do not create another PR.#{local_note}", @portable ? 1 : 0)
        end

        return result('closed', "The matching PR was closed without merging; review it before making further changes.#{local_note}", 1)
      end
      raise Blocked, 'GitHub returned an unknown pull request state.' unless pull['state'] == 'open'
      if @portable
        return result('draft', 'The matching pull request is a draft, not an open handoff.', 1) if pull['draft'] == true
        raise Blocked, 'GitHub did not confirm a non-draft open pull request; do not hand it off.' unless pull['draft'] == false
      end
    end

    raise Blocked, 'The base branch is missing or inaccessible on GitHub.' unless branch_sha(@base)

    @result[:remoteHead] = branch_sha(@head)
    unless @result[:remoteHead]
      return result('remote_head_missing', 'The matching head branch is not published. Verify the destination before publishing it.', 1)
    end

    heads = [@result[:localHead], @result[:remoteHead], @verified_head, pull && pull.dig('head', 'sha')].compact
    if heads.uniq.length != 1
      return result('head_changed', 'Local, remote, PR, or verified HEAD differ. Inspect and re-verify before publication.', 1)
    end

    if @options[:open_pr] && !@verified_head
      raise Blocked, 'An explicit verified HEAD SHA is required to open a pull request.'
    end

    if pull
      if @portable
        outcome = confirm_open_pull(number)
        return outcome if outcome

        verify_local
      end
      message = @verified_head ? 'Reuse the matching open PR; no additional PR is needed.' :
                                'Reuse the matching open PR, but obtain verification for the current HEAD.'
      return result(opened_status, message)
    end

    nil
  end

  # Read the specific PR after the ref checks so a close, draft, retarget or
  # force-push between listing and reading the refs cannot be treated as success.
  def confirm_open_pull(number)
    detail = github("#{pulls_path}/#{number}")
    unless matching_pull?(detail) && detail['number'] == number && detail['html_url'] == @result[:prUrl]
      raise Blocked, 'The pull request identity changed after lookup; do not hand it off.'
    end
    remember_pull(detail)
    if detail['state'] == 'closed' && [true, false].include?(detail['merged'])
      return result('merged', 'The pull request was merged during handoff; do not create another PR.', 1) if detail['merged']

      return result('closed', 'The pull request was closed during handoff; do not create another PR.', 1)
    end
    raise Blocked, 'GitHub did not confirm the pull request is open.' unless detail['state'] == 'open'

    return result('draft', 'The pull request is a draft, not an open handoff.', 1) if detail['draft'] == true

    raise Blocked, 'GitHub did not confirm a non-draft open pull request.' unless detail['draft'] == false
    if @result[:prHead] != @verified_head
      return result('head_changed', 'The pull request HEAD changed after lookup; re-verify before handing it off.', 1)
    end

    nil
  end

  def reviewed_body
    unless @portable
      body = File.read(@options.fetch(:body_file), encoding: 'UTF-8')
      raise Blocked, 'The PR body file must be valid UTF-8.' unless body.valid_encoding?

      return body
    end

    body = @options[:body]
    if body.nil? && @options[:body_file].is_a?(String)
      body = WorkRelayIntake.read_regular(@options[:body_file], BODY_LIMIT, 'PR body')
    end
    unless body.is_a?(String) && body.encoding == Encoding::UTF_8 && body.valid_encoding? &&
           body.bytesize <= BODY_LIMIT && !body.include?("\0") && !body.strip.empty?
      raise Blocked, 'The reviewed PR body must be nonempty, bounded UTF-8 text.'
    end

    body
  rescue WorkRelayIntake::InvalidInput => e
    raise Blocked, e.message
  end

  def open_pull
    if @portable
      title = @options[:title]
      unless title.is_a?(String) && title.valid_encoding? && title.bytesize <= 256 &&
             !title.strip.empty? && !title.match?(/[[:cntrl:]]/)
        raise Blocked, 'A reviewed PR title is required.'
      end
    end

    payload = JSON.generate(base: @base, head: @head, title: @options.fetch(:title), body: reviewed_body)
    verify_repository
    outcome = reconcile(unique_pull(check_other_base: true))
    return outcome if outcome

    @options[:before_publish]&.call if @portable
    verify_local
    unless @portable || git('status', '--porcelain', '--untracked-files=all').empty?
      raise Blocked, 'The task worktree must be clean before opening a pull request.'
    end

    # GitHub's create API accepts branch names, not a compare-and-set HEAD.
    # Reconcile the result (including a failed response) without a second POST.
    failure = nil
    created = begin
      github('--method', 'POST', pulls_path, '--input', '-', input: payload)
    rescue Blocked => e
      failure = e
      nil
    end

    pull = unique_pull(check_other_base: @portable)
    unless pull
      operation = @portable ? 'handoff' : 'resume'
      message = "PR creation could not be confirmed from GitHub. No retry was sent; re-run #{operation} to reconcile."
      raise Blocked, [message, failure&.message].compact.join(' ')
    end

    number = remember_pull(pull)
    if created.is_a?(Hash) && created['number'].is_a?(Integer) && created['number'] != number
      raise Blocked, 'GitHub returned conflicting PR identities. Inspect the remote; no retry was sent.'
    end
    # Portable reconciliation rechecks the local state after the final remote
    # read; the legacy flow retains its pre-reconcile recheck.
    verify_local unless @portable
    opened_status = created.is_a?(Hash) && created['number'] == number ? 'created' : 'open'
    reconcile(pull, opened_status: opened_status, after_post: true)
  end
end
