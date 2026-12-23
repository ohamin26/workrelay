# frozen_string_literal: true

require 'tmpdir'
require_relative 'supervised_process'

# Confines the in-turn validator and what it spawns. The supervisor supplies
# the executable and any extra read-only resources, never the model.
module WorkRelayValidatorIsolation
  Failure = WorkRelayProcess::Failed
  SANDBOX = '/usr/bin/sandbox-exec'
  MAC_TMP = '/private/tmp'
  SYSTEM_READ = %w[/usr/lib /usr/share /System/Library].freeze
  SYSTEM_GIT = %w[
    /Library/Developer/CommandLineTools/usr/bin/git
    /Applications/Xcode.app/Contents/Developer/usr/bin/git
  ].freeze
  PROBE = <<~'RUBY'
    require 'socket'
    def denied
      yield
      false
    rescue Errno::EACCES, Errno::EPERM
      true
    end
    original = ARGV.fetch(0)
    abort unless ENV['WORKRELAY_ISOLATED'] == '1' && ENV['HOME'] == ENV['TMPDIR']
    abort unless File.binread('readable') == 'snapshot'
    abort unless denied { File.binread(original) }
    abort unless denied { File.binwrite(original, 'changed') }
    abort unless denied { File.binwrite('readable', 'changed') }
    abort unless denied { TCPServer.new('127.0.0.1', 0).close }
    child = fork { exit!(denied { Process.setsid } && denied { Process.setpgid(0, 0) } ? 0 : 1) }
    abort unless Process.wait2(child).last.success?
    File.binwrite(File.join(ENV.fetch('TMPDIR'), 'ok'), 'scratch')
    STDOUT.write('confined')
  RUBY
  private_constant :MAC_TMP, :SYSTEM_READ, :SYSTEM_GIT, :PROBE
  module_function

  def available?(validator)
    return false unless supported_platform? && File.file?(validator) && File.executable?(validator)

    Dir.mktmpdir('workrelay-isolation-probe-', MAC_TMP) do |directory|
      root = File.realpath(directory)
      copy = File.join(root, 'copy')
      original = File.join(root, 'protected')
      Dir.mkdir(copy, 0o700)
      File.binwrite(File.join(copy, 'readable'), 'snapshot')
      File.binwrite(original, 'original')
      process = WorkRelayProcess.new(copy, timeout: 6)
      status, output = run(process, [RbConfig.ruby, '--disable-gems', '-e', PROBE, original], '', snapshot: copy)
      status.success? && output == 'confined' && File.binread(original) == 'original'
    end
  rescue Failure, WorkRelayProcess::TimedOut, SystemCallError, ArgumentError
    false
  end

  def run(process, argv, input, snapshot:, resources: [])
    raise Failure, 'OS-level validator isolation is unavailable.' unless supported_platform?
    raise Failure, 'Expected an absolute validator executable.' unless argv.first&.start_with?('/')

    copy = File.realpath(snapshot)
    raise Failure, 'Expected a validator snapshot directory.' unless File.directory?(copy)

    executable = File.realpath(argv.first)
    ruby = File.realpath(RbConfig.ruby)
    approved = resources.map { |path| File.realpath(path) }
    Dir.mktmpdir('workrelay-validator-', MAC_TMP) do |directory|
      scratch = File.realpath(directory)
      raise Failure, 'The validator scratch directory overlaps its snapshot.' if scratch.start_with?(copy + '/')

      bin = File.join(scratch, 'bin')
      Dir.mkdir(bin, 0o700)
      git = SYSTEM_GIT.find { |candidate| File.file?(candidate) && File.executable?(candidate) }
      programs = [executable, ruby, '/usr/bin/ruby', '/usr/bin/env', '/bin/sh', git].compact.uniq
      File.symlink(ruby, File.join(bin, 'ruby'))
      File.symlink(git, File.join(bin, 'git')) if git
      policy = profile(copy, scratch, programs, approved)
      process.call([SANDBOX, '-p', policy, executable, *argv.drop(1)], input, snapshot: copy,
                   environment: environment(copy, scratch, bin))
    end
  rescue SystemCallError, ArgumentError, TypeError
    raise Failure, 'Could not prepare the isolated validator.', cause: nil
  end

  def supported_platform?
    RUBY_PLATFORM.include?('darwin') && File.file?(SANDBOX) && File.executable?(SANDBOX)
  end

  def environment(copy, scratch, bin)
    {
      'HOME' => scratch, 'TMPDIR' => scratch, 'TMP' => scratch, 'TEMP' => scratch,
      'PATH' => bin, 'PWD' => copy, 'LC_ALL' => 'C', 'TZ' => 'UTC',
      'RUBYOPT' => '--disable-gems',
      'GIT_OPTIONAL_LOCKS' => '0', 'GIT_CONFIG_NOSYSTEM' => '1',
      'GIT_CONFIG_GLOBAL' => '/dev/null', 'GIT_ATTR_NOSYSTEM' => '1', 'GIT_ALLOW_PROTOCOL' => '',
      'WORKRELAY_ISOLATED' => '1'
    }
  end

  def profile(copy, scratch, programs, approved)
    libs = (SYSTEM_READ + [RbConfig::CONFIG.fetch('libdir')]).uniq
    reads = libs.map { |path| filter('subpath', path) }
    reads.concat(approved.map { |path| filter(File.directory?(path) ? 'subpath' : 'literal', path) })
    reads.concat(programs.map { |path| filter('literal', path) })
    reads.concat(%w[/dev/null /dev/random /dev/urandom].map { |path| filter('literal', path) })
    reads << filter('subpath', copy)
    reads << filter('subpath', scratch)
    ancestors = (programs + approved + libs + [copy, scratch]).map { |path| filter('path-ancestors', path) }
    <<~POLICY
      (version 1)
      (deny default)
      (import "dyld-support.sb")
      (allow process-fork)
      ; The supervisor terminates the process group on cancellation and exit.
      (deny syscall-unix (syscall-number SYS_setsid SYS_setpgid))
      (allow process-exec #{programs.map { |path| filter('literal', path) }.join(' ')})
      (allow sysctl-read)
      (allow file-read-metadata file-test-existence #{ancestors.join(' ')})
      (allow file-read* file-test-existence #{reads.join(' ')})
      (allow file-map-executable #{libs.map { |path| filter('subpath', path) }.join(' ')}
        #{programs.map { |path| filter('literal', path) }.join(' ')})
      (allow file-write* #{filter('subpath', scratch)})
      (allow file-write-data (literal "/dev/null"))
      (deny network*)
    POLICY
  end

  def filter(operation, path)
    raise Failure, 'Unsupported path for the isolation profile.' if path.match?(/[[:cntrl:]]/)

    "(#{operation} #{JSON.generate(path)})"
  end
  private_class_method :supported_platform?, :profile, :environment, :filter
end
