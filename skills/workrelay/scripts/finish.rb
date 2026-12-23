#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'handoff'
require_relative 'lib/decision_notice'

module WorkRelayFinish
  Handoff = WorkRelayHandoff
  Verify = WorkRelayVerify
  InvalidInput = Verify::InvalidInput
  RecordError = Verify::RecordError
  USAGE = <<~TEXT
    Usage: ruby finish.rb --intake RECEIPT.json --provider codex|claude --run RUN
                          --checkout PATH --branch BRANCH
                          [--publish --title TITLE --body-file REVIEWED.md]

    Hand off the latest verified supervisor run without a model call.
    Use --publish only with publication authority and reviewed PR text.
    The default is read-only on GitHub. This command never pushes or merges.
  TEXT

  module_function

  def arguments(args)
    provider = nil
    handoff_args = []
    until args.empty?
      arg = args.shift
      handoff_args << arg
      next if arg == '--publish'

      value = args.shift
      if arg == '--provider'
        unless provider.nil? && WorkRelayNotice::PROVIDERS.include?(value)
          raise InvalidInput, 'Supply one supported supervisor provider.'
        end
        provider = value
        handoff_args.pop
      else
        handoff_args << value
      end
    end
    raise InvalidInput, 'A supervisor provider is required.' unless provider

    [provider, Handoff.arguments(handoff_args)]
  end

  def run(args)
    if [['--help'], ['-h']].include?(args)
      puts USAGE
      return 0
    end

    provider, options = arguments(args)
    intake = Verify.intake_snapshot(options.fetch('--intake'))
    WorkRelayNotice.with_supervisor_lock(intake) do
      status = WorkRelayNotice.read(intake)
      unless status&.values_at('state', 'reason', 'provider', 'run') ==
             ['verified', 'verified', provider, options.fetch('--run')]
        raise InvalidInput, 'Choose the verified run from the selected supervisor.'
      end

      # The existing task lock and completion gate recheck the current plan,
      # latest evidence, feedback stop, destination and publication inputs.
      Handoff.handoff(options, intake)
    end
  rescue InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue RecordError => e
    warn "Error: #{e.message}"
    73
  rescue SystemCallError, IOError, EncodingError, JSON::GeneratorError, ArgumentError
    warn 'Error: Cannot safely process the handoff inputs or private records.'
    74
  end
end

exit WorkRelayFinish.run(ARGV) if $PROGRAM_NAME == __FILE__
