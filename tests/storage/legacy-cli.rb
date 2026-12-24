# frozen_string_literal: true

# Test-only adapter. Run the original Ruby assertions unmodified. Only replace
# direct CLI calls for the commands in this phase. Ruby reference checks,
# fixture generation, and library probes continue to use their original code.
require 'open3'
require 'rbconfig'

module CandidateCLI
  PORTED = %w[intake request destination route verify manage checkpoint feedback status].freeze
  def capture3(*argv, **kwargs)
    index = argv.first.is_a?(Hash) ? 1 : 0
    cursor = index + 1
    while argv[cursor] == '-r' && %w[verification-clock.rb read-only-guard.rb].include?(File.basename(argv[cursor + 1]))
      cursor += 2
    end
    script = argv[cursor]
    if argv[index] == RbConfig.ruby && script.is_a?(String) && File.basename(File.dirname(script)) == 'scripts'
      command = File.basename(script, '.rb')
      # The evidence suite builds a 0.1.0 receipt by temporarily changing
      # VERSION in its copied skill. Use the historical writer for that input.
      legacy_writer = command == 'intake' && File.read(File.expand_path('../VERSION', File.dirname(script))).strip == '0.1.0'
      if PORTED.include?(command) && !legacy_writer
        guard = File.expand_path('../verification/guard.cjs', __dir__)
        argv[index, cursor + 1 - index] = [ENV.fetch('TEST_NODE'), '--require', guard, ENV.fetch('TEST_CANDIDATE'), command]
        File.open(ENV.fetch('TEST_CALLS'), 'a', 0o600) { |file| file.puts(command) }
      end
    end
    super(*argv, **kwargs)
  end
end

Open3.singleton_class.prepend(CandidateCLI)
