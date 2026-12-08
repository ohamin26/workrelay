# frozen_string_literal: true

require 'open3'
require_relative '../../skills/workrelay/scripts/verify'

module WorkRelayRunnerEvidence
  module_function

  def git(worktree, *args)
    output, _error, status = Open3.capture3('git', '--no-optional-locks', '-C', worktree, *args)
    raise WorkRelayVerify::InvalidInput, 'Cannot inspect the validation worktree.' unless status.success?

    output
  end

  def revision(worktree, branch)
    head = git(worktree, 'rev-parse', '--verify', 'HEAD').chomp
    unless File.realpath(git(worktree, 'rev-parse', '--show-toplevel').chomp) == File.realpath(worktree) &&
           WorkRelayVerify::REVISION.match?(head) &&
           git(worktree, 'symbolic-ref', 'HEAD').chomp == "refs/heads/#{branch}" &&
           git(worktree, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none').empty?
      raise WorkRelayVerify::InvalidInput, 'Runner evidence requires a clean worktree on the task branch.'
    end

    head
  end

  def snapshot(intake_path, task, worktree, criterion_id, run)
    intake = WorkRelayVerify.intake_snapshot(intake_path)
    WorkRelayIntake.slug(criterion_id, 'Runner evidence criterion')
    WorkRelayIntake.slug(run, 'Runner evidence run')
    unless intake.task == task && File.realpath(intake.workspace.fetch('path')) == File.realpath(worktree)
      raise WorkRelayVerify::InvalidInput, 'The intake must identify this task and worktree.'
    end

    criteria, plan_sha = WorkRelayVerify.load_plan(intake)
    command = criteria.find { |criterion| criterion.fetch('id') == criterion_id }&.fetch('runnerCommand', nil)
    unless command
      raise WorkRelayVerify::InvalidInput, 'The frozen criterion does not specify a runner command.'
    end

    [intake, plan_sha, command]
  end

  def available!(path)
    File.lstat(path)
    raise WorkRelayVerify::RecordError, 'Runner evidence already exists. Choose an unused evidence run ID.'
  rescue Errno::ENOENT
    nil
  end

  def prepare(intake_path, task, worktree, branch, criterion_id, run)
    intake, plan_sha, command = snapshot(intake_path, task, worktree, criterion_id, run)
    commands = WorkRelayVerify.json(STDIN.read, 'Configured validation commands')
    valid_commands = commands.is_a?(Array) && commands.all? do |entry|
      entry.is_a?(String) && !entry.strip.empty? && !entry.match?(/[[:cntrl:]&&[^\t]]/)
    end
    unless valid_commands
      raise WorkRelayVerify::InvalidInput, 'Runner evidence requires single-line configured validation commands.'
    end

    matches = commands.each_index.select { |index| commands[index] == command }
    unless matches.size == 1
      raise WorkRelayVerify::InvalidInput, 'The frozen command must match exactly one configured validation command.'
    end

    stem = File.join(intake.records, "#{task}.#{run}.#{criterion_id}.runner")
    available!("#{stem}.json")
    available!("#{stem}.log")
    puts [revision(worktree, branch), plan_sha, intake.sha256, matches.first + 1].join(' ')
    puts commands
  end

  def assert_revision!(worktree, branch, pinned_revision)
    return if revision(worktree, branch) == pinned_revision

    raise WorkRelayVerify::InvalidInput, 'The validation revision changed; no runner evidence was recorded.'
  end

  def copy_log(source, log)
    flags = File::RDONLY | File::NOFOLLOW | File::NONBLOCK
    File.open(source, flags) do |input|
      unless WorkRelayVerify.private_file?(input.stat)
        raise WorkRelayVerify::InvalidInput, 'The captured runner log is not a private regular file.'
      end

      input.binmode
      IO.copy_stream(input, log)
    end
    log.flush
    Digest::SHA256.file(log.path).hexdigest
  end

  def record(intake_path, task, worktree, branch, criterion_id, run, pinned_revision,
             pinned_plan, pinned_intake, executed_command, exit_text, captured_log)
    intake, = snapshot(intake_path, task, worktree, criterion_id, run)
    WorkRelayVerify.with_task_lock(intake) do
      current, plan_sha, command = snapshot(intake_path, task, worktree, criterion_id, run)
      unless current.sha256 == pinned_intake && plan_sha == pinned_plan && command == executed_command
        raise WorkRelayVerify::InvalidInput, 'The intake, verification plan, or command changed during validation.'
      end

      exit_code = Integer(exit_text, 10)
      unless (0..255).cover?(exit_code)
        raise WorkRelayVerify::InvalidInput, 'The validation command did not return a valid exit code.'
      end

      stem = "#{task}.#{run}.#{criterion_id}.runner"
      log_path = File.join(intake.records, "#{stem}.log")
      available!(log_path)
      available!(File.join(intake.records, "#{stem}.json"))
      Tempfile.create('.runner-evidence-', intake.records) do |log|
        log.chmod(0o600)
        log.binmode
        digest = copy_log(captured_log, log)
        assert_revision!(worktree, branch, pinned_revision)
        receipt = { 'schemaVersion' => 1, 'task' => task, 'intakeSha256' => pinned_intake, 'planSha256' => plan_sha,
                    'criterion' => criterion_id, 'run' => run, 'revision' => pinned_revision, 'command' => command,
                    'exitCode' => exit_code, 'logSha256' => digest }
        File.link(log.path, log_path)
        begin
          WorkRelayVerify.save_private(intake.records, "#{stem}.json", JSON.pretty_generate(receipt) + "\n")
        rescue WorkRelayVerify::RecordError, WorkRelayVerify::InvalidInput
          File.unlink(log_path) if File.identical?(log.path, log_path)
          raise
        end
      end
      puts "Runner evidence recorded: #{stem}.json"
    end
  end
end

begin
  action, *args = ARGV
  case action
  when 'prepare' then WorkRelayRunnerEvidence.prepare(*args)
  when 'check' then WorkRelayRunnerEvidence.assert_revision!(*args)
  when 'record' then WorkRelayRunnerEvidence.record(*args)
  else raise WorkRelayVerify::InvalidInput, 'Unknown runner evidence action.'
  end
rescue WorkRelayVerify::InvalidInput, WorkRelayVerify::RecordError => e
  warn "Error: #{e.message}"
  exit 76
rescue SystemCallError, IOError, ArgumentError
  warn 'Error: cannot safely collect runner evidence.'
  exit 76
end
