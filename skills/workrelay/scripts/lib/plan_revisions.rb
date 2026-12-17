# frozen_string_literal: true

# Part of verify.rb. The original plan and every approved successor are create-only.
module WorkRelayVerify
  CHANGE_KEYS = %w[previousPlanSha256 summary reason criteria].freeze
  REVISION_KEYS = %w[schemaVersion task intakeSha256 verifierSkillVersion planVersion createdAt change userApproval].freeze

  module_function

  def approval_log(intake)
    "#{intake.task}.approved-plans.sha256"
  end

  # An independent, append-only list of approved digests is authoritative, not
  # the highest surviving plan file. A missing tail must not revive an old pass.
  def revision_pins(intake)
    prefix = "#{intake.task}.verification-plan@"
    files = Dir.children(intake.records)
    names = files.select { |name| name.start_with?(prefix) }
    return [] if names.empty? && !files.include?(approval_log(intake))

    raw = read_private(File.join(intake.records, approval_log(intake)), 'Approval log')
    pins = raw.lines(chomp: true)
    unless raw.bytesize == pins.size * 65 && pins.all? { |pin| SHA256.match?(pin) }
      raise InvalidInput, 'Invalid verification approval log.'
    end
    expected = Array.new(pins.size) { |index| "#{prefix}#{index + 2}.json" }
    raise InvalidInput, 'Incomplete or ambiguous verification plan history.' unless names.sort == expected.sort

    expected.zip(pins)
  end

  def append_approval(intake, current, digest)
    name = approval_log(intake)
    line = "#{digest}\n"
    if current['planVersion'] == 1
      yield
      return save_private(intake.records, name, line)
    end

    path = File.join(intake.records, name)
    File.open(path, File::RDWR | File::APPEND | File::NOFOLLOW | File::NONBLOCK) do |log|
      stat = log.stat
      unless private_file?(stat) && stat.nlink == 1 && stat.size == (current['planVersion'] - 1) * 65 &&
             stat.size + line.bytesize <= INPUT_LIMIT && log.pread(65, stat.size - 65) == "#{current['planSha256']}\n"
        raise RecordError, 'Cannot safely extend the approval log.'
      end

      yield
      log.write(line)
      log.fsync
    end
  end

  def proposal_for(intake, current, change)
    WorkRelayIntake.object(change, CHANGE_KEYS, 'Plan change')
    unless change['previousPlanSha256'] == current['planSha256']
      raise InvalidInput, 'Plan change has a stale parent. Read the current plan and request a new decision.'
    end
    %w[summary reason].each { |key| WorkRelayIntake.descriptive_text(change[key], 'Plan change summary or reason') }
    extra = change['criteria']
    raise InvalidInput, 'Criteria must be an array.' unless extra.is_a?(Array)

    criteria = validated_criteria(intake.profile_criteria + extra)
    previous = current.fetch('criteria')
    if criteria.sort_by { |c| c['id'] } == previous.sort_by { |c| c['id'] }
      raise InvalidInput, 'The proposal must change verification criteria.'
    end

    # The parent digest binds the proposed change to the task and intake as well.
    { 'proposalSha256' => Digest::SHA256.hexdigest(JSON.generate(change)),
      'previousCriteria' => previous, 'criteria' => criteria, 'change' => change }
  end

  def propose_change(options, intake, current = current_plan(intake))
    raw = WorkRelayIntake.read_regular(options.fetch('--change'), INPUT_LIMIT, 'Plan change')
    proposal = proposal_for(intake, current, json(raw, 'Plan change'))
    if proposal['criteria'].any? { |check| check['required'] && check.key?('runnerCommand') }
      proposal['runnerWarning'] = 'The archived runner cannot certify a revised plan. Required runner checks prevent this revision.'
    end
    proposal
  end

  def validate_approval(approval, proposal)
    WorkRelayIntake.object(approval, %w[proposalSha256 reference], 'User approval')
    WorkRelayIntake.slug(approval['reference'], 'User approval reference')
    return if approval['proposalSha256'] == proposal['proposalSha256']

    raise InvalidInput, 'User approval does not match this proposal. Review the change again.'
  end

  def current_plan(intake)
    criteria, digest = original_plan(intake)
    current = { 'planVersion' => 1, 'planSha256' => digest, 'criteria' => criteria }
    revision_pins(intake).each do |name, pin|
      raw = read_private(File.join(intake.records, name), 'Plan revision')
      digest = Digest::SHA256.hexdigest(raw)
      revision = WorkRelayIntake.object(json(raw, 'Plan revision'), REVISION_KEYS, 'Plan revision')
      version = current['planVersion'] + 1
      unless pin == digest && revision['schemaVersion'].eql?(1) &&
             revision['task'] == intake.task && revision['intakeSha256'] == intake.sha256 &&
             revision['planVersion'].eql?(version) && recorded_time(revision['createdAt'])
        raise InvalidInput, 'Plan revision does not match its digest, intake or version.'
      end

      WorkRelayIntake.version(revision['verifierSkillVersion'], 'Revision verifier skill version')
      proposal = proposal_for(intake, current, revision['change'])
      validate_approval(revision['userApproval'], proposal)
      current = { 'planVersion' => version, 'planSha256' => digest, 'criteria' => proposal['criteria'] }
    end
    current
  rescue SystemCallError, IOError
    raise InvalidInput, 'Cannot read the private plan history.'
  end

  # Shared by record, status, handoff and merge. The existing run format already
  # pins the unique SHA-256 of the plan, even if identical criteria recur later.
  def load_plan(intake)
    current_plan(intake).values_at('criteria', 'planSha256')
  end

  def revise_plan(options, intake, verifier_version)
    current = current_plan(intake)
    proposal = propose_change(options, intake, current)
    raise InvalidInput, proposal['runnerWarning'] if proposal['runnerWarning']
    approval = { 'proposalSha256' => options.fetch('--approve-change'), 'reference' => options.fetch('--approval-ref') }
    validate_approval(approval, proposal)

    version = current['planVersion'] + 1
    revision = { 'schemaVersion' => 1, 'task' => intake.task, 'intakeSha256' => intake.sha256,
                 'verifierSkillVersion' => verifier_version, 'planVersion' => version, 'createdAt' => Time.now.utc.iso8601,
                 'change' => proposal['change'], 'userApproval' => approval }
    content = JSON.pretty_generate(revision) + "\n"
    raise InvalidInput, 'Plan revision is too large.' if content.bytesize > INPUT_LIMIT

    digest = Digest::SHA256.hexdigest(content)
    # Under the shared lock. If interrupted between writes, the mismatch blocks
    # all consumers rather than silently falling back to the previous pass.
    append_approval(intake, current, digest) do
      save_private(intake.records, "#{intake.task}.verification-plan@#{version}.json", content)
    end
    { 'planVersion' => version, 'planSha256' => digest, 'criteria' => proposal['criteria'] }
  end
end
