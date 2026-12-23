# frozen_string_literal: true

require 'digest'
require 'fileutils'
require 'tmpdir'
require_relative 'supervised_process'

# A host-owned copy for provisional verification. Final verification still runs
# in the original workspace after the provider exits.
class WorkRelayVerificationSnapshot
  Failure = WorkRelayProcess::Failed
  MAX_BYTES = 512 * 1024 * 1024
  MAX_PATHS = 100_000
  MAX_DEPTH = 64

  def self.with(workspace, process: nil, tick: nil, &verify)
    new(workspace, process, tick).with(&verify)
  end

  def self.hidden_entries?(tracked)
    tracked.b.split("\0").any? { |entry| /\A[a-zS] /.match?(entry) }
  end

  def initialize(workspace, process, tick)
    @workspace = File.realpath(workspace)
    @process = process || WorkRelayProcess.new(@workspace)
    @tick = tick
  rescue SystemCallError, ArgumentError
    raise Failure, 'Cannot open verification workspace.', cause: nil
  end

  def with
    Dir.mktmpdir('workrelay-verification-') do |directory|
      directory = File.realpath(directory)
      reject! if directory == @workspace || directory.start_with?(@workspace + '/')

      snapshot = File.join(directory, 'work')
      Dir.mkdir(snapshot, 0o700)
      git_directory = verified_git_directory(@workspace)
      state = git_state(@workspace)
      source = scan(@workspace, copy_to: snapshot)
      import_git(snapshot, state)
      reject! unless git_state(snapshot) == state
      reject! unless unchanged?(source, state, git_directory)
      seal(snapshot)
      saved = scan(snapshot, git_metadata: true)
      candidate = saved.reject { |name, _| name == '.git' || name.start_with?('.git/') }
      reject! unless logical_tree(candidate) == logical_tree(source)

      result = yield snapshot
      reject! unless scan(snapshot, git_metadata: true) == saved && unchanged?(source, state, git_directory)
      result
    ensure
      # Restore permissions on directories so the tmpdir owner can remove
      # its read-only copy. Never chmod a symlink or a file supplied by a check.
      unseal(snapshot) if snapshot
    end
  rescue IOError, SystemCallError, ArgumentError
    raise Failure, 'Cannot copy or verify a stable workspace snapshot.', cause: nil
  end

  private

  def reject!
    raise Failure, 'Verification snapshot was unsafe or changed.'
  end

  def git(directory, *args, input: '', allow_one: false)
    @tick&.call
    path = ENV.fetch('PATH', '').split(File::PATH_SEPARATOR).select { |part| part.start_with?('/') }.join(File::PATH_SEPARATOR)
    env = ['env', '-i', "PATH=#{path}", 'LC_ALL=C', 'GIT_CONFIG_NOSYSTEM=1', 'GIT_CONFIG_GLOBAL=/dev/null',
           'GIT_OPTIONAL_LOCKS=0', 'GIT_NO_REPLACE_OBJECTS=1', 'GIT_NO_LAZY_FETCH=1', 'GIT_ALLOW_PROTOCOL=']
    status, output = @process.call([*env, 'git', '-C', directory, '-c', 'core.fsmonitor=false',
                                    '-c', 'core.hooksPath=/dev/null', *args], input)
    reject! unless status.success? || (allow_one && status.exitstatus == 1)
    status.success? ? output.b : nil
  end

  def git_state(directory)
    reject! unless git(directory, 'rev-parse', '--show-toplevel').chomp == directory.b
    reject! unless git(directory, 'rev-parse', '--is-shallow-repository').chomp == 'false'
    reject! unless git(directory, 'rev-parse', '--shared-index-path').strip.empty?
    format = git(directory, 'rev-parse', '--show-object-format').chomp
    reject! unless %w[sha1 sha256].include?(format)

    head = git(directory, 'rev-parse', '--verify', 'HEAD^{commit}').chomp
    branch = git(directory, 'symbolic-ref', '-q', 'HEAD', allow_one: true)&.chomp
    reject! if branch && !branch.start_with?('refs/heads/')
    refs = git(directory, 'for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads', 'refs/tags')
    stages = git(directory, 'ls-files', '--stage', '-z')
    tracked = git(directory, 'ls-files', '-v', '-z')
    reject! if self.class.hidden_entries?(tracked)
    oid = format == 'sha1' ? /\A[0-9a-f]{40}\z/ : /\A[0-9a-f]{64}\z/
    blobs = stages.split("\0").map do |entry|
      fields, name = entry.split("\t", 2)
      mode, object, stage = fields.split(' ')
      reject! unless name && %w[100644 100755].include?(mode) && oid.match?(object.to_s) && %w[0 1 2 3].include?(stage)

      object
    end
    index = git(directory, 'rev-parse', '--path-format=absolute', '--git-path', 'index').chomp
    {
      format: format, head: head, branch: branch, refs: refs, stages: stages, blobs: blobs,
      index: read_index(index),
      untracked: git(directory, 'ls-files', '--others', '--exclude-standard', '-z')
    }
  end

  def import_git(directory, state)
    git(directory, 'init', '--quiet', '--template=', "--object-format=#{state.fetch(:format)}")
    refs = state.fetch(:refs).lines.map { |line| line.chomp.split(' ', 2) }
    roots = ([state.fetch(:head)] + refs.map(&:first) + state.fetch(:blobs)).uniq
    pack = File.join(directory, '.git', 'objects', 'pack', 'pack')
    git(@workspace, 'pack-objects', '--quiet', '--revs', pack, input: roots.join("\n") + "\n")
    # Git recognizes any index and pack with the same basename.
    refs.each { |id, ref| git(directory, 'update-ref', ref, id) }
    if state[:branch]
      git(directory, 'symbolic-ref', 'HEAD', state.fetch(:branch))
    else
      git(directory, 'update-ref', '--no-deref', 'HEAD', state.fetch(:head))
    end
    File.binwrite(File.join(directory, '.git', 'index'), state.fetch(:index))
  end

  def read_index(path)
    reject! unless File.realpath(path) == path
    before = File.lstat(path)
    reject! unless before.file? && before.nlink == 1 && before.size <= MAX_BYTES

    read_stable(path, before) { |file| file.read(before.size + 1) }
  end

  def verified_git_directory(workspace)
    marker = File.join(workspace, '.git')
    entry = File.lstat(marker)
    reject! unless entry.directory? || (entry.file? && entry.nlink == 1)

    gitdir = git(workspace, 'rev-parse', '--absolute-git-dir').chomp
    stat = File.lstat(gitdir)
    ancestor = File.dirname(workspace)
    allowed = ancestor == '/' || gitdir.start_with?(ancestor + '/')
    # Support ordinary repositories and a separate Git directory within the
    # task root. Linked worktrees and alternate object stores have extra roots.
    reject! unless allowed && stat.directory? && File.realpath(gitdir) == gitdir
    entries = 0
    %w[objects refs].each do |name|
      traverse(File.join(gitdir, name)) do |_, _, _|
        @tick&.call
        entries += 1
        reject! if entries > MAX_PATHS
      end
    end
    linked = %w[commondir objects/info/alternates objects/info/http-alternates].any? do |name|
      File.exist?(File.join(gitdir, name)) || File.symlink?(File.join(gitdir, name))
    end
    reject! if linked

    [entry.dev, entry.ino, gitdir, stat.dev, stat.ino]
  end

  def unchanged?(files, state, git_directory)
    verified_git_directory(@workspace) == git_directory &&
      scan(@workspace) == files && git_state(@workspace) == state
  end

  def logical_tree(manifest)
    # Compare the files the validator will actually see with the source.
    # Directory permissions and file write bits differ by design.
    manifest.transform_values do |(stat, digest)|
      mode = stat[2] & (digest ? 0o170111 : 0o170000)
      [mode, digest]
    end
  end

  def stamp(stat)
    [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtime, stat.ctime]
  end

  def scan(root, copy_to: nil, git_metadata: false)
    manifest = {}
    bytes = 0
    traverse(root, git_metadata: git_metadata) do |path, name, stat|
      @tick&.call
      reject! if manifest.size >= MAX_PATHS
      target = File.join(copy_to, name) if copy_to
      digest = if stat.directory?
                 Dir.mkdir(target, 0o700) if target && !name.empty?
                 nil
               else
                 reject! unless stat.file? && stat.nlink == 1
                 bytes += stat.size
                 reject! if bytes > MAX_BYTES

                 digest_file(path, stat, target)
               end
      manifest[name] = [stamp(stat), digest]
    end
    manifest
  end

  def traverse(root, parent = '', depth = 0, git_metadata: true, &visit)
    reject! if depth > MAX_DEPTH
    path = parent.empty? ? root : File.join(root, parent)
    stat = File.lstat(path)
    reject! unless File.realpath(path) == path && (stat.directory? || stat.file?)
    yield path, parent, stat
    return unless stat.directory?

    Dir.children(path).sort.each do |name|
      next if parent.empty? && !git_metadata && name == '.git'

      # Reject nested Git metadata on the live candidate.
      reject! if !git_metadata && name.casecmp('.git') == 0
      traverse(root, File.join(parent, name).delete_prefix('/'), depth + 1, git_metadata: git_metadata, &visit)
    end
    reject! unless File.realpath(path) == path && stamp(File.lstat(path)) == stamp(stat)
  end

  def read_stable(path, before)
    File.open(path, File::RDONLY | File::NOFOLLOW | File::NONBLOCK) do |source|
      source.binmode
      reject! unless File.realpath(path) == path && stamp(source.stat) == stamp(before)
      result = yield source
      reject! unless stamp(source.stat) == stamp(before) && File.realpath(path) == path &&
                     stamp(File.lstat(path)) == stamp(before)
      result
    end
  end

  def digest_file(path, stat, target)
    hash = Digest::SHA256.new
    size = 0
    read_stable(path, stat) do |source|
      copy = lambda do |output|
        while (chunk = source.read(64 * 1024))
          @tick&.call
          size += chunk.bytesize
          reject! if size > stat.size
          hash.update(chunk)
          output&.write(chunk)
        end
      end
      if target
        File.open(target, File::WRONLY | File::CREAT | File::EXCL, 0o600) { |output| copy.call(output.binmode) }
        File.chmod(0o400 | (stat.mode & 0o111), target)
      else
        copy.call(nil)
      end
    end
    reject! unless size == stat.size
    hash.hexdigest
  end

  def seal(root)
    directories = []
    traverse(root) do |path, _, stat|
      if stat.directory?
        directories << path
      else
        reject! unless stat.nlink == 1
        File.chmod(0o400 | (stat.mode & 0o111), path)
      end
    end
    directories.reverse_each { |path| File.chmod(0o500, path) }
  end

  def unseal(root)
    stat = File.lstat(root)
    return unless stat.directory? && File.realpath(root) == root
    File.chmod(0o700, root)
    Dir.children(root).each { |name| unseal(File.join(root, name)) }
  rescue Errno::ENOENT
    nil
  end
end
