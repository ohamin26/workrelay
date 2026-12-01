#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'handoff'
require_relative 'lib/github_merge'

module WorkRelayMerge
  InvalidInput = WorkRelayVerify::InvalidInput
  RecordError = WorkRelayVerify::RecordError
  REQUIRED = %w[--intake --run --checkout --branch].freeze
  APPROVAL = %w[--approve-pr --approve-head].freeze
  SHA = WorkRelayHandoff::SHA
  USAGE = <<~TEXT
    Usage: ruby merge.rb --intake RECEIPT.json --run RUN --checkout PATH --branch BRANCH
                         [--approve-pr https://github.com/OWNER/REPO/pull/N --approve-head FULL_SHA]

    No GitHub writes by default. Supply both approval arguments only after a
    separate trusted grant for this PR and verified commit. An inconclusive
    submission must be reconciled read-only, never retried automatically.
  TEXT

  module_function

  def arguments(args)
    result = {}
    args.each_slice(2) do |key, value|
      unless (REQUIRED + APPROVAL).include?(key) && !result.key?(key) && value && !value.empty? && !value.start_with?('--')
        raise InvalidInput, 'Invalid or repeated merge option. Use --help for usage.'
      end
      result[key] = value
    end
    unless (REQUIRED - result.keys).empty? && [0, 2].include?((APPROVAL & result.keys).size)
      raise InvalidInput, 'Specify the four required options; an approval requires both the PR URL and full verified HEAD.'
    end
    result
  end

  def stored(intake, name, label)
    raw = WorkRelayVerify.read_private(File.join(intake.records, name), label)
    data = WorkRelayVerify.json(raw, label)
    raise InvalidInput, "#{label} has an invalid schema." unless data.is_a?(Hash) && data['schemaVersion'].eql?(1)

    data
  end

  # Only the newest verification for the task can authorize a write. The recorder
  # has one-second precision; do not guess an order using names, mtimes or directory order.
  def ensure_latest(intake, completed)
    since = Time.iso8601(completed.fetch('observedAt'))
    Dir.children(intake.records).each do |name|
      match = /\A#{Regexp.escape(intake.task)}\.([^.]+)\.verification\.json\z/.match(name)
      next unless match && match[1] != completed.fetch('run')

      WorkRelayIntake.slug(match[1], 'Run id')
      raw = WorkRelayVerify.read_private(File.join(intake.records, name), 'Verification run', limit: WorkRelayVerify::RECORDED_RUN_LIMIT)
      other = WorkRelayVerify.json(raw, 'Verification run')
      unless other.is_a?(Hash) && other['schemaVersion'].eql?(1) &&
             other.values_at('task', 'run', 'intakeSha256') == [intake.task, match[1], intake.sha256] &&
             other['observedAt'].is_a?(String) && Time.iso8601(other['observedAt']) < since
        raise InvalidInput, 'A later, tied or invalid verification exists. Re-verify and hand off a new, unambiguous run.'
      end
    end
  rescue ArgumentError
    raise InvalidInput, 'Cannot establish the order of verification runs.'
  end

  def binding(options, intake)
    completed = WorkRelayVerify.completed_run(intake, options.fetch('--run'))
    ensure_latest(intake, completed)
    head = completed.fetch('revision')
    raise InvalidInput, 'An explicitly selected destination and verified Git commit are required.' unless intake.destination && SHA.match?(head)

    target, base = intake.destination.values_at('target', 'base')
    branch = options.fetch('--branch')
    WorkRelayIntake.destination(target, branch, 'Working branch')
    raise InvalidInput, 'The PR base and working branch must differ.' if base == branch

    pin = { 'schemaVersion' => 1, 'task' => intake.task, 'intakeSha256' => intake.sha256,
            'target' => target, 'base' => base, 'branch' => branch }
    identity = stored(intake, "#{intake.task}.handoff-pr.json", 'PR identity')
    url = identity['prUrl']
    unless stored(intake, "#{intake.task}.handoff-pin.json", 'Handoff pin') == pin &&
           url.is_a?(String) && %r{\Ahttps://github\.com/#{Regexp.escape(target)}/pull/[1-9][0-9]*\z}i.match?(url) &&
           identity == pin.merge('prUrl' => url)
      raise RecordError, 'The handed-off repository, branches or PR identity do not match.'
    end
    result = identity.merge('run' => completed.fetch('run'), 'planSha256' => completed.fetch('planSha256'), 'verifiedHead' => head)
    unless stored(intake, "#{intake.task}.#{completed.fetch('run')}.handoff.json", 'Handoff receipt') == result.merge('status' => 'handed_off')
      raise RecordError, 'The selected run did not hand off this exact PR and verified HEAD.'
    end
    if options.key?('--approve-pr') && options.values_at(*APPROVAL) != [url, head]
      raise InvalidInput, 'Separate approval must match the exact handed-off PR URL and verified commit.'
    end

    checkout = File.realpath(options.fetch('--checkout'))
    ResumePullRequest.new(target: target, base: base, head: branch, local_head: head, verified_head: head,
                          worktree: checkout, portable_handoff: true).verify_checkout!
    result
  end

  def observe(result, status, reason = nil, extra = {})
    summary = result.slice('prUrl', 'verifiedHead').merge('status' => status).merge(extra)
    puts JSON.generate(summary)
    warn "Error: #{reason}" if reason
    status == 'merged' ? 0 : 1
  end

  def report_remote(intake, result, remote_state)
    status = remote_state['status']
    if status != 'merged'
      status = 'blocked' unless %w[head_changed closed blocked].include?(status)
      return observe(result, status, remote_state['reason'] || 'Remote merge conditions are not satisfied.')
    end
    sha = remote_state['mergeSha']
    unless sha.is_a?(String) && SHA.match?(sha)
      return observe(result, 'unconfirmed', 'GitHub did not confirm the actual merge commit.')
    end
    receipt = result.merge('status' => 'merged', 'mergeSha' => sha)
    WorkRelayHandoff.ensure_record(intake.records, "#{intake.task}.#{result.fetch('run')}.merge.json", receipt, create: true)
    observe(result, 'merged', nil, 'mergeSha' => sha)
  end

  def reserve_attempt(intake, result, name, base_sha)
    marker = result.merge('status' => 'attempt_reserved', 'baseSha' => base_sha, 'mergeMethod' => 'squash')
    WorkRelayVerify.save_private(intake.records, name, JSON.pretty_generate(marker) + "\n")
    # Do not transmit a mutation until the one-way marker is on disk.
    File.open(File.join(intake.records, name), File::RDONLY | File::NOFOLLOW, &:fsync)
    File.open(intake.records, File::RDONLY, &:fsync)
  end

  def reconcile(options, intake)
    result = binding(options, intake)
    remote = WorkRelayMergeRemote.new(target: result['target'], base: result['base'], branch: result['branch'],
                                      pr_url: result['prUrl'], head: result['verifiedHead'])
    state = remote.inspect_pr
    return report_remote(intake, result, state) unless state['status'] == 'eligible'

    name = "#{intake.task}.merge-attempt.json"
    if WorkRelayHandoff.exists?(File.join(intake.records, name)) || Dir.children(intake.records).any? { |n| n.start_with?("#{intake.task}.") && n.end_with?('.merge.json') }
      return observe(result, 'unconfirmed', 'An attempt or merge receipt exists but GitHub does not confirm a merge. Inspect it; no new request was sent.')
    end
    return observe(result, 'approval_required', 'No merge requested. Supply a separate trusted approval for this PR and commit.') unless options.key?('--approve-pr')

    # Repeat the gates after the potentially slow first remote lookup, under the
    # same lock as handoff. No write on a changed local binding or remote base.
    fresh = remote.inspect_pr
    return report_remote(intake, result, fresh) unless fresh['status'] == 'eligible'
    unless state['baseSha'].is_a?(String) && SHA.match?(state['baseSha']) && state['baseSha'] == fresh['baseSha']
      return observe(result, 'blocked', 'The base changed or could not be verified. Recheck the new base.')
    end
    current = WorkRelayVerify.intake_snapshot(options.fetch('--intake'))
    raise RecordError, 'The intake or verification changed before merge.' unless current.sha256 == intake.sha256 && binding(options, current) == result

    reserve_attempt(intake, result, name, fresh['baseSha'])
    remote.submit # Mutation acknowledgement is not evidence of the resulting remote state.
    after = remote.inspect_pr
    return report_remote(intake, result, after) if %w[merged head_changed closed].include?(after['status'])

    observe(result, 'unconfirmed', 'The remote merge was not confirmed. Re-run without approval to observe; do not resend.')
  end

  def run(args)
    if [%w[--help], %w[-h]].include?(args)
      puts USAGE
      return 0
    end
    options = arguments(args)
    intake = WorkRelayVerify.intake_snapshot(options.fetch('--intake'))
    WorkRelayHandoff.with_task_lock(intake) { reconcile(options, intake) }
  rescue ResumePullRequest::HeadChanged => e
    puts JSON.generate('status' => 'head_changed')
    warn "Error: #{e.message}"
    1
  rescue ResumePullRequest::Blocked, InvalidInput, RecordError => e
    warn "Error: #{e.message}"
    1
  rescue SystemCallError, IOError, ArgumentError, EncodingError, JSON::GeneratorError
    warn 'Error: Cannot safely process the merge inputs or private records. Inspect the PR before retrying.'
    1
  end
end

exit WorkRelayMerge.run(ARGV) if $PROGRAM_NAME == __FILE__
