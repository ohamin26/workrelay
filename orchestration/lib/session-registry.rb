#!/usr/bin/env ruby
# frozen_string_literal: true

require 'json'
require 'optparse'
require 'shellwords'
require 'tempfile'
require 'time'

class SessionRegistryError < StandardError; end

module OrchestrationSessionRegistry
  REQUIRED_WRITE_OPTIONS = %i[
    path config_path repo task_slug agent base_branch branch repo_path worktree_path
    prompt_path context_path log_dir summary_path install_status install_command
    install_log_path tmux_session
  ].freeze
  VALIDATE_OPTION_TO_METADATA_KEY = {
    config_path: 'configPath',
    repo: 'repo',
    task_slug: 'taskSlug',
    agent: 'agent',
    branch: 'branch',
    repo_path: 'repoPath',
    worktree_path: 'worktreePath',
    prompt_path: 'promptPath',
    context_path: 'contextPath',
    tmux_session: 'tmuxSession'
  }.freeze
  REQUIRED_VALIDATE_OPTIONS = %i[path] + VALIDATE_OPTION_TO_METADATA_KEY.keys
  READABLE_METADATA_KEYS = (
    VALIDATE_OPTION_TO_METADATA_KEY.values + %w[
      createdAt baseBranch logDir summaryPath installStatus installCommand installLogPath
    ]
  ).freeze
  CLEANUP_TARGET_EXPORTS = {
    'worktreePath' => 'ORCHESTRATION_METADATA_WORKTREE_PATH',
    'branch' => 'ORCHESTRATION_METADATA_BRANCH',
    'promptPath' => 'ORCHESTRATION_METADATA_PROMPT_PATH',
    'contextPath' => 'ORCHESTRATION_METADATA_CONTEXT_PATH',
    'tmuxSession' => 'ORCHESTRATION_METADATA_TMUX_SESSION'
  }.freeze
  LIST_METADATA_KEYS = %w[
    repo taskSlug agent branch worktreePath tmuxSession
  ].freeze

  module_function

  def write(options)
    missing = REQUIRED_WRITE_OPTIONS.reject { |key| present?(options[key]) }
    unless missing.empty?
      raise SessionRegistryError, "missing required options: #{missing.join(', ')}"
    end

    path = options.fetch(:path)
    metadata = {
      'version' => 1,
      'createdAt' => Time.now.utc.iso8601,
      'configPath' => options.fetch(:config_path),
      'repo' => options.fetch(:repo),
      'taskSlug' => options.fetch(:task_slug),
      'agent' => options.fetch(:agent),
      'baseBranch' => options.fetch(:base_branch),
      'branch' => options.fetch(:branch),
      'repoPath' => options.fetch(:repo_path),
      'worktreePath' => options.fetch(:worktree_path),
      'promptPath' => options.fetch(:prompt_path),
      'contextPath' => options.fetch(:context_path),
      'logDir' => options.fetch(:log_dir),
      'summaryPath' => options.fetch(:summary_path),
      'installStatus' => options.fetch(:install_status),
      'installCommand' => options.fetch(:install_command),
      'installLogPath' => options.fetch(:install_log_path),
      'tmuxSession' => options.fetch(:tmux_session)
    }

    write_json(path, metadata)
  end

  def write_json(path, metadata)
    dir = File.dirname(path)
    raise SessionRegistryError, "session metadata parent does not exist: #{dir}" unless File.directory?(dir)

    temp_file = Tempfile.create(["#{File.basename(path)}.", '.tmp'], dir)
    temp_path = temp_file.path
    temp_file.write("#{JSON.pretty_generate(metadata)}\n")
    temp_file.close
    File.rename(temp_path, path)
  ensure
    temp_file.close if temp_file && !temp_file.closed?
    File.delete(temp_path) if temp_path && File.exist?(temp_path)
  end

  def preflight(path)
    dir = File.dirname(path)
    raise SessionRegistryError, "session metadata parent does not exist: #{dir}" unless File.directory?(dir)

    temp_file = Tempfile.create(['session-registry-preflight.', '.tmp'], dir)
    temp_path = temp_file.path
    temp_file.write("ok\n")
    temp_file.close
    true
  ensure
    temp_file.close if temp_file && !temp_file.closed?
    File.delete(temp_path) if temp_path && File.exist?(temp_path)
  end

  def present?(value)
    value.is_a?(String) && !value.empty?
  end

  def load(path)
    raise SessionRegistryError, "session metadata file not found: #{path}" unless File.file?(path)

    metadata = JSON.parse(File.read(path))
    raise SessionRegistryError, 'session metadata must be a JSON object' unless metadata.is_a?(Hash)
    raise SessionRegistryError, "unsupported session metadata version: #{metadata['version'].inspect}" unless metadata['version'] == 1

    metadata
  rescue JSON::ParserError => e
    raise SessionRegistryError, "invalid session metadata JSON: #{e.message}"
  end

  def validate(options)
    missing = REQUIRED_VALIDATE_OPTIONS.reject { |key| present?(options[key]) }
    unless missing.empty?
      raise SessionRegistryError, "missing required validate options: #{missing.join(', ')}"
    end

    path = options.fetch(:path)
    metadata = load(path)
    mismatches = []

    VALIDATE_OPTION_TO_METADATA_KEY.each do |option_key, metadata_key|
      expected = options[option_key]
      next unless present?(expected)

      actual = metadata[metadata_key]
      next if actual == expected

      mismatches << "#{metadata_key}: expected=#{expected.inspect} actual=#{actual.inspect}"
    end

    return metadata if mismatches.empty?

    raise SessionRegistryError, "session metadata mismatch: #{mismatches.join('; ')}"
  end

  def field(path, key)
    unless READABLE_METADATA_KEYS.include?(key)
      raise SessionRegistryError, "unsupported session metadata field: #{key}"
    end

    required_metadata_string(load(path), key)
  end

  def cleanup_target_exports(options)
    metadata = validate(options)

    CLEANUP_TARGET_EXPORTS.map do |metadata_key, shell_name|
      "#{shell_name}=#{Shellwords.escape(required_metadata_string(metadata, metadata_key))}"
    end
  end

  def list(root)
    return [] unless File.directory?(root)

    Dir.glob(File.join(root, '*', '*.json')).sort.map do |path|
      metadata = load(path)
      ([path] + LIST_METADATA_KEYS.map { |key| required_metadata_string(metadata, key) }).join("\t")
    end
  end

  def required_metadata_string(metadata, key)
    value = metadata[key]
    raise SessionRegistryError, "session metadata field is empty: #{key}" unless present?(value)
    if value.match?(/[[:cntrl:]]/)
      raise SessionRegistryError, "session metadata field contains a control character: #{key}"
    end

    value
  end
