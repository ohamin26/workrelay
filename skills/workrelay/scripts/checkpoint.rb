#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'verify'
require_relative 'lib/execution_binding'

# A checkpoint is a replaceable private summary, not a verification record.
module WorkRelayCheckpoint
  Verify = WorkRelayVerify
  InvalidInput = Verify::InvalidInput
  LISTS = %w[decisions remaining additionalRequirements].freeze
  FIELDS = (LISTS + %w[task failures lastCheck lastRun nextAction]).freeze
  KEYS = %w[schemaVersion intakeSha256 executionSha256 planSha256 notes].freeze
  USAGE = <<~TEXT
    Usage: ruby checkpoint.rb save --intake RECEIPT.json --notes NOTES.json
           ruby checkpoint.rb resume --intake RECEIPT.json

    Save a complete replacement summary or check TASK.checkpoint.json for
    private reading. Never starts an agent, grants authority or prints notes.
  TEXT
  module_function

  def validate_notes(intake, notes)
    WorkRelayIntake.object(notes, FIELDS, 'Checkpoint notes')
    raise InvalidInput, 'Notes belong to another task.' unless notes['task'] == intake.task

    LISTS.each do |key|
      raise InvalidInput, 'Expected a list of notes.' unless notes[key].is_a?(Array)

      notes[key].each { |item| Verify.private_text(item, 'Note') }
    end
    raise InvalidInput, 'Expected a list of failed approaches.' unless notes['failures'].is_a?(Array)

    notes['failures'].each do |item|
      WorkRelayIntake.object(item, %w[approach reason], 'Failed approach')
      item.each_value { |value| Verify.private_text(value, 'Failed approach or reason') }
    end
    %w[lastCheck nextAction].each { |key| Verify.private_text(notes[key], 'Last check or next action') }
    WorkRelayIntake.slug(notes['lastRun'], 'Last run') unless notes['lastRun'].nil?
    notes
  end

  def current(intake, notes)
    validate_notes(intake, notes)
    if notes['lastRun']
      last = Verify.read_run(intake, notes['lastRun'])
      Verify.ensure_latest!(intake, last)
    elsif !Verify.task_run_ids(intake).empty?
      raise InvalidInput, 'Identify the latest verification run before resuming.'
    end

    { 'schemaVersion' => 1, 'intakeSha256' => intake.sha256,
      'executionSha256' => WorkRelayBinding.validated_sha(intake),
      'planSha256' => Verify.load_plan(intake).last, 'notes' => notes }
  end

  def read(intake, path)
    raw = Verify.read_private(path, 'Task checkpoint')
    saved = WorkRelayIntake.object(Verify.json(raw, 'Task checkpoint'), KEYS, 'Task checkpoint')
    unless saved['schemaVersion'].eql?(1) && saved['intakeSha256'] == intake.sha256
      raise InvalidInput, 'Checkpoint does not match this intake.'
    end
    validate_notes(intake, saved['notes'])
    saved
  end

  def save(intake, path, file)
    raw = Verify.read_private(file, 'Notes')
    content = JSON.generate(current(intake, Verify.json(raw, 'Notes'))) + "\n"
    raise InvalidInput, 'Checkpoint is too large.' if content.bytesize > Verify::INPUT_LIMIT

    # Never edit a linked target. Check the prior summary belongs to this
    # intake before replacing only its directory entry under the task lock.
    begin
      File.lstat(path)
    rescue Errno::ENOENT
      return Verify.save_private(intake.records, File.basename(path), content)
    end
    read(intake, path)
    Tempfile.create('.checkpoint-', intake.records) do |tmp|
      tmp.chmod(0o600)
      tmp.binmode.write(content)
      tmp.close
      File.rename(tmp.path, path)
    end
  end

  def run(args)
    if args == ['--help'] || args == ['-h']
      puts USAGE
      return 0
    end
    command, option, receipt, flag, file = args
    unless option == '--intake' && ((command == 'resume' && args.size == 3) ||
                                    (command == 'save' && args.size == 5 && flag == '--notes'))
      raise InvalidInput, 'Invalid checkpoint options. Use --help for usage.'
    end
    intake = Verify.intake_snapshot(receipt)
    path = File.join(intake.records, "#{intake.task}.checkpoint.json")
    result = Verify.with_task_lock(intake) do
      if command == 'save'
        save(intake, path, file)
        { 'status' => 'saved' }
      else
        saved = read(intake, path)
        unless saved.eql?(current(intake, saved['notes']))
          raise InvalidInput, 'The execution or plan has changed. Inspect the private records before resuming.'
        end
        { 'status' => 'recovered', 'publicationAuthority' => 'not_granted' }
      end
    end
    puts JSON.generate(result)
    0
  rescue InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue Verify::RecordError => e
    warn "Error: #{e.message}"
    73
  rescue SystemCallError, IOError, EncodingError, ArgumentError, JSON::GeneratorError
    warn 'Error: Cannot safely process the private task checkpoint.'
    74
  end
end

exit WorkRelayCheckpoint.run(ARGV) if $PROGRAM_NAME == __FILE__
