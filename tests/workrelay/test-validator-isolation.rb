# frozen_string_literal: true

require 'socket'
require_relative '../../skills/workrelay/scripts/lib/validator_isolation'

module ValidatorIsolationTest
  Isolation = WorkRelayValidatorIsolation
  PROBE = <<~'RUBY'
    require 'json'
    require 'rbconfig'
    require 'socket'

    def denied
      yield
      false
    rescue Errno::EACCES, Errno::EPERM
      true
    end

    original, private_record, credential, allowed, port = ARGV
    expected = STDIN.read
    abort unless ENV.fetch('WORKRELAY_ISOLATED') == '1'
    abort if ENV.key?('WORKRELAY_TEST_CREDENTIAL')
    abort unless File.binread('input') == expected && File.binread(allowed) == 'explicit resource'
    abort unless denied { File.binread(original) } && denied { File.binwrite(original, 'changed') }
    abort unless denied { File.binread(private_record) } && denied { File.binread(credential) }
    abort unless denied { File.binwrite('input', 'changed') }
    abort unless denied { TCPSocket.new('127.0.0.1', Integer(port)).close }
    link = File.join(ENV.fetch('TMPDIR'), 'link')
    abort unless denied { File.symlink(private_record, link); File.binread(link) }
    abort unless denied { File.link(private_record, File.join(ENV.fetch('TMPDIR'), 'hardlink')) }
    descendant = fork { exit!(denied { Process.setsid } && denied { Process.setpgid(0, 0) } ? 0 : 1) }
    abort unless Process.wait2(descendant).last.success?
    reader, writer = IO.pipe
    child = Process.spawn(RbConfig.ruby, '-e',
                          'abort unless ENV["WORKRELAY_ISOLATED"] == "1"; begin; File.binread(ARGV[0]); abort; rescue Errno::EACCES, Errno::EPERM; print "child confined"; end',
                          private_record, out: writer)
    writer.close
    abort unless reader.read == 'child confined' && Process.wait2(child).last.success?
    scratch = ENV.fetch('TMPDIR')
    File.binwrite(File.join(scratch, 'scratch.txt'), 'allowed')
    puts JSON.generate(scratch: scratch, result: File.binread(File.join(scratch, 'scratch.txt')))
  RUBY
  module_function

  def assert(condition, message)
    raise message unless condition
  end

  def rejects_unavailable
    assert(!Isolation.available?('/nonexistent-workrelay-validator'), 'An unavailable executable was accepted')
    if !RUBY_PLATFORM.include?('darwin')
      runner = WorkRelayProcess.new(Dir.pwd, timeout: 2)
      begin
        Isolation.run(runner, [RbConfig.ruby, '-e', 'abort'], '', snapshot: Dir.pwd)
        raise 'Unsupported isolation executed a validator'
      rescue Isolation::Failure
        # No fallback is allowed after the isolated call was selected.
      end
    end
    puts 'PASS: unsupported isolation is unavailable and does not run the validator'
  end

  def confines_validator
    unless Isolation.available?(RbConfig.ruby)
      raise 'The host did not enable macOS validator isolation' if ENV['WORKRELAY_REQUIRE_ISOLATION'] == '1'

      puts 'SKIP: macOS validator sandbox is unavailable'
      return
    end
    Dir.mktmpdir('workrelay-validator-test-') do |directory|
      root = File.realpath(directory)
      copy = File.join(root, 'copy')
      Dir.mkdir(copy, 0o700)
      candidate = File.join(copy, 'input')
      File.binwrite(candidate, 'committed candidate')
      private_files = %w[original private-record credential].map do |name|
        path = File.join(root, name)
        File.binwrite(path, name)
        path
      end
      allowed = File.join(root, 'permitted resource')
      File.binwrite(allowed, 'explicit resource')
      server = TCPServer.new('127.0.0.1', 0)
      previous = ENV['WORKRELAY_TEST_CREDENTIAL']
      ENV['WORKRELAY_TEST_CREDENTIAL'] = 'synthetic credential'
      process = WorkRelayProcess.new(copy, timeout: 7)
      status, output = Isolation.run(process, [RbConfig.ruby, '-e', PROBE,
                                     *private_files, allowed, server.addr.fetch(1).to_s],
                                     'committed candidate', snapshot: copy, resources: [allowed])
      assert(status.success?, 'The macOS sandbox did not enforce the required validator policy')
      result = JSON.parse(output)
      assert(result['result'] == 'allowed' && !File.exist?(result.fetch('scratch')), 'Scratch isolation or cleanup failed')
      assert(File.binread(candidate) == 'committed candidate', 'The snapshot changed')
      assert(private_files.all? { |path| File.binread(path) == File.basename(path) }, 'A protected file changed')
    ensure
      ENV['WORKRELAY_TEST_CREDENTIAL'] = previous
      server&.close
    end
    puts 'PASS: macOS isolation restricts validator and child file access, inherited credentials and loopback access'
  end
end

ValidatorIsolationTest.rejects_unavailable
ValidatorIsolationTest.confines_validator