end

def usage
  warn <<~USAGE
    Usage:
      session-registry.rb preflight --path PATH

      session-registry.rb read --path PATH

      session-registry.rb show --path PATH

      session-registry.rb field --path PATH --key KEY

      session-registry.rb list --root PATH

      session-registry.rb cleanup-targets --path PATH --repo REPO --task-slug TASK --agent AGENT \
        --config-path PATH --branch BRANCH --repo-path PATH --worktree-path PATH \
        --prompt-path PATH --context-path PATH --tmux-session SESSION

      session-registry.rb validate --path PATH --repo REPO --task-slug TASK --agent AGENT \
        --config-path PATH --branch BRANCH --repo-path PATH --worktree-path PATH \
        --prompt-path PATH --context-path PATH --tmux-session SESSION

      session-registry.rb write --path PATH --repo REPO --task-slug TASK --agent AGENT \
        --config-path PATH \
        --base-branch BRANCH --branch BRANCH --repo-path PATH --worktree-path PATH \
        --prompt-path PATH --context-path PATH --log-dir PATH --summary-path PATH \
        --install-status STATUS --install-command COMMAND --install-log-path PATH \
        --tmux-session SESSION
  USAGE
  exit 64
end

def parse_write_options(args)
  options = {}

  OptionParser.new do |parser|
    parser.on('--path PATH') { |value| options[:path] = value }
    parser.on('--config-path PATH') { |value| options[:config_path] = value }
    parser.on('--repo REPO') { |value| options[:repo] = value }
    parser.on('--task-slug TASK') { |value| options[:task_slug] = value }
    parser.on('--agent AGENT') { |value| options[:agent] = value }
    parser.on('--base-branch BRANCH') { |value| options[:base_branch] = value }
    parser.on('--branch BRANCH') { |value| options[:branch] = value }
    parser.on('--repo-path PATH') { |value| options[:repo_path] = value }
    parser.on('--worktree-path PATH') { |value| options[:worktree_path] = value }
    parser.on('--prompt-path PATH') { |value| options[:prompt_path] = value }
    parser.on('--context-path PATH') { |value| options[:context_path] = value }
    parser.on('--log-dir PATH') { |value| options[:log_dir] = value }
    parser.on('--summary-path PATH') { |value| options[:summary_path] = value }
    parser.on('--install-status STATUS') { |value| options[:install_status] = value }
    parser.on('--install-command COMMAND') { |value| options[:install_command] = value }
    parser.on('--install-log-path PATH') { |value| options[:install_log_path] = value }
    parser.on('--tmux-session SESSION') { |value| options[:tmux_session] = value }
  end.parse!(args)

  usage unless args.empty?
  options
