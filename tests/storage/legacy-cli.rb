# frozen_string_literal: true

# Test-only adapter. Run the original Ruby assertions unmodified. Only replace
# direct CLI calls for the commands in this phase. Ruby reference checks,
# fixture generation, and library probes continue to use their original code.
require 'open3'
require 'rbconfig'

module CandidateCLI
  PORTED = %w[intake request destination route verify manage checkpoint].freeze
  def capture3(*argv, **kwargs)
    index = argv.first.is_a?(Hash) ? 1 : 0
    script = argv[index + 1]
    if argv[index] == RbConfig.ruby && script.is_a?(String) && File.basename(File.dirname(script)) == 'scripts'
      command = File.basename(script, '.rb')
      if PORTED.include?(command) && !(command == 'verify' && argv[index + 2] == 'record')
        argv[index, 2] = [ENV.fetch('TEST_NODE'), ENV.fetch('TEST_CANDIDATE'), command]
        File.open(ENV.fetch('TEST_CALLS'), 'a', 0o600) { |file| file.puts(command) }
      end
    end
    super(*argv, **kwargs)
  end
end

Open3.singleton_class.prepend(CandidateCLI)
