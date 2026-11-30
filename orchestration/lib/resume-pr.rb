# frozen_string_literal: true

require 'json'
require 'open3'
require 'optparse'
require 'uri'

# Reconcile one local WorkRelay task with a same-repository GitHub pull request.
# GitHub is the source of truth: this helper does not store or trust a cached PR URL.
class ResumePullRequest
  SHA = /\A[0-9a-f]{40}\z/
  TARGET = %r{\A[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+\z}
  ORIGIN = %r{\A(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)([^/]+/[^/]+)\z}i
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

  def initialize(options)
    @options = options
    @target = options[:target]
    @base = options[:base]
    @head = options[:head]
    @worktree = options[:worktree]
    @verified_head = options[:verified_head]
    @result = {
      status: nil, task: options[:task], branch: @head, worktree: @worktree, prUrl: nil,
      localHead: options[:local_head], remoteHead: nil, prHead: nil, verifiedHead: @verified_head, nextAction: nil
    }
  end

  def run
    verify_local
    verify_repository
    pr = unique_pull
    outcome = reconcile(pr)
    return outcome if outcome
    return result('no_pr', 'No matching PR exists; use --open-pr after verifying and pushing the branch.') unless @options[:open_pr]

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

  private

  def result(state, next_action, code = 0)
    puts JSON.generate(@result.merge(status: state, nextAction: next_action))
    code
  end

  def git(*argv)
    stdout, _, process = Open3.capture3('git', '-C', @worktree, *argv)
    raise Blocked, 'Cannot verify the local Git worktree or origin configuration.' unless process.success?

    stdout
  rescue Errno::ENOENT
    raise Blocked, 'Git is required to verify the worktree and origin.'
  end

  def verify_repository
    urls = [git('remote', 'get-url', '--all', 'origin'), git('remote', 'get-url', '--push', '--all', 'origin')]
    same_origin = urls.all? do |each|
      remotes = each.lines.map(&:chomp)
      name = remotes.length == 1 && ORIGIN.match(remotes.first)&.[](1)
      name && name.sub(/\.git\z/i, '').casecmp?(@target)
    end
    unless same_origin
      raise Blocked, 'The origin fetch and push destinations must both be the requested github.com repository.'
    end

    repo = github("repos/#{@target}")
    raise Blocked, 'The requested repository must be a canonical github.com target.' unless same_repo?(repo)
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
          return result('merged', "The matching PR was already merged; do not create another PR.#{local_note}")
        end

        return result('closed', "The matching PR was closed without merging; review it before making further changes.#{local_note}", 1)
      end
      raise Blocked, 'GitHub returned an unknown pull request state.' unless pull['state'] == 'open'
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
      message = @verified_head ? 'Reuse the matching open PR; no additional PR is needed.' :
                                'Reuse the matching open PR, but obtain verification for the current HEAD.'
      return result(opened_status, message)
    end

    nil
  end

  def open_pull
    body = File.read(@options.fetch(:body_file), encoding: 'UTF-8')
    raise Blocked, 'The PR body file must be valid UTF-8.' unless body.valid_encoding?

    payload = JSON.generate(base: @base, head: @head, title: @options.fetch(:title), body: body)
    verify_repository
    outcome = reconcile(unique_pull(check_other_base: true))
    return outcome if outcome

    verify_local
    unless git('status', '--porcelain', '--untracked-files=all').empty?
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

    pull = unique_pull
    unless pull
      message = 'PR creation could not be confirmed from GitHub. No retry was sent; re-run resume to reconcile.'
      raise Blocked, [message, failure&.message].compact.join(' ')
    end

    number = remember_pull(pull)
    if created.is_a?(Hash) && created['number'].is_a?(Integer) && created['number'] != number
      raise Blocked, 'GitHub returned conflicting PR identities. Inspect the remote; no retry was sent.'
    end
    verify_local
    opened_status = created.is_a?(Hash) && created['number'] == number ? 'created' : 'open'
    reconcile(pull, opened_status: opened_status, after_post: true)
  end
end

options = {}
parser = OptionParser.new do |opts|
  %i[target base head local_head task worktree verified_head title body_file].each do |key|
    opts.on("--#{key.to_s.tr('_', '-')} VALUE") { |value| options[key] = value }
  end
  opts.on('--open-pr') { options[:open_pr] = true }
end

begin
  parser.parse!(ARGV)
  required = %i[target base head local_head task worktree]
  required.concat(%i[title body_file]) if options[:open_pr]
  invalid = required.reject { |key| options[key].is_a?(String) && !options[key].strip.empty? }
  invalid << :target unless ResumePullRequest::TARGET.match?(options[:target].to_s) &&
                           options[:target].to_s.split('/').none? { |part| %w[. ..].include?(part) }
  invalid << :local_head unless ResumePullRequest::SHA.match?(options[:local_head].to_s)
  if options[:verified_head] && !ResumePullRequest::SHA.match?(options[:verified_head])
    invalid << :verified_head
  end
  raise OptionParser::InvalidArgument, "invalid or missing: #{invalid.uniq.join(', ')}" unless invalid.empty?
  raise OptionParser::InvalidArgument, 'unexpected positional arguments' unless ARGV.empty?
  if !options[:open_pr] && (options[:title] || options[:body_file])
    raise OptionParser::InvalidArgument, '--title and --body-file require --open-pr'
  end

  exit ResumePullRequest.new(options).run
rescue OptionParser::ParseError => e
  warn "Error: #{e.message}"
  exit 64
end
