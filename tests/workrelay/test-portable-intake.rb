# frozen_string_literal: true

require 'digest'
require 'fileutils'
require 'json'
require 'open3'
require 'rbconfig'
require 'tmpdir'

# Exercises the shipped skill directory copied out of the development repository.
class PortableIntakeTest
  SKILL = File.expand_path('../../skills/workrelay', __dir__)
  PRIVATE_MARKER = "비공개-원문"
  REQUEST = "Review the draft. Local-only marker: #{PRIVATE_MARKER}\n"
  DEFAULT = { 'target' => 'example/suggested', 'base' => 'main' }.freeze
  CHOSEN = { 'target' => 'other-org/submission', 'base' => 'release/reports' }.freeze
  CHOICE_FLAGS = ['--target', CHOSEN.fetch('target'), '--base', CHOSEN.fetch('base')].freeze

  def initialize(root)
    @skill = File.join(root, 'downloaded skill')
    @cwd = File.join(root, 'source without git')
    @settings = File.join(root, 'profile settings')
    @output = File.join(@settings, 'private records')
    @workspace = File.join(@settings, 'work area')
    @tool_log = File.join(root, 'unexpected tool calls')
    @commands = File.join(root, 'bin')
    @profile_path = File.join(@settings, 'review.json')
    @request_path = File.join(@cwd, 'original draft.md')
    @execute_marker = File.join(root, 'unexpected command execution')

    FileUtils.mkdir_p([@cwd, @settings, @output, @workspace, @commands])
    FileUtils.cp_r(SKILL, @skill)
    File.write(@request_path, REQUEST)
    %w[git gh ssh curl wget tmux pstack omx].each do |name|
      shim = File.join(@commands, name)
      File.write(shim, "#!/bin/sh\nprintf '%s\\n' \"$0\" >> \"$UNEXPECTED_TOOLS\"\nexit 91\n")
      File.chmod(0o700, shim)
    end
    # The system Ruby on macOS uses uname while loading its own RbConfig.
    File.symlink('/usr/bin/uname', File.join(@commands, 'uname')) if File.executable?('/usr/bin/uname')
    @env = { 'PATH' => @commands, 'UNEXPECTED_TOOLS' => @tool_log }
    @script = File.join(@skill, 'scripts', 'intake.rb')
    @version = File.read(File.join(@skill, 'VERSION')).strip
  end

  def profile
    {
      'schemaVersion' => 1,
      'id' => 'review-portable',
      'version' => '2.1.0',
      'sources' => %w[chat file],
      'workspace' => { 'mode' => 'directory', 'path' => 'work area' },
      'recordsDir' => 'private records',
      'roles' => { 'implementer' => 'drafting agent', 'verifier' => 'independent reviewer' },
      'verification' => [{ 'method' => 'compare original and retained copy', 'outcome' => 'original remains byte-for-byte unchanged' }],
      'defaults' => DEFAULT.dup
    }
  end

  def run_cli(*args, task: 'document-review', stdin: REQUEST)
    Open3.capture3(@env, RbConfig.ruby, @script, '--profile', @profile_path, '--task', task,
                   *args, chdir: @cwd, stdin_data: stdin)
  end

  def assert(condition, message)
    raise message unless condition
  end

  def test(name)
    File.write(@profile_path, JSON.generate(profile))
    yield
    raise "external tools called: #{File.read(@tool_log)}" if File.exist?(@tool_log)
    puts "PASS: #{name}"
  end

  def success(*args, **kwargs)
    stdout, stderr, status = run_cli(*args, **kwargs)
    assert(status.success?, "intake exited #{status.exitstatus}: #{stderr}")
    assert(!stdout.b.include?(PRIVATE_MARKER.b) && !stderr.b.include?(PRIVATE_MARKER.b), 'request content was leaked')
    JSON.parse(stdout)
  end

  def rejection(*args, **kwargs)
    stdout, stderr, status = run_cli(*args, **kwargs)
    assert(!status.success?, "intake accepted invalid arguments/profile: #{args.inspect}")
    assert(stdout.empty?, 'invalid input produced an intake payload')
    assert(!stderr.strip.empty?, 'invalid input had no error diagnostic')
    assert(!stderr.b.include?(PRIVATE_MARKER.b), 'error diagnostic disclosed original request')
  end

  def check_relative_paths
    result = success('--chat')
    assert(result.fetch('workspace') == { 'mode' => 'directory', 'path' => File.realpath(@workspace) },
           'workspace path did not resolve against profile')
    assert(result.fetch('recordsDir') == File.realpath(@output), 'records path did not resolve against profile')
    assert(result.fetch('roles') == profile.fetch('roles'), 'roles were lost')
    assert(result.fetch('verification') == profile.fetch('verification'), 'verification methods or outcomes were lost')
  end

  def request(command, task, expected, *args, stdin: REQUEST)
    script = File.join(@skill, 'scripts', 'request.rb')
    path = File.join(@output, "#{task}.intake.json")
    out, err, status = Open3.capture3(@env, RbConfig.ruby, script, command, '--intake', path, *args,
                                    stdin_data: stdin, chdir: @cwd)
    assert([PRIVATE_MARKER, @output, @request_path].none? { |s| (out + err).b.include?(s.b) }, 'request leaked')
    if expected
      assert(JSON.parse(out) == { 'status' => expected } && err.empty?, 'incorrect request result')
      assert(status.success? == %w[retained matched].include?(expected), 'incorrect recovery exit')
    else
      assert(!status.success? && out.empty? && !err.empty?, 'invalid retention accepted')
    end
  end

  def run
    test('chat can select an independent submission repository and branch') do
      result = success('--chat', *CHOICE_FLAGS)
      assert(result.dig('source', 'type') == 'chat', 'chat source was not identified')
      assert(result.fetch('destination') == CHOSEN, 'chat destination was not explicitly selected')
      assert(result.fetch('publicationAuthority') == 'not_granted', 'destination selection granted authority')
      assert(Dir.empty?(@output), 'chat inspection recorded without explicit request')
    end

    test('file intake from a non-Git folder leaves the original unchanged') do
      before = File.binread(@request_path)
      result = success('--file', File.basename(@request_path), '--target', 'another/reports', '--base', 'reviewed')
      assert(result.dig('source', 'type') == 'file', 'file source was not identified')
      assert(result.fetch('destination') == { 'target' => 'another/reports', 'base' => 'reviewed' },
             'file destination was not explicitly selected')
      assert(File.binread(@request_path) == before, 'original request content changed')
      assert(result.dig('source', 'sha256') == Digest::SHA256.hexdigest(before), 'file digest is missing or incorrect')
    end

    test('profile defaults suggest a destination but do not select one or grant authority') do
      draft = success('--chat')
      assert(draft.fetch('destination').nil?, 'profile default was promoted into a destination')
      assert(draft.fetch('suggestedDestination') == DEFAULT, 'profile default is not shown as a suggestion')
      assert(draft.fetch('publicationAuthority') == 'not_granted', 'draft granted publication authority')
    end

    test('profile is usable without a destination suggestion') do
      config = profile
      config.delete('defaults')
      File.write(@profile_path, JSON.generate(config))
      result = success('--chat')
      assert(result.fetch('destination').nil? && result.fetch('suggestedDestination').nil?, 'destination was fabricated')
    end

    test('both shipped profile examples are accepted without copying the rest of WorkRelay') do
      Dir.mkdir(File.join(@settings, 'records'), 0o700)
      %w[development document-review].each do |name|
        FileUtils.cp(File.join(@skill, 'assets', "#{name}.example.json"), @profile_path)
        result = success('--chat')
        assert(result.dig('profile', 'id') == "#{name}-example", 'example profile id was not preserved')
        assert(result.fetch('destination').nil?, 'example implied a publication destination')
        assert(result.fetch('verification').all? { |item| !item.fetch('outcome').strip.empty? },
               'example does not describe an observable verification outcome')
      end
    end

    test('workspace and records paths are relative to profile, not source folder') { check_relative_paths }

    test('profile verification text is descriptive rather than executable') do
      config = profile
      method = "touch '#{@execute_marker}'"
      config['verification'].first['method'] = method
      File.write(@profile_path, JSON.generate(config))
      result = success('--chat')
      assert(result.fetch('verification').first.fetch('method') == method, 'verification description changed')
      assert(!File.exist?(@execute_marker), 'profile verification text was executed')
    end

    test('explicit recording saves both versions without saving the raw request') do
      result = success('--chat', '--record', *CHOICE_FLAGS, task: 'private-receipt')
      path = File.join(@output, 'private-receipt.intake.json')
      record = File.binread(path)
      saved = JSON.parse(record)
      assert(saved.fetch('skillVersion') == @version && result.fetch('skillVersion') == @version,
             'receipt did not record shipped skill version')
      expected_profile = { 'id' => profile.fetch('id'), 'version' => profile.fetch('version') }
      assert(saved.fetch('profile') == expected_profile && result.fetch('profile') == expected_profile,
             'receipt did not record selected profile version')
      assert(saved.fetch('task') == 'private-receipt', 'receipt lost task id')
      assert(result.dig('source', 'sha256') == Digest::SHA256.hexdigest(REQUEST), 'chat digest is missing or incorrect')
      assert(!record.include?(PRIVATE_MARKER.b), 'receipt contains the request body')
      assert((File.stat(path).mode & 0o077).zero?, 'receipt is readable by other users')
    end

    test('recording never replaces an existing receipt or follows its symlink') do
      path = File.join(@output, 'collision.intake.json')
      File.write(path, 'existing receipt')
      rejection('--chat', '--record', task: 'collision')
      assert(File.read(path) == 'existing receipt', 'existing receipt was overwritten')

      link = File.join(@output, 'linked-receipt.intake.json')
      target = File.join(@cwd, 'unrelated.txt')
      File.write(target, 'unrelated content')
      File.symlink(target, link)
      rejection('--chat', '--record', task: 'linked-receipt')
      assert(File.symlink?(link), 'link was replaced')
      assert(File.read(target) == 'unrelated content', 'symlink target was overwritten')
    end

    test('simultaneous recording allows exactly one complete receipt') do
      args = ['--chat', '--record']
      streams = ['first concurrent request', 'second concurrent request']
      attempts = streams.map { |input| Thread.new { run_cli(*args, task: 'same-task', stdin: input) } }.map(&:value)
      assert(attempts.count { |_, _, status| status.success? } == 1, 'concurrent receipt attempts did not produce one winner')
      winner = JSON.parse(attempts.find { |_, _, status| status.success? }.first)
      saved = JSON.parse(File.read(File.join(@output, 'same-task.intake.json')))
      assert(saved.fetch('source') == winner.fetch('source'), 'a competing writer changed or corrupted the receipt')
    end

    test('partial or invalid destination is rejected instead of borrowing profile defaults') do
      rejection('--chat', '--target', 'other/repo')
      rejection('--chat', '--base', 'reports')
      rejection('--chat', '--target', 'https://example.test/other/repo', '--base', 'reports')
      rejection('--chat', '--target', 'other/repo', '--base', 'bad..branch')
    end

    test('each intake requires exactly one source permitted by the profile') do
      rejection
      rejection('--chat', '--file', @request_path)
      config = profile
      config['sources'] = ['chat']
      File.write(@profile_path, JSON.generate(config))
      rejection('--file', @request_path)
    end

    test('malformed, unsupported, or authority-bearing profiles are not accepted') do
      File.write(@profile_path, '{')
      rejection('--chat')
      [
        profile.merge('schemaVersion' => 9),
        profile.merge('permissions' => { 'publish' => true }),
        profile.merge('workspace' => { 'mode' => 'unknown', 'path' => 'work area' }),
        profile.merge('verification' => [{ 'method' => 'compare' }])
      ].each do |config|
        File.write(@profile_path, JSON.generate(config))
        rejection('--chat')
      end
    end

    test('ambiguous duplicate JSON profile keys are rejected') do
      duplicate_profile = JSON.generate(profile).sub(/\A\{/, '{"version":"contradictory",')
      File.write(@profile_path, duplicate_profile)
      rejection('--chat')
    end

    test('recording refuses a writable directory shared with other users') do
      path = File.join(@output, 'world-writable')
      Dir.mkdir(path, 0o700)
      File.chmod(0o777, path)
      File.write(@profile_path, JSON.generate(profile.merge('recordsDir' => path)))
      rejection('--chat', '--record', task: 'should-not-exist')
      assert(Dir.empty?(path), 'unsafe record directory was modified')
    end

    test('task ids cannot address paths outside the record directory') do
      outside = File.join(@settings, 'outside.intake.json')
      rejection('--chat', '--record', task: '../outside')
      assert(!File.exist?(outside), 'unsafe task id wrote outside the configured record directory')
    end

    test('empty or missing original request cannot produce a receipt') do
      before = Dir.children(@output).sort
      rejection('--chat', '--record', stdin: " \n")
      rejection('--file', 'no-such-request.md', '--record')
      assert(Dir.children(@output).sort == before, 'failed intake touched the record directory')
    end
    test('request files must be bounded UTF-8 text') do
      File.binwrite(@request_path, "\xFF\n")
      rejection('--file', @request_path)
      File.binwrite(@request_path, 'x' * (1024 * 1024 + 1))
      rejection('--file', @request_path)
    end

    test('symlinked request is not read or disclosed') do
      File.write(@request_path, REQUEST)
      link = File.join(@cwd, 'linked-request.md')
      File.symlink(@request_path, link)
      rejection('--file', link)
    end

    test('chat retention requires a matching explicit source and stays private across sessions') do
      task = 'chat-recovery'
      success('--chat', '--record', task: task)
      path = File.join(@output, "#{task}.request.txt")
      request('recover', task, 'unavailable')
      request('retain', task, nil, '--file', @request_path)
      request('retain', task, 'mismatch', '--chat', stdin: REQUEST.chomp)
      assert(!File.exist?(path), 'unapproved or changed text was saved')
      request('retain', task, 'retained', '--chat')
      request('retain', task, nil, '--chat')
      request('recover', task, 'matched', stdin: '')
      assert(File.binread(path) == REQUEST.b && (File.stat(path).mode & 0o777) == 0o600, 'changed or exposed copy')
      File.write(path, REQUEST + 'changed')
      request('recover', task, 'mismatch')
      File.unlink(path)
      request('recover', task, 'unavailable')
      File.symlink(@request_path, path)
      request('recover', task, 'unavailable')
    end

    test('file recovery survives loss of the source and refuses public permissions') do
      task = 'file-recovery'
      success('--file', @request_path, '--record', task: task)
      receipt = File.join(@output, "#{task}.intake.json")
      before = File.binread(receipt)
      request('retain', task, 'retained', '--file', @request_path)
      File.unlink(@request_path)
      request('recover', task, 'matched', stdin: '')
      path = File.join(@output, "#{task}.request.txt")
      assert(File.binread(path) == REQUEST.b && File.binread(receipt) == before, 'changed source or intake')
      File.chmod(0o644, path)
      request('recover', task, 'unavailable')
    end

    puts 'Portable intake tests passed'
  end
end

Dir.mktmpdir('workrelay-intake-test-') do |directory|
  PortableIntakeTest.new(File.realpath(directory)).run
end
