#!/usr/bin/env ruby
# frozen_string_literal: true

require 'digest'
require 'json'
require 'tempfile'

module WorkRelayIntake
  PROFILE_LIMIT = 64 * 1024
  REQUEST_LIMIT = 1024 * 1024
  SLUG = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
  IMPLEMENTATION_METHODS = %w[native pstack].freeze
  VERSION = /\A[A-Za-z0-9][A-Za-z0-9._+-]{0,63}\z/
  TARGET = %r{\A[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/[A-Za-z0-9_.-]+\z}
  BASE = %r{\A[A-Za-z0-9_][A-Za-z0-9_./-]*\z}
  USAGE = <<~TEXT
    Usage: ruby intake.rb --profile PROFILE.json --task TASK (--chat | --file PATH)
                          [--target OWNER/REPO --base BRANCH] [--record]

    Read a UTF-8 request (stdin with --chat), validate the profile and print a
    local intake snapshot. No remote access or publication is performed.
    --record also saves the snapshot without replacing an existing task record.
  TEXT

  class InvalidInput < StandardError; end
  class RecordError < StandardError; end

  class UniqueKeys < Hash
    def []=(key, value)
      raise InvalidInput, 'Profile contains a duplicate JSON key.' if key?(key)

      super
    end
  end

  module_function

  def read_options(args)
    options = {}
    until args.empty?
      flag = args.shift
      case flag
      when '--chat', '--record'
        value = true
      when '--profile', '--task', '--file', '--target', '--base'
        value = args.shift
        raise InvalidInput, 'An option is missing its value.' if value.nil? || value.empty? || value.start_with?('--')
      else
        raise InvalidInput, 'Unrecognized argument. Use --help for usage.'
      end
      raise InvalidInput, 'Options cannot be repeated.' if options.key?(flag)

      options[flag] = value
    end
    raise InvalidInput, '--profile and --task are required.' unless options['--profile'] && options['--task']
    raise InvalidInput, 'Select exactly one of --chat or --file.' unless options.key?('--chat') ^ options.key?('--file')
    if options.key?('--target') ^ options.key?('--base')
      raise InvalidInput, 'Specify --target and --base together.'
    end

    options
  end

  def bounded_utf8(io, limit, label)
    value = io.binmode.read(limit + 1)
    raise InvalidInput, "#{label} is too large (maximum #{limit} bytes)." if value && value.bytesize > limit

    value = (value || '').dup.force_encoding(Encoding::UTF_8)
    unless value.valid_encoding? && !value.include?("\0") && !value.strip.empty?
      raise InvalidInput, "#{label} must be nonempty UTF-8 text."
    end

    value
  end

  def read_regular(path, limit, label)
    original = File.lstat(path)
    raise InvalidInput, "#{label} must be a regular file, not a symlink." unless original.file?

    flags = File::RDONLY | File::NONBLOCK | File::NOFOLLOW
    File.open(path, flags) do |io|
      actual = io.stat
      unless actual.file? && [actual.dev, actual.ino] == [original.dev, original.ino]
        raise InvalidInput, "#{label} changed while opening it."
      end

      bounded_utf8(io, limit, label)
    end
  rescue SystemCallError, IOError, ArgumentError
    raise InvalidInput, "Cannot read #{label.downcase} as a regular file."
  end

  def object(value, required, label, optional = [])
    unless value.is_a?(Hash) && (required - value.keys).empty? && (value.keys - required - optional).empty?
      raise InvalidInput, "#{label} has missing or unsupported fields."
    end

    value
  end

  def descriptive_text(value, label)
    unless value.is_a?(String) && !value.strip.empty? && !value.match?(/[[:cntrl:]]/)
      raise InvalidInput, "#{label} must be nonempty text without control characters."
    end

    value
  end

  def slug(value, label)
    unless value.is_a?(String) && value.bytesize <= 64 && SLUG.match?(value)
      raise InvalidInput, "#{label} must be a lowercase slug (at most 64 characters)."
    end

    value
  end

  def version(value, label)
    raise InvalidInput, "#{label} must be a version identifier." unless value.is_a?(String) && VERSION.match?(value)

    value
  end

  def directory(value, root, label)
    path = File.expand_path(descriptive_text(value, label), root)
    unless File.lstat(path).directory?
      raise InvalidInput, "#{label} must be an existing directory, not a symlink."
    end

    File.realpath(path)
  rescue SystemCallError, ArgumentError
    raise InvalidInput, "#{label} must be an existing directory."
  end

  def destination(target, base, label)
    unless target.is_a?(String) && TARGET.match?(target)
      raise InvalidInput, "#{label} requires an OWNER/REPO target, not a URL."
    end
    owner, repo = target.split('/')
    if owner.bytesize > 39 || repo.bytesize > 100 || %w[. ..].include?(repo) || repo.downcase.end_with?('.git')
      raise InvalidInput, "#{label} contains an invalid repository name."
    end

    unless base.is_a?(String) && base.bytesize <= 255 && BASE.match?(base) && base != 'HEAD' &&
           !base.start_with?('refs/') && !base.include?('..') && !base.end_with?('.', '/') &&
           base.split('/').none? { |part| part.empty? || part.start_with?('.') || part.end_with?('.lock') }
      raise InvalidInput, "#{label} requires a plain target branch name."
    end

    { 'target' => target, 'base' => base }
  end

  def implementation_method(value, label)
    unless IMPLEMENTATION_METHODS.include?(value)
      raise InvalidInput, "#{label} must be native or pstack."
    end

    value
  end

  def load_profile(file)
    path = File.expand_path(file)
    home = File.realpath(File.dirname(path))
    raw = read_regular(File.join(home, File.basename(path)), PROFILE_LIMIT, 'Profile')
    # The object hook catches duplicates on older JSON libraries. Newer ones
    # detect them before passing normalized keys to the object hook.
    data = JSON.parse(raw, object_class: UniqueKeys, allow_duplicate_key: false)
    profile = object(data, %w[schemaVersion id version sources workspace recordsDir roles verification], 'Profile',
                     %w[defaults implementationMethod])
    unless profile['schemaVersion'].is_a?(Integer) && profile['schemaVersion'] == 1
      raise InvalidInput, 'Profile schemaVersion must be 1.'
    end
    slug(profile['id'], 'Profile id')
    version(profile['version'], 'Profile version')

    sources = profile['sources']
    unless sources.is_a?(Array) && !sources.empty? && sources == sources.uniq && (sources - %w[chat file]).empty?
      raise InvalidInput, 'Profile sources must contain chat, file, or both (without duplicates).'
    end

    workspace = object(profile['workspace'], %w[mode path], 'Profile workspace')
    unless %w[current directory worktree].include?(workspace['mode'])
      raise InvalidInput, 'Profile workspace mode must be current, directory, or worktree.'
    end
    workspace = workspace.merge('path' => directory(workspace['path'], home, 'Workspace path'))
    records = directory(profile['recordsDir'], home, 'Records directory')

    roles = object(profile['roles'], %w[implementer verifier], 'Profile roles')
    roles.each_value { |value| descriptive_text(value, 'Each role') }

    verification = profile['verification']
    unless verification.is_a?(Array) && !verification.empty?
      raise InvalidInput, 'Profile verification must contain at least one method and its observable outcome.'
    end
    verification.each do |check|
      object(check, %w[method outcome], 'Verification check').each_value do |value|
        descriptive_text(value, 'Verification method or outcome')
      end
    end

    if profile.key?('implementationMethod')
      implementation_method(profile['implementationMethod'], 'Profile implementation method')
    end
    if profile.key?('defaults')
      defaults = object(profile['defaults'], %w[target base], 'Profile destination defaults')
      defaults = destination(defaults['target'], defaults['base'], 'Profile destination defaults')
    end
    profile.merge('workspace' => workspace, 'recordsDir' => records, 'defaults' => defaults)
  rescue JSON::ParserError
    raise InvalidInput, 'Profile must contain a valid JSON object.'
  end

  def save_snapshot(snapshot, records, task)
    dir = File.lstat(records)
    unless dir.directory? && dir.uid == Process.euid && (dir.mode & 0o022).zero?
      raise RecordError, 'Records directory must be owned by the current user and not writable by others.'
    end

    target = File.join(records, "#{task}.intake.json")
    Tempfile.create('.intake-', records) do |file|
      file.chmod(0o600)
      file.write(snapshot)
      file.close
      # A hard link publishes the completed file atomically without replacing any
      # existing directory entry, even another intake racing for the same ID.
      File.link(file.path, target)
    end
  rescue Errno::EEXIST
    raise RecordError, 'This task already has an intake record. Inspect it and preview changes without --record.'
  rescue SystemCallError, IOError
    raise RecordError, 'Cannot safely save an intake record in the chosen directory.'
  end

  def run(args, output: $stdout)
    if args == ['--help'] || args == ['-h']
      output.puts USAGE
      return 0
    end

    options = read_options(args)
    profile = load_profile(options.fetch('--profile'))
    task = slug(options.fetch('--task'), 'Task ID')
    selected = destination(options.fetch('--target'), options.fetch('--base'), 'Explicit destination') if options['--target']
    type = options['--chat'] ? 'chat' : 'file'
    unless profile.fetch('sources').include?(type)
      raise InvalidInput, 'Selected request source is not enabled in this profile.'
    end

    request = if type == 'chat'
                bounded_utf8(STDIN, REQUEST_LIMIT, 'Chat request')
              else
                read_regular(options.fetch('--file'), REQUEST_LIMIT, 'File request')
              end
    skill_version = read_regular(File.expand_path('../VERSION', __dir__), 128, 'Skill version').strip
    data = {
      'receiptSchemaVersion' => 1,
      'skillVersion' => version(skill_version, 'Skill version'),
      'profile' => profile.slice('id', 'version'),
      'task' => task,
      'source' => { 'type' => type, 'sha256' => Digest::SHA256.hexdigest(request) },
      'workspace' => profile.fetch('workspace'),
      'recordsDir' => profile.fetch('recordsDir'),
      'roles' => profile.fetch('roles'),
      'verification' => profile.fetch('verification'),
      'destination' => selected,
      'suggestedDestination' => profile['defaults'],
      'publicationAuthority' => 'not_granted'
    }
    data['implementationMethod'] = profile['implementationMethod'] if profile.key?('implementationMethod')
    snapshot = JSON.pretty_generate(data) + "\n"
    save_snapshot(snapshot, profile.fetch('recordsDir'), task) if options['--record']
    output.print snapshot
    0
  rescue InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue RecordError => e
    warn "Error: #{e.message}"
    73
  rescue SystemCallError, IOError, EncodingError, JSON::GeneratorError, ArgumentError
    warn 'Error: Cannot process local intake options or inputs.'
    74
  end
end

exit WorkRelayIntake.run(ARGV) if $PROGRAM_NAME == __FILE__
