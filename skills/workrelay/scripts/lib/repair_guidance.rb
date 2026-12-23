# frozen_string_literal: true

require 'timeout'

# Supplement the repair prompt with observations. The acceptance plan, failure
# records, retry logic and provider authority are handled by the caller.
module WorkRelayRepairGuidance
  FEATURES = %w[causes minimal diagnostics].freeze
  MINIMAL = 'Confirm the direct cause and make the smallest complete repair within the approved scope. ' \
            'Preserve passing behavior and verification. Add or revise regression tests when needed. ' \
            'Reuse existing coverage if it already detects the defect.'
  ID = /\A[a-z0-9][a-z0-9-]{0,79}\z/
  PATH = %r{\A[a-zA-Z0-9_][a-zA-Z0-9_.-]*(?:/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)*\z}
  PRIVATE_PATH = %r{
    (?:\A|[/._-])(?:secrets?|credentials?|tokens?|passwords?|private[-_]?(?:key|data)|env|id_(?:rsa|ed25519|ecdsa))
    (?=[/._-]|\z)|\.(?:pem|key|p12|pfx)\z
  }ix
  INDEX_STAT = /\G([^\0]+)\0  ctime: \d+:\d+\n  mtime: (\d+):(\d+)\n  dev: \d+\tino: \d+\n  uid: \d+\tgid: \d+\n  size: (\d+)\tflags: ([0-9a-f]+)\n/
  OUTPUT_LIMIT = 256 * 1024
  MAX_ITEMS = 8
  GIT_ENV = {
    'PATH' => ENV.fetch('PATH', '').split(File::PATH_SEPARATOR).select { |dir| dir.start_with?('/') }.join(File::PATH_SEPARATOR),
    'LC_ALL' => 'C', 'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => File::NULL,
    'GIT_OPTIONAL_LOCKS' => '0', 'GIT_NO_REPLACE_OBJECTS' => '1', 'GIT_NO_LAZY_FETCH' => '1',
    'GIT_ALLOW_PROTOCOL' => ''
  }.freeze

  module_function

  def build(data, workspace:, features: FEATURES)
    failures = failed_criteria(data)
    return {} if failures.empty?

    guidance = {}
    guidance['minimal'] = MINIMAL if features.include?('minimal')
    return guidance unless features.include?('causes') || features.include?('diagnostics')

    changes = changes_since_head(workspace)
    if features.include?('causes')
      causes = possible_causes(failures, changes)
      guidance['causes'] = causes unless causes.empty?
    end
    if features.include?('diagnostics')
      notes = data['notes']
      diagnostics = { 'failedCriteria' => failures.keys.first(MAX_ITEMS) }
      if notes.is_a?(Hash)
        run = notes['lastRun']
        diagnostics['lastRun'] = run if id?(run)
        diagnostics['priorFailedApproaches'] = notes['failures'].length if notes['failures'].is_a?(Array)
      end
      diagnostics['trackedPaths'] = changes.first(MAX_ITEMS) unless changes.empty?
      guidance['diagnostics'] = diagnostics
    end
    guidance
  end

  def id?(value)
    value.is_a?(String) && value.ascii_only? && ID.match?(value)
  end

  def failed_criteria(data)
    ids = Array(data['criteria']).map { |item| item['id'] if item.is_a?(Hash) && id?(item['id']) }.compact
    Array(data['failures']).each_with_object({}) do |item, failures|
      next unless item.is_a?(Hash) && item['status'] == 'fail' && ids.include?(item['id'])

      failures[item['id']] = item['evidence']
    end
  end

  def possible_causes(failures, changes)
    return [] if failures.length < 2 || changes.length != 1

    path = changes.first.fetch('path')
    reference = %r{(?<![a-zA-Z0-9_./-])#{Regexp.escape(path)}(?![a-zA-Z0-9_/-]|\.[a-zA-Z0-9_.-])}
    ids = failures.each_with_object([]) do |(id, evidence), matches|
      matches << id if evidence.is_a?(String) && evidence.valid_encoding? && reference.match?(evidence)
    end
    return [] if ids.empty?

    [{ 'inspectFirst' => path, 'mentionedBy' => ids.first(MAX_ITEMS),
       'reason' => 'Git metadata points to this path and it appears in failure evidence. Confirm whether it explains the failures.' }]
  end

  def shareable_path?(path)
    path && path.bytesize <= 160 && path.ascii_only? && PATH.match?(path) && !PRIVATE_PATH.match?(path)
  end

  def changes_since_head(workspace)
    root = File.realpath(workspace)
    return [] unless git_read(root, 'rev-parse', '--show-toplevel') == "#{root}\n".b

    index = git_read(root, 'ls-files', '--debug', '-z')
    staged = git_read(root, 'diff-index', '--cached', '--name-status', '-z', '--no-renames',
                      '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', 'HEAD', '--')
    return [] unless index && staged

    changes = {}
    staged.split("\0").each_slice(2) do |status, path|
      next unless %w[A D M T U].include?(status) && shareable_path?(path)

      changes[path] = { 'path' => path, 'indexStatus' => status }
    end
    position = 0
    while (entry = INDEX_STAT.match(index, position))
      position = entry.end(0)
      path, seconds, nanos, size, flags = entry.captures
      next unless flags == '0' && shareable_path?(path)

      observation = worktree_observation(root, path, seconds.to_i, nanos.to_i, size.to_i)
      next unless observation

      (changes[path] ||= { 'path' => path })['worktree'] = observation
    end
    position == index.bytesize ? changes.values : []
  rescue SystemCallError, ArgumentError
    []
  end

  def worktree_observation(root, path, seconds, nanos, size)
    full_path = File.join(root, path)
    parent = File.dirname(full_path)
    return unless File.realpath(parent) == parent

    stat = File.lstat(full_path)
    return 'typeChanged' unless stat.file? || stat.symlink?

    # Metadata is only a lead. A rewrite with identical bytes can change mtime.
    return 'metadataChanged' if stat.size != size || stat.mtime.to_i != seconds || stat.mtime.nsec != nanos

    nil
  rescue Errno::ENOENT
    'missing'
  rescue SystemCallError
    nil
  end

  def git_read(root, *args)
    # Plumbing reads only the index or tree. Avoid worktree status and diff
    # commands that can invoke configured filters. Ignore user Git overrides.
    IO.popen([GIT_ENV, 'git', '--no-optional-locks', '-c', 'core.fsmonitor=false', *args],
             chdir: root, unsetenv_others: true, in: File::NULL, err: File::NULL, pgroup: true) do |pipe|
      output = Timeout.timeout(1) { pipe.binmode.read(OUTPUT_LIMIT + 1).to_s }
      if output.bytesize > OUTPUT_LIMIT
        kill_reader(pipe.pid)
        return nil
      end

      pipe.close
      return $?.success? ? output : nil
    rescue Timeout::Error
      kill_reader(pipe.pid)
      nil
    end
  rescue SystemCallError, IOError
    nil
  end

  def kill_reader(pid)
    Process.kill('KILL', -pid)
  rescue Errno::ESRCH
    nil
  end
end
