#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'verify'

# Retention is independent of intake, requires explicit consent, and can also
# be used for an older receipt while the exact input is still available.
module WorkRelayRequest
  InvalidInput = WorkRelayVerify::InvalidInput
  USAGE = <<~TEXT
    Usage: ruby request.rb retain --intake RECEIPT.json (--chat | --file PATH)
           ruby request.rb recover --intake RECEIPT.json

    Retain only an authorized, non-sensitive request. Recover checks the
    private TASK.request.txt beside the receipt; it never prints its contents.
  TEXT
  module_function

  def matches?(intake, text)
    Digest::SHA256.hexdigest(text) == intake.source.fetch('sha256')
  end

  def retain(intake, name, args)
    text = if args == ['--chat'] && intake.source['type'] == 'chat'
             WorkRelayIntake.bounded_utf8(STDIN, WorkRelayIntake::REQUEST_LIMIT, 'Chat request')
           elsif args.size == 2 && args.first == '--file' && intake.source['type'] == 'file'
             WorkRelayIntake.read_regular(args.last, WorkRelayIntake::REQUEST_LIMIT, 'File request')
           else
             raise InvalidInput, 'Supply the same request source as the intake.'
           end
    return 'mismatch' unless matches?(intake, text)

    WorkRelayVerify.save_private(intake.records, name, text)
    'retained'
  end

  def recover(intake, name)
    text = WorkRelayVerify.read_private(File.join(intake.records, name), 'Saved request',
                                       limit: WorkRelayIntake::REQUEST_LIMIT)
    matches?(intake, text) ? 'matched' : 'mismatch'
  rescue InvalidInput
    'unavailable'
  end

  def run(args)
    if args == ['--help'] || args == ['-h']
      puts USAGE
      return 0
    end
    command, flag, path, *source = args
    unless flag == '--intake' && path && (command == 'retain' || (command == 'recover' && source.empty?))
      raise InvalidInput, 'Invalid request options. Use --help for usage.'
    end
    intake = WorkRelayVerify.intake_snapshot(path)
    name = "#{intake.task}.request.txt"
    result = command == 'retain' ? retain(intake, name, source) : recover(intake, name)
    puts JSON.generate('status' => result)
    %w[retained matched].include?(result) ? 0 : 1
  rescue InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue WorkRelayVerify::RecordError
    warn 'Error: Cannot create private request. Existing records are never overwritten.'
    73
  rescue SystemCallError, IOError, EncodingError, ArgumentError
    warn 'Error: Cannot safely process local request data.'
    74
  end
end

exit WorkRelayRequest.run(ARGV) if $PROGRAM_NAME == __FILE__
