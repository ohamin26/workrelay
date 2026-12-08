#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative 'verify' unless defined?(WorkRelayVerify)
require_relative 'lib/execution_binding'

module WorkRelayRoute
  OPTIONS = %w[--intake --method --pstack-root --skill --session].freeze
  PSTACK_SKILLS = %w[tdd principle-prove-it-works].freeze
  PLUGIN_FILE_LIMIT = 64 * 1024
  USAGE = <<~TEXT
    Usage: ruby route.rb --intake RECEIPT.json [--method native|pstack]
                         [--pstack-root DIRECTORY --skill tdd|principle-prove-it-works]
                         [--session REGISTERED_SESSION.json]

    Bind a local task to one implementation owner; nothing is launched.
    When selecting pstack, supply a trusted installed Codex plugin directory.
    Output and the saved execution binding are private.
  TEXT

  InvalidInput = WorkRelayVerify::InvalidInput
  RecordError = WorkRelayVerify::RecordError

  module_function

  def arguments(args)
    options = {}
    args.each_slice(2) do |key, value|
      unless OPTIONS.include?(key) && !options.key?(key) && value && !value.empty? && !value.start_with?('--')
        raise InvalidInput, 'Invalid or repeated routing option. Use --help for usage.'
      end

      options[key] = value
    end
    raise InvalidInput, 'A private intake receipt is required.' unless options.key?('--intake')

    options
  end

  def plugin_file(root, parts, label)
    path = root
    parts[0...-1].each do |part|
      path = File.join(path, part)
      raise InvalidInput, "#{label} directory must not be a symlink." unless File.lstat(path).directory?
    end
    path = File.join(path, parts.last)
    raise InvalidInput, "#{label} must be inside the selected plugin." unless File.realpath(path) == path

    [path, WorkRelayIntake.read_regular(path, PLUGIN_FILE_LIMIT, label)]
  end

  def pstack_playbook(options)
    unless options.key?('--pstack-root') && options.key?('--skill')
      raise InvalidInput, 'pstack selected: specify a trusted installed plugin root and supported skill. No fallback.'
    end

    skill = options.fetch('--skill')
    raise InvalidInput, 'Choose a supported pstack skill: tdd or principle-prove-it-works.' unless PSTACK_SKILLS.include?(skill)

    requested_root = File.expand_path(options.fetch('--pstack-root'))
    raise InvalidInput, 'pstack plugin root must be an existing directory, not a symlink.' unless File.lstat(requested_root).directory?

    root = File.realpath(requested_root)
    _, manifest = plugin_file(root, %w[.codex-plugin plugin.json], 'pstack manifest')
    manifest = WorkRelayVerify.json(manifest, 'pstack manifest')
    unless manifest.is_a?(Hash) && manifest['name'] == 'pstack'
      raise InvalidInput, 'The selected directory does not contain the pstack Codex plugin.'
    end
    version = WorkRelayIntake.version(manifest['version'], 'pstack plugin version')
    path, raw = plugin_file(root, ['skills', skill, 'SKILL.md'], 'pstack skill')
    verify_frontmatter(raw, skill)

    { 'name' => skill, 'path' => path, 'version' => version, 'sha256' => Digest::SHA256.hexdigest(raw) }
  rescue SystemCallError, IOError
    raise InvalidInput, 'The selected pstack installation or skill is unavailable; no fallback was selected.'
  end

  def verify_frontmatter(raw, skill)
    require 'yaml'
    frontmatter = /\A---[ \t]*\r?\n(.*?)^---[ \t]*\r?\n(.*)\z/m.match(raw)
    unless frontmatter && !frontmatter[2].strip.empty?
      raise InvalidInput, 'The pstack skill must contain metadata and nonempty guidance.'
    end
    data = YAML.safe_load(frontmatter[1], permitted_classes: [], permitted_symbols: [], aliases: false)
    unless data.is_a?(Hash) && data['name'] == skill
      raise InvalidInput, 'The pstack skill does not match the selected name.'
    end
  rescue Psych::Exception
    raise InvalidInput, 'The pstack skill has invalid metadata.'
  end

  def workspace_path(intake)
    path = intake.workspace.fetch('path')
    unless File.lstat(path).directory? && File.realpath(path) == path
      raise InvalidInput, 'The recorded workspace is no longer a canonical directory.'
    end

    path
  rescue SystemCallError, IOError
    raise InvalidInput, 'The recorded workspace is unavailable.'
  end

  def binding(options, intake, local_only: false)
    method = WorkRelayIntake.implementation_method(options.fetch('--method', intake.implementation_method),
                                                   'Implementation method')
    if method == 'native' && (options.key?('--pstack-root') || options.key?('--skill'))
      raise InvalidInput, 'pstack plugin and skill options are only valid when pstack is selected.'
    end
    workspace = workspace_path(intake)
    playbook = pstack_playbook(options) if method == 'pstack'
    if options.key?('--session')
      require_relative 'lib/registered_session'
      session = WorkRelaySession.resolve(options.fetch('--session'), intake, local_only: local_only)
    end

    { 'schemaVersion' => 1, 'status' => 'ready', 'task' => intake.task, 'intakeSha256' => intake.sha256,
      'source' => intake.source, 'method' => method, 'workspace' => workspace,
      'owner' => session ? 'registered-session' : 'current-agent', 'session' => session,
      'playbook' => playbook, 'integrationAuthority' => 'none' }
  end

  def compare_existing(path, expected)
    raw = WorkRelayVerify.read_private(path, 'Execution binding')
    existing = WorkRelayVerify.json(raw, 'Execution binding')
    unless existing == expected && existing['schemaVersion'].is_a?(Integer)
      raise RecordError, 'This task is already bound to a different intake, workspace, owner or implementation method.'
    end

    raw
  end

  def bind_once(intake, expected)
    name = "#{intake.task}.execution.json"
    path = File.join(intake.records, name)
    raw = begin
      File.lstat(path)
      compare_existing(path, expected)
    rescue Errno::ENOENT
      # A seal without its original execution record cannot be silently repaired.
      begin
        File.lstat(WorkRelayBinding.path(intake, 'execution-seal'))
        raise RecordError, 'The sealed execution record is missing.'
      rescue Errno::ENOENT
        nil
      end
      data = JSON.pretty_generate(expected) + "\n"
      WorkRelayVerify.save_private(intake.records, name, data)
      data
    end
    WorkRelayBinding.seal!(intake, raw)
    raw
  end

  def run(args)
    if args == ['--help'] || args == ['-h']
      puts USAGE
      return 0
    end

    options = arguments(args)
    intake = WorkRelayVerify.intake_snapshot(options.fetch('--intake'))
    print WorkRelayVerify.with_task_lock(intake) { bind_once(intake, binding(options, intake)) }
    0
  rescue InvalidInput => e
    warn "Error: #{e.message}"
    64
  rescue RecordError => e
    warn "Error: #{e.message}"
    73
  rescue SystemCallError, IOError, EncodingError, JSON::GeneratorError, ArgumentError
    warn 'Error: Cannot prepare the private execution binding.'
    74
  end
end

exit WorkRelayRoute.run(ARGV) if $PROGRAM_NAME == __FILE__
