# frozen_string_literal: true

require 'open3'
require_relative '../../skills/workrelay/scripts/lib/verification_snapshot'

module VerificationSnapshotTest
  Snapshot = WorkRelayVerificationSnapshot
  Failure = WorkRelayProcess::Failed
  ENVIRONMENT = { 'GIT_CONFIG_GLOBAL' => File::NULL, 'GIT_CONFIG_NOSYSTEM' => '1',
                  'GIT_OPTIONAL_LOCKS' => '0' }.freeze

  module_function

  def assert(condition, description)
    raise description unless condition
  end

  def git(work, *args)
    output, error, status = Open3.capture3(ENVIRONMENT, 'git', '-C', work, *args, binmode: true)
    assert(status.success?, error)
    output.chomp
  end

  def candidate(separate: false)
    Dir.mktmpdir('workrelay-snapshot-case-') do |root|
      root = File.realpath(root)
      work = File.join(root, 'work')
      Dir.mkdir(work)
      options = separate ? ["--separate-git-dir=#{File.join(root, 'repo')}"] : []
      git(work, 'init', '-q', '--initial-branch=main', *options)
      git(work, 'config', 'user.name', 'WorkRelay fixture')
      git(work, 'config', 'user.email', 'fixture@example.invalid')
      File.write(File.join(work, 'code.txt'), "committed\n")
      File.write(File.join(work, '.gitignore'), "generated.txt\n")
      File.write(File.join(work, 'deleted.txt'), "delete on recovery\n")
      git(work, 'add', '--', 'code.txt', '.gitignore', 'deleted.txt')
      git(work, 'commit', '-qm', 'Initial candidate')
      git(work, 'switch', '-qc', 'feature/recovery')
      File.write(File.join(work, 'ready.sh'), "#!/bin/sh\n")
      File.chmod(0o755, File.join(work, 'ready.sh'))
      git(work, 'add', '--', 'ready.sh')
      git(work, 'commit', '-qm', 'Implement recovery')
      yield work, root
    end
  end

  def rejects
    yield
    raise 'Unsafe snapshot succeeded'
  rescue Failure
    nil
  end

  def preserves_candidate
    candidate(separate: true) do |work, _|
      File.write(File.join(work, 'code.txt'), "staged\n")
      git(work, 'add', '--', 'code.txt')
      File.write(File.join(work, 'code.txt'), "unstaged\n")
      File.unlink(File.join(work, 'deleted.txt'))
      Dir.mkdir(File.join(work, 'empty'))
      File.write(File.join(work, 'untracked.txt'), 'new')
      File.write(File.join(work, 'generated.txt'), 'ignored')
      git(work, 'config', 'remote.fixture.url', 'https://example.invalid/remote')
      git(work, 'branch', 'feature/other', 'main')
      git(work, 'tag', '-a', '-m', 'Fixture reference', 'checkpoint', 'main')
      assert(Snapshot.supported?(work), 'Eligible separate Git directory was rejected')
      tick_count = 0
      pathname = nil
      output = Snapshot.with(work, tick: -> { tick_count += 1 }) do |copy|
        pathname = copy
        assert(!copy.start_with?(work + '/') && File.basename(copy) == 'work', 'Wrong copy location')
        assert(git(work, 'status', '--porcelain') == git(copy, 'status', '--porcelain'), 'Status changed')
        assert(git(copy, 'show', ':code.txt') == 'staged', 'Staged bytes lost')
        assert(File.read(File.join(copy, 'code.txt')) == "unstaged\n", 'Unstaged bytes lost')
        assert(!File.exist?(File.join(copy, 'deleted.txt')), 'Unstaged deletion lost')
        assert(File.directory?(File.join(copy, 'empty')), 'Empty directory lost')
        assert(File.read(File.join(copy, 'generated.txt')) == 'ignored', 'Ignored bytes lost')
        assert(git(copy, 'diff', '--name-only', 'main', '--') == git(work, 'diff', '--name-only', 'main', '--'),
               'Main ref or tree lost')
        assert(git(copy, 'symbolic-ref', 'HEAD') == 'refs/heads/feature/recovery', 'Branch was not copied')
        args = ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads', 'refs/tags']
        assert(git(copy, *args) == git(work, *args), 'Copy lost branches or annotated tags')
        assert(git(copy, 'rev-parse', 'checkpoint^{commit}') == git(work, 'rev-parse', 'main'),
               'Tagged target could not be resolved in the independent copy')
        assert(git(copy, 'remote').empty?, 'Source remotes copied to the snapshot')
        assert((File.stat(File.join(copy, 'ready.sh')).mode & 0o777) == 0o511, 'Executable mode changed')
        assert((File.stat(copy).mode & 0o777) == 0o500, 'Snapshot directory is writable')
        :approved
      end
      assert(output == :approved && tick_count.positive?, 'Block result or cancellation checks lost')
      assert(!File.exist?(pathname), 'Snapshot was not removed')
    end
    puts 'PASS: self-contained snapshot of a staged and unstaged candidate with a separate Git directory'
  end

  def detached
    candidate do |work, _|
      head = git(work, 'rev-parse', 'HEAD')
      git(work, 'checkout', '-q', '--detach', head)
      Snapshot.with(work) do |copy|
        assert(git(copy, 'rev-parse', 'HEAD') == head, 'Detached commit changed')
        assert(git(copy, 'branch', '--show-current').empty?, 'Detached commit gained a branch')
      end
    end
    puts 'PASS: snapshot preserves a detached Git revision'
  end

  def unsafe_files
    candidate do |work, root|
      outside = File.join(root, 'outside')
      File.write(outside, 'private fixture')
      unsafe = File.join(work, 'unsafe')
      [-> { File.symlink(outside, unsafe) }, -> { File.link(outside, unsafe) }, -> { File.mkfifo(unsafe) }].each do |create|
        create.call
        assert(!Snapshot.supported?(work), 'Unsafe topology reported as eligible')
        rejects { Snapshot.with(work) { raise 'Validator saw unsafe file' } }
        File.unlink(unsafe)
      end
      assert(File.read(outside) == 'private fixture', 'Original file changed')
    end
    puts 'PASS: snapshot refuses symbolic links, hard links and special files'
  end

  def drift
    candidate do |work, _|
      path = nil
      rejects do
        Snapshot.with(work) do |copy|
          path = copy
          filename = File.join(copy, '.git', 'HEAD')
          File.chmod(0o600, filename)
          File.write(filename, "ref: refs/heads/main\n")
        end
      end
      assert(!File.exist?(path), 'Changed snapshot was not removed')
      rejects do
        Snapshot.with(work) do |copy|
          path = copy
          File.write(File.join(work, 'code.txt'), "concurrent change\n")
        end
      end
      assert(!File.exist?(path), 'Snapshot of a changed worktree was not removed')
      rejects do
        Snapshot.with(work) do |copy|
          path = copy
          filename = File.join(work, 'code.txt')
          bytes = File.binread(filename)
          timestamps = File.stat(filename)
          File.binwrite(filename, 'temporarily changed')
          File.binwrite(filename, bytes)
          File.utime(timestamps.atime, timestamps.mtime, filename)
        end
      end
      assert(!File.exist?(path), 'Snapshot of a temporarily changed worktree was not removed')
      rejects do
        Snapshot.with(work) do |copy|
          path = copy
          git(work, 'add', '--', 'code.txt')
        end
      end
      assert(!File.exist?(path), 'Snapshot of a changed index was not removed')
    end
    puts 'PASS: snapshot refuses changes to copied Git metadata, live worktree and live index including restored bytes'
  end

  def scope_parity
    candidate do |work, root|
      excluded = File.join(work, 'local-only.txt')
      exclude_file = File.join(work, '.git', 'info', 'exclude')
      File.write(excluded, 'excluded locally')
      File.write(exclude_file, "local-only.txt\n")
      assert(git(work, 'ls-files', '--others', '--exclude-standard').empty?, 'Fixture path was not excluded')
      assert(!Snapshot.supported?(work), 'Preflight ignored source-local exclusions')
      rejects { Snapshot.with(work) { raise 'Locally excluded file became untracked' } }
      File.unlink(excluded)
      %w[assume-unchanged skip-worktree].each do |flag|
        git(work, 'update-index', "--#{flag}", '--', 'code.txt')
        assert(!Snapshot.supported?(work), 'Hidden tracked file reported as eligible')
        rejects { Snapshot.with(work) { raise 'A hidden tracked file was accepted' } }
        git(work, 'update-index', "--no-#{flag}", '--', 'code.txt')
      end
      %w[objects refs].each do |name|
        inside = File.join(work, '.git', name)
        outside = File.join(root, name)
        File.rename(inside, outside)
        File.symlink(outside, inside)
        rejects { Snapshot.with(work) { raise 'A linked Git metadata tree was accepted' } }
        File.unlink(inside)
        File.rename(outside, inside)
      end
      assert(Snapshot.with(work) { :unchanged } == :unchanged, 'Restored Git metadata was rejected')
    end
    puts 'PASS: snapshot refuses Git scope mismatches, hidden index entries and linked metadata trees'
  end

  def preflight
    candidate do |work, root|
      index = File.join(work, '.git', 'index')
      index_stamp = File.stat(index).mtime
      assert(Snapshot.supported?(work), 'Eligible Git directory was rejected')
      assert(File.stat(index).mtime == index_stamp, 'Preflight changed the index')
      slow = Object.new
      slow.define_singleton_method(:call) { |*| raise WorkRelayProcess::TimedOut }
      assert(!Snapshot.supported?(work, process: slow), 'Preflight timeout was not handled')
      large = File.join(work, '.git', 'objects', 'info', 'size-fixture')
      File.open(large, 'wb') { |file| file.truncate(Snapshot::MAX_BYTES) }
      assert(!Snapshot.supported?(work), 'Preflight ignored the Git object store in the size limit')
      File.unlink(large)

      git(work, 'update-index', '--split-index')
      assert(!Snapshot.supported?(work), 'Split index reported as eligible')
      rejects { Snapshot.with(work) { raise 'Split index reached the validator' } }
      git(work, 'update-index', '--no-split-index')

      linked = File.join(root, 'linked')
      git(work, 'worktree', 'add', '--quiet', '--detach', linked)
      assert(!Snapshot.supported?(linked), 'Linked worktree reported as eligible')
      rejects { Snapshot.with(linked) { raise 'Linked worktree reached the validator' } }

      shallow = File.join(root, 'shallow')
      git(work, 'clone', '--quiet', '--depth=1', '--no-local', work, shallow)
      assert(!Snapshot.supported?(shallow), 'Shallow repository reported as eligible')
      rejects { Snapshot.with(shallow) { raise 'Shallow history reached the validator' } }
    end
    puts 'PASS: read-only eligibility check rejects shallow, linked and split-index layouts'
  end
end

VerificationSnapshotTest.preserves_candidate
VerificationSnapshotTest.detached
VerificationSnapshotTest.unsafe_files
VerificationSnapshotTest.drift
VerificationSnapshotTest.scope_parity
VerificationSnapshotTest.preflight
