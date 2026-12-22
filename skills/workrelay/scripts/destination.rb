#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'verify'
require_relative 'lib/destination'

module WorkRelayDestinationCLI
  USAGE = <<~TEXT
    Usage: ruby destination.rb show --intake RECEIPT.json
           ruby destination.rb confirm --intake RECEIPT.json --target OWNER/REPO --base BRANCH

    Confirm a user's explicit first choice only. Show output is private.
    Neither command contacts GitHub or grants publication or merge authority.
  TEXT
  module_function

  def run(args)
    if args == ['--help'] || args == ['-h']
      puts USAGE
      return 0
    end
    command, key, receipt, target_key, target, base_key, base = args
    confirm = command == 'confirm' && args.size == 7 && target_key == '--target' && base_key == '--base'
    unless key == '--intake' && (confirm || (command == 'show' && args.size == 3))
      raise WorkRelayVerify::InvalidInput, 'Invalid destination options. Use --help for usage.'
    end
    intake = WorkRelayVerify.intake_snapshot(receipt)
    result = { 'publicationAuthority' => 'not_granted' }
    if confirm
      WorkRelayDestination.confirm(intake, target, base)
      result['status'] = 'confirmed'
    else
      destination = WorkRelayDestination.resolve(intake)
      result['source'] = intake.destination ? 'intake' : (destination ? 'confirmation' : 'unselected')
      result['intakeSha256'] = intake.sha256
      result['destination'] = destination
    end
    puts JSON.generate(result)
    0
  rescue WorkRelayVerify::InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue WorkRelayVerify::RecordError => e
    warn "Error: #{e.message}"
    73
  rescue SystemCallError, IOError, ArgumentError, EncodingError, JSON::GeneratorError
    warn 'Error: Cannot safely process the private destination.'
    74
  end
end

exit WorkRelayDestinationCLI.run(ARGV) if $PROGRAM_NAME == __FILE__
