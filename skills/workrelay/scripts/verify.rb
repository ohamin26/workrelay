#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'intake'
require_relative 'lib/plan_revisions'
require 'time'

module WorkRelayVerify
  INPUT_LIMIT = 1024 * 1024
  RECORDED_RUN_LIMIT = 4 * INPUT_LIMIT
  SHA256 = /\A[0-9a-f]{64}\z/
  REVISION = /\A(?:[0-9a-f]{40}|[0-9a-f]{64})\z/
  KINDS = %w[behavior scope].freeze
  STATUSES = %w[pass fail unverified].freeze
  STATES = %w[running interrupted needs_input blocked completed].freeze
  OBSERVATION_SOURCES = %w[command browser git human agent runner].freeze
  OBSERVATION_KEYS = %w[id status reason evidence source evidenceRun].freeze
  RUNNER_KEYS = %w[schemaVersion task intakeSha256 planSha256 criterion run revision command exitCode logSha256].freeze
  INTAKE_KEYS = %w[skillVersion profile task source workspace recordsDir roles verification
                   destination suggestedDestination publicationAuthority].freeze
  CRITERION_KEYS = %w[id kind required method outcome].freeze
  PLAN_KEYS = %w[schemaVersion task intakeSha256 intakeSkillVersion verifierSkillVersion createdAt criteria].freeze
  RESULT_KEYS = %w[planSha256 revision state nextAction checks].freeze
  RUN_KEYS = (RESULT_KEYS + %w[schemaVersion task run intakeSha256 intakeSkillVersion verifierSkillVersion observedAt]).freeze

  USAGE = <<~TEXT
    Usage: ruby verify.rb plan   --intake RECEIPT.json --criteria CRITERIA.json
           ruby verify.rb current --intake RECEIPT.json
           ruby verify.rb propose --intake RECEIPT.json --change CHANGE.json
           ruby verify.rb revise  --intake RECEIPT.json --change CHANGE.json
                                 --approve-change PROPOSAL_SHA256 --approval-ref DECISION_ID
           ruby verify.rb record --intake RECEIPT.json --run RUN --results RESULTS.json

    Freeze criteria or preview a change to the current plan. Only revise after
    explicit user approval of that proposal. Keep plans and proposals private.
    Save private local observations without executing checks or accessing remotes.
    Plan output is private. Record output contains only state and result counts.
  TEXT

  InvalidInput = WorkRelayIntake::InvalidInput
  RecordError = WorkRelayIntake::RecordError
  Intake = Struct.new(:task, :records, :sha256, :profile_criteria, :skill_version, :destination,
                      :workspace, :source, :implementation_method)

  module_function

  def parse_options(args)
    command, *flags = args
    required = case command
               when 'plan' then %w[--intake --criteria]
               when 'current' then %w[--intake]
               when 'propose' then %w[--intake --change]
               when 'revise' then %w[--intake --change --approve-change --approval-ref]
               when 'record' then %w[--intake --run --results]
               else raise InvalidInput, 'Unknown verification command. Use --help for usage.'
               end
    options = {}
    flags.each_slice(2) do |flag, value|
      unless required.include?(flag) && !options.key?(flag) && value && !value.empty? && !value.start_with?('--')
        raise InvalidInput, 'Invalid or repeated option. Use --help for usage.'
      end
      options[flag] = value
    end
    raise InvalidInput, 'A required option is missing. Use --help for usage.' unless options.size == required.size

    [command, options]
  end

  def json(raw, label)
    JSON.parse(raw, object_class: WorkRelayIntake::UniqueKeys, allow_duplicate_key: false)
  rescue JSON::ParserError, InvalidInput
    raise InvalidInput, "#{label} must be valid JSON without duplicate keys."
  end

  def private_file?(stat)
    stat.file? && stat.uid == Process.euid && (stat.mode & 0o777) == 0o600
  end

  def open_private(path, label)
    original = File.lstat(path)
    raise InvalidInput, "#{label} must be a user-owned regular file with mode 0600." unless private_file?(original)

    File.open(path, File::RDONLY | File::NONBLOCK | File::NOFOLLOW) do |io|
      current = io.stat
      unless private_file?(current) && [current.dev, current.ino] == [original.dev, original.ino]
        raise InvalidInput, "#{label} changed while opening it."
      end

      yield io
    end
  rescue SystemCallError, IOError
    raise InvalidInput, "Cannot read #{label.downcase} as a private regular file."
  end

  def read_private(path, label, limit: INPUT_LIMIT)
    open_private(path, label) { |io| WorkRelayIntake.bounded_utf8(io, limit, label) }
  end

  def owned_directory!(path)
    dir = File.lstat(path)
    unless dir.directory? && dir.uid == Process.euid && (dir.mode & 0o022).zero?
      raise InvalidInput, 'Records directory must be user-owned and not writable by others.'
    end
  end

  # Keep the existing handoff lock name: verification, publication, and merge
  # must serialize against the same persistent inode, including across upgrades.
  def with_task_lock(intake)
    owned_directory!(intake.records)
    path = File.join(intake.records, "#{intake.task}.handoff.lock")
    flags = File::RDWR | File::CREAT | File::NONBLOCK | File::NOFOLLOW
    File.open(path, flags, 0o600) do |lock|
      current = lock.stat
      unless private_file?(current) && current.nlink == 1 && lock.flock(File::LOCK_EX | File::LOCK_NB)
        raise RecordError, 'Cannot lock this task; another verification, handoff or merge may be in progress.'
      end

      named = File.lstat(path)
      unless [named.dev, named.ino] == [current.dev, current.ino]
        raise RecordError, 'Task lock changed while opening.'
      end

      yield
    end
  end

  def intake_snapshot(input)
    intake_path = File.expand_path(input)
    records = File.realpath(File.dirname(intake_path))
    owned_directory!(records)
    raw = read_private(File.join(records, File.basename(intake_path)), 'Intake receipt')
    snap = WorkRelayIntake.object(json(raw, 'Intake receipt'), INTAKE_KEYS, 'Intake receipt',
                                  %w[receiptSchemaVersion implementationMethod])
    skill_version = WorkRelayIntake.version(snap['skillVersion'], 'Intake skill version')
    if snap.key?('receiptSchemaVersion')
      schema = snap['receiptSchemaVersion']
      raise InvalidInput, 'Unsupported intake receipt schema.' unless schema.is_a?(Integer) && schema == 1
    elsif skill_version != '0.1.0'
      raise InvalidInput, 'Intake receipt is missing its schema version.'
    end
    task = WorkRelayIntake.slug(snap['task'], 'Intake task')
    unless snap['recordsDir'] == records && File.basename(intake_path) == "#{task}.intake.json" &&
           snap['publicationAuthority'] == 'not_granted'
      raise InvalidInput, 'Intake receipt does not match this task or records directory.'
    end

    profile = WorkRelayIntake.object(snap['profile'], %w[id version], 'Intake profile')
    WorkRelayIntake.slug(profile['id'], 'Intake profile id')
    WorkRelayIntake.version(profile['version'], 'Intake profile version')
    source = WorkRelayIntake.object(snap['source'], %w[type sha256], 'Intake source')
    unless %w[chat file].include?(source['type']) && source['sha256'].is_a?(String) && SHA256.match?(source['sha256'])
      raise InvalidInput, 'Intake source is invalid.'
    end
    workspace = WorkRelayIntake.object(snap['workspace'], %w[mode path], 'Intake workspace')
    unless %w[current directory worktree].include?(workspace['mode']) &&
           WorkRelayIntake.descriptive_text(workspace['path'], 'Intake workspace path').start_with?('/')
      raise InvalidInput, 'Intake workspace is invalid.'
    end
    roles = WorkRelayIntake.object(snap['roles'], %w[implementer verifier], 'Intake roles')
    roles.each_value { |value| WorkRelayIntake.descriptive_text(value, 'Intake role') }
    %w[destination suggestedDestination].each do |field|
      next if snap[field].nil?

      destination = WorkRelayIntake.object(snap[field], %w[target base], 'Intake destination')
      WorkRelayIntake.destination(destination['target'], destination['base'], 'Intake destination')
    end
    method = WorkRelayIntake.implementation_method(snap.fetch('implementationMethod', 'native'),
                                                   'Intake implementation method')
    Intake.new(task, records, Digest::SHA256.hexdigest(raw), profile_criteria(snap['verification']), skill_version,
               snap['destination'], workspace, source, method)
  rescue SystemCallError, IOError
    raise InvalidInput, 'Cannot locate a private intake receipt.'
  end

  def profile_criteria(checks)
    unless checks.is_a?(Array) && !checks.empty?
      raise InvalidInput, 'Intake receipt has no verification criteria.'
    end

    checks.map.with_index(1) do |item, index|
      check = WorkRelayIntake.object(item, %w[method outcome], 'Profile verification criterion')
      check.each_value { |value| WorkRelayIntake.descriptive_text(value, 'Profile verification criterion') }
      { 'id' => "profile-#{index}", 'kind' => 'behavior', 'required' => true }.merge(check)
    end
  end

  def validated_criteria(value)
    raise InvalidInput, 'Criteria must be an array.' unless value.is_a?(Array)

    ids = {}
    value.each do |item|
      check = WorkRelayIntake.object(item, CRITERION_KEYS, 'Criterion', ['runnerCommand'])
      id = WorkRelayIntake.slug(check['id'], 'Criterion id')
      raise InvalidInput, 'Criterion ids must be unique.' if ids[id]

      ids[id] = true
      unless KINDS.include?(check['kind']) && [true, false].include?(check['required'])
        raise InvalidInput, 'Each criterion must have a valid kind and boolean required flag.'
      end
      if check['kind'] == 'scope' && !check['required']
        raise InvalidInput, 'Scope criteria must be required.'
      end
      %w[method outcome].each { |key| WorkRelayIntake.descriptive_text(check[key], 'Criterion method or outcome') }
      if check.key?('runnerCommand')
        command = check['runnerCommand']
        unless command.is_a?(String) && !command.strip.empty? && !command.match?(/[[:cntrl:]&&[^\t]]/)
          raise InvalidInput, 'Runner command must be nonempty single-line text.'
        end
      end
    end
    unless value.any? { |check| check['kind'] == 'scope' }
      raise InvalidInput, 'At least one required scope criterion is needed.'
    end

    value
  end

  def save_private(records, filename, data)
    owned_directory!(records)
    target = File.join(records, filename)
    Tempfile.create('.verification-', records) do |file|
      file.chmod(0o600)
      file.binmode
      file.write(data)
      file.close
      # Atomic, create-only: concurrent writers cannot replace a saved checkpoint.
      File.link(file.path, target)
    end
  rescue Errno::EEXIST
    raise RecordError, 'Verification record already exists; existing records are never overwritten.'
  rescue SystemCallError, IOError
    raise RecordError, 'Cannot safely create the private verification record.'
  end

  def plan_filename(task)
    "#{task}.verification-plan.json"
  end

  def freeze_plan(options, intake, verifier_version)
    raise RecordError, 'Preserve the original plan and revision history.' unless revision_pins(intake).empty?

    raw = WorkRelayIntake.read_regular(options.fetch('--criteria'), INPUT_LIMIT, 'Criteria')
    extra = json(raw, 'Criteria')
    raise InvalidInput, 'Criteria must be an array.' unless extra.is_a?(Array)

    criteria = validated_criteria(intake.profile_criteria + extra)
    plan = { 'schemaVersion' => 1, 'task' => intake.task, 'intakeSha256' => intake.sha256,
             'intakeSkillVersion' => intake.skill_version, 'verifierSkillVersion' => verifier_version,
             'createdAt' => Time.now.utc.iso8601, 'criteria' => criteria }
    content = JSON.pretty_generate(plan) + "\n"
    raise InvalidInput, 'Verification plan is too large.' if content.bytesize > INPUT_LIMIT

    save_private(intake.records, plan_filename(intake.task), content)
    { 'planSha256' => Digest::SHA256.hexdigest(content), 'criteria' => criteria }
  end

  def original_plan(intake)
    raw = read_private(File.join(intake.records, plan_filename(intake.task)), 'Verification plan')
    plan = WorkRelayIntake.object(json(raw, 'Verification plan'), PLAN_KEYS, 'Verification plan')
    unless plan['schemaVersion'].is_a?(Integer) && plan['schemaVersion'] == 1 &&
           plan['task'] == intake.task && plan['intakeSha256'] == intake.sha256 &&
           plan['intakeSkillVersion'] == intake.skill_version
      raise InvalidInput, 'Verification plan does not match the intake receipt.'
    end

    WorkRelayIntake.descriptive_text(plan['createdAt'], 'Plan timestamp')
    WorkRelayIntake.version(plan['verifierSkillVersion'], 'Plan verifier skill version')
    criteria = validated_criteria(plan['criteria'])
    unless criteria.first(intake.profile_criteria.size) == intake.profile_criteria
      raise InvalidInput, 'Verification plan does not contain the frozen profile criteria.'
    end

    [criteria, Digest::SHA256.hexdigest(raw)]
  end

  def private_text(value, label, allow_blank: false)
    unless value.is_a?(String) && (allow_blank || !value.strip.empty?) &&
           !value.match?(/[[:cntrl:]&&[^\t\r\n]]/)
      raise InvalidInput, "#{label} must be text#{allow_blank ? '' : ' and must not be empty'}."
    end
  end

  def runner_receipt_sha(intake, plan_sha, revision, criterion, observation)
    run = WorkRelayIntake.slug(observation['evidenceRun'], 'Runner evidence run')
    id = criterion.fetch('id')
    stem = File.join(intake.records, "#{intake.task}.#{run}.#{id}.runner")
    raw = read_private("#{stem}.json", 'Runner evidence receipt')
    receipt = WorkRelayIntake.object(json(raw, 'Runner evidence receipt'), RUNNER_KEYS, 'Runner evidence receipt')
    unless receipt['schemaVersion'].eql?(1) &&
           receipt.values_at('task', 'intakeSha256', 'planSha256', 'criterion', 'run', 'revision', 'command') ==
           [intake.task, intake.sha256, plan_sha, id, run, revision, criterion.fetch('runnerCommand')]
      raise InvalidInput, 'Runner evidence does not match this task, plan, criterion, command or revision.'
    end

    exit_code = receipt['exitCode']
    unless exit_code.is_a?(Integer) && exit_code.between?(0, 255) &&
           observation['status'] == (exit_code.zero? ? 'pass' : 'fail')
      raise InvalidInput, 'Runner evidence exit status does not match the check result.'
    end

    log_sha = receipt['logSha256']
    unless log_sha.is_a?(String) && SHA256.match?(log_sha)
      raise InvalidInput, 'Runner evidence log digest is invalid.'
    end
    digest = Digest::SHA256.new
    open_private("#{stem}.log", 'Runner evidence log') do |io|
      io.binmode
      buffer = String.new
      digest.update(buffer) while io.read(65_536, buffer)
    end
    unless log_sha == digest.hexdigest
      raise InvalidInput, 'Runner evidence log differs from the receipt.'
    end

    Digest::SHA256.hexdigest(raw)
  end

  def checked_outcomes(criteria, values, intake:, plan_sha:, revision:)
    raise InvalidInput, 'Checks must be an array covering every criterion.' unless values.is_a?(Array)

    known = criteria.each_with_object({}) { |check, map| map[check.fetch('id')] = check }
    observed = {}
    values.each do |item|
      unless item.is_a?(Hash) && STATUSES.include?(item['status'])
        raise InvalidInput, 'Each check needs a valid observation status.'
      end

      detail = item['status'] == 'unverified' ? 'reason' : 'evidence'
      WorkRelayIntake.object(item, ['id', 'status', detail], 'Observation', %w[source evidenceRun])
      id = item['id']
      unless known.key?(id) && !observed.key?(id)
        raise InvalidInput, 'Observation ids must match frozen criteria without duplicates.'
      end

      private_text(item[detail], 'Observation evidence or reason')
      source = item['source']
      if item.key?('source') && !OBSERVATION_SOURCES.include?(source)
        raise InvalidInput, 'Observation source is invalid.'
      end
      criterion = known.fetch(id)
      if source == 'runner'
        unless criterion.key?('runnerCommand') && item['status'] != 'unverified'
          raise InvalidInput, 'Runner evidence requires a frozen runner command and an observed result.'
        end

        item = item.merge('runnerReceiptSha256' => runner_receipt_sha(intake, plan_sha, revision, criterion, item))
      elsif item.key?('evidenceRun')
        raise InvalidInput, 'Only a runner observation can reference a runner evidence run.'
      elsif criterion.key?('runnerCommand') && item['status'] == 'pass'
        raise InvalidInput, 'A check with a frozen runner command can pass only with matching runner evidence.'
      end
      observed[id] = item
    end
    if observed.size != known.size
      raise InvalidInput, 'Checks must be an array covering every criterion.'
    end

    criteria.map { |criterion| criterion.merge(observed.fetch(criterion['id'])) }
  end

  def read_run(intake, run)
    WorkRelayIntake.slug(run, 'Run id')
    raw = read_private(File.join(intake.records, "#{intake.task}.#{run}.verification.json"), 'Verification run',
                       limit: RECORDED_RUN_LIMIT)
    result = WorkRelayIntake.object(json(raw, 'Verification run'), RUN_KEYS, 'Verification run', %w[executionSha256 priorRunCount])
    unless result.values_at('task', 'run', 'intakeSha256', 'intakeSkillVersion') ==
           [intake.task, run, intake.sha256, intake.skill_version] && result['schemaVersion'].eql?(1) &&
           result['planSha256'].is_a?(String) && SHA256.match?(result['planSha256'])
      raise InvalidInput, 'Verification run does not match the intake and frozen plan.'
    end
    WorkRelayIntake.version(result['verifierSkillVersion'], 'Run verifier skill version')
    WorkRelayIntake.descriptive_text(result['observedAt'], 'Run timestamp')
    unless STATES.include?(result['state']) && result['revision'].is_a?(String) && REVISION.match?(result['revision'])
      raise InvalidInput, 'Invalid verification state or revision.'
    end

    private_text(result['nextAction'], 'Next action', allow_blank: result['state'] == 'completed')
    unless result['checks'].is_a?(Array) && result['checks'].all? { |row| row.is_a?(Hash) }
      raise InvalidInput, 'Verification run has invalid observations.'
    end
    result
  end

  def validate_run_checks!(intake, result, criteria)
    observations = result['checks']
    input_checks = observations.map { |row| row.slice(*OBSERVATION_KEYS) }
    checks = checked_outcomes(criteria, input_checks, intake: intake, plan_sha: result['planSha256'], revision: result['revision'])
    raise InvalidInput, 'Verification run does not match the original criteria.' unless checks == observations

    if result['state'] == 'completed' && checks.any? { |row| row['required'] && row['status'] != 'pass' }
      raise InvalidInput, 'Completed verification run does not match the original criteria or a required check did not pass.'
    end
  end

  def completed_run(intake, run)
    criteria, plan_sha = load_plan(intake)
    result = read_run(intake, run)
    unless result['planSha256'] == plan_sha
      raise InvalidInput, 'Verification run does not match the intake and frozen plan.'
    end
    raise InvalidInput, 'Choose a completed verification run for the exact revision.' unless result['state'] == 'completed'

    require_relative 'lib/execution_binding'
    execution, execution_sha = WorkRelayBinding.validated(intake)
    unless result['executionSha256'] == execution_sha
      raise InvalidInput, 'The completed verification run does not pin the selected execution binding. Re-verify in a new run.'
    end
    validate_run_checks!(intake, result, criteria)
    yield execution if block_given?
    result
  end

  def feedback_stop_filename(intake, run)
    "#{intake.task}.#{run}.feedback-stop.json"
  end

  def task_run_ids(intake)
    filename = /\A#{Regexp.escape(intake.task)}\.(.*)\.verification\.json\z/m
    Dir.each_child(intake.records).each_with_object([]) do |name, ids|
      match = filename.match(name.b)
      ids << match[1] if match
    end
  end

  def recorded_time(value)
    time = Time.iso8601(value) if value.is_a?(String) && value.bytesize == 20
    return time if time && time.utc.iso8601 == value
  rescue ArgumentError
    nil
  end

  # A completed run remains historical evidence. Submission additionally needs
  # unique latest recorder time AND no subsequent append under the task lock.
  def ensure_latest!(intake, completed)
    ids = task_run_ids(intake)
    run = completed.fetch('run')
    since = recorded_time(completed.fetch('observedAt'))
    invalid = 'Cannot establish verification order. Preserve and inspect the private records.'
    stale = 'A later or tied verification exists. Re-verify in a new, unambiguous run.'
    raise InvalidInput, invalid unless since && ids.include?(run)

    count = completed['priorRunCount']
    if completed.key?('priorRunCount')
      raise InvalidInput, invalid unless count.is_a?(Integer) && count >= 0 && count < ids.size
      raise InvalidInput, stale unless count == ids.size - 1
    end

    ids.each do |peer|
      next if peer == run

      WorkRelayIntake.slug(peer, 'Run id')
      raw = read_private(File.join(intake.records, "#{intake.task}.#{peer}.verification.json"),
                         'Verification run', limit: RECORDED_RUN_LIMIT)
      other = json(raw, 'Verification run')
      unless other.is_a?(Hash) && other['schemaVersion'].eql?(1) &&
             other.values_at('task', 'run', 'intakeSha256') == [intake.task, peer, intake.sha256]
        raise InvalidInput, invalid
      end
      at = recorded_time(other['observedAt'])
      raise InvalidInput, invalid unless at
      if other.key?('priorRunCount')
        n = other['priorRunCount']
        raise InvalidInput, invalid unless n.is_a?(Integer) && n >= 0 && n < ids.size
        # No append evidence for an old-format selection in mixed history.
        raise InvalidInput, stale unless count && n < count
      end
      raise InvalidInput, stale unless at < since
    end
  end

  def record_run(options, intake, verifier_version)
    run = WorkRelayIntake.slug(options.fetch('--run'), 'Run id')
    criteria, plan_sha = load_plan(intake)
    raw_result = WorkRelayIntake.read_regular(options.fetch('--results'), INPUT_LIMIT, 'Results')
    result = WorkRelayIntake.object(json(raw_result, 'Results'), RESULT_KEYS, 'Results')
    unless result['planSha256'] == plan_sha
      raise InvalidInput, 'Results do not match the frozen verification plan digest.'
    end

    revision = result['revision']
    unless revision.is_a?(String) && REVISION.match?(revision)
      raise InvalidInput, 'Results must identify a 40- or 64-character lowercase hex revision.'
    end

    state = result['state']
    raise InvalidInput, 'Unknown verification state.' unless STATES.include?(state)

    private_text(result['nextAction'], 'Next action', allow_blank: state == 'completed')
    checks = checked_outcomes(criteria, result['checks'], intake: intake, plan_sha: plan_sha, revision: revision)
    if state == 'completed' && checks.any? { |check| check['required'] && check['status'] != 'pass' }
      raise InvalidInput, 'Verification cannot be completed while a required check failed or is unverified.'
    end

    # Count create-only records under the task lock; keep the actual wall clock
    # even when it goes back, so a failed observation can always be recorded.
    private_record = result.merge('schemaVersion' => 1, 'task' => intake.task, 'run' => run,
                                  'intakeSha256' => intake.sha256, 'intakeSkillVersion' => intake.skill_version,
                                  'verifierSkillVersion' => verifier_version, 'observedAt' => Time.now.utc.iso8601,
                                  'priorRunCount' => task_run_ids(intake).size, 'checks' => checks)
    if state == 'completed' || state == 'blocked'
      require_relative 'lib/execution_binding'
      begin
        private_record['executionSha256'] = WorkRelayBinding.validated_sha(intake)
      rescue InvalidInput
        # An unbound failure must still supersede an older pass, but it cannot
        # assign an automatic repair to a subsequently selected owner.
        raise if state == 'completed'
      end
    end
    content = JSON.pretty_generate(private_record) + "\n"
    raise InvalidInput, 'Verification record is too large.' if content.bytesize > RECORDED_RUN_LIMIT

    save_private(intake.records, "#{intake.task}.#{run}.verification.json", content)
    counts = KINDS.each_with_object({}) do |kind, totals|
      totals[kind] = STATUSES.each_with_object({}) { |status, by_status| by_status[status] = 0 }
    end
    checks.each { |check| counts.fetch(check.fetch('kind'))[check.fetch('status')] += 1 }
    { 'state' => state, 'counts' => counts }
  end

  def run(args)
    if args == ['--help'] || args == ['-h']
      puts USAGE
      return 0
    end

    command, options = parse_options(args)
    intake = intake_snapshot(options.fetch('--intake'))
    raw_version = WorkRelayIntake.read_regular(File.expand_path('../VERSION', __dir__), 128, 'Skill version')
    verifier_version = WorkRelayIntake.version(raw_version.strip, 'Verifier skill version')
    payload = case command
              when 'plan' then freeze_plan(options, intake, verifier_version)
              when 'current' then current_plan(intake)
              when 'propose' then propose_change(options, intake)
              when 'revise' then with_task_lock(intake) { revise_plan(options, intake, verifier_version) }
              when 'record' then with_task_lock(intake) { record_run(options, intake, verifier_version) }
              end
    puts JSON.pretty_generate(payload)
    0
  rescue InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue RecordError => e
    warn "Error: #{e.message}"
    73
  rescue SystemCallError, IOError, EncodingError, JSON::GeneratorError, ArgumentError
    warn 'Error: Cannot process the private verification data.'
    74
  end
end

exit WorkRelayVerify.run(ARGV) if $PROGRAM_NAME == __FILE__