rescue OptionParser::ParseError => e
  warn "Error: #{e.message}"
  usage
end

def parse_preflight_options(args)
  options = {}

  OptionParser.new do |parser|
    parser.on('--path PATH') { |value| options[:path] = value }
  end.parse!(args)

  usage unless args.empty? && present_string?(options[:path])
  options
rescue OptionParser::ParseError => e
  warn "Error: #{e.message}"
  usage
end

def parse_field_options(args)
  options = {}

  OptionParser.new do |parser|
    parser.on('--path PATH') { |value| options[:path] = value }
    parser.on('--key KEY') { |value| options[:key] = value }
  end.parse!(args)

  usage unless args.empty? && present_string?(options[:path]) && present_string?(options[:key])
  options
rescue OptionParser::ParseError => e
  warn "Error: #{e.message}"
  usage
end

def parse_list_options(args)
  options = {}

  OptionParser.new do |parser|
    parser.on('--root PATH') { |value| options[:root] = value }
  end.parse!(args)

  usage unless args.empty? && present_string?(options[:root])
  options
rescue OptionParser::ParseError => e
  warn "Error: #{e.message}"
  usage
end

def parse_validate_options(args)
  options = {}

  OptionParser.new do |parser|
    parser.on('--path PATH') { |value| options[:path] = value }
    parser.on('--config-path PATH') { |value| options[:config_path] = value }
    parser.on('--repo REPO') { |value| options[:repo] = value }
    parser.on('--task-slug TASK') { |value| options[:task_slug] = value }
    parser.on('--agent AGENT') { |value| options[:agent] = value }
    parser.on('--branch BRANCH') { |value| options[:branch] = value }
    parser.on('--repo-path PATH') { |value| options[:repo_path] = value }
    parser.on('--worktree-path PATH') { |value| options[:worktree_path] = value }
    parser.on('--prompt-path PATH') { |value| options[:prompt_path] = value }
    parser.on('--context-path PATH') { |value| options[:context_path] = value }
    parser.on('--tmux-session SESSION') { |value| options[:tmux_session] = value }
  end.parse!(args)

  usage unless args.empty? && present_string?(options[:path])
  options
rescue OptionParser::ParseError => e
  warn "Error: #{e.message}"
  usage
end

def present_string?(value)
  value.is_a?(String) && !value.empty?
end

if $PROGRAM_NAME == __FILE__
  begin
    command = ARGV.shift
    case command
    when 'preflight'
      options = parse_preflight_options(ARGV)
      OrchestrationSessionRegistry.preflight(options.fetch(:path))
    when 'read', 'show'
      options = parse_preflight_options(ARGV)
      puts JSON.pretty_generate(OrchestrationSessionRegistry.load(options.fetch(:path)))
    when 'field'
      options = parse_field_options(ARGV)
      puts OrchestrationSessionRegistry.field(options.fetch(:path), options.fetch(:key))
    when 'list'
      puts OrchestrationSessionRegistry.list(parse_list_options(ARGV).fetch(:root))
    when 'cleanup-targets'
      puts OrchestrationSessionRegistry.cleanup_target_exports(parse_validate_options(ARGV))
    when 'validate'
      OrchestrationSessionRegistry.validate(parse_validate_options(ARGV))
    when 'write'
      OrchestrationSessionRegistry.write(parse_write_options(ARGV))
    else
      usage
    end
  rescue SessionRegistryError => e
    warn "Error: #{e.message}"
    exit 73
  end
end
