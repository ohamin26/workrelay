#!/usr/bin/env ruby
# frozen_string_literal: true

require 'json'
require 'optparse'
require 'shellwords'
require 'yaml'

require_relative 'policy'

class ConfigError < StandardError; end

BASE_DEFAULTS = %w[current].freeze
DETACHED_HEAD_POLICIES = %w[require-explicit].freeze
RAW_TMUX_LOG_PATTERN = %r{(^|/)tmux/|(^|/)pane-[^/]*\.log\z}.freeze

def fail_config(message)
  raise ConfigError, message
end

def require_hash(value, path)
  fail_config("#{path} must be a mapping") unless value.is_a?(Hash)
  value
end

def require_array(value, path)
  fail_config("#{path} must be a list") unless value.is_a?(Array)
  value
end

def require_string(value, path)
  fail_config("#{path} must be a non-empty string") unless value.is_a?(String) && !value.strip.empty?
  value
end

def require_positive_integer(value, path)
  fail_config("#{path} must be a positive integer") unless value.is_a?(Integer) && value.positive?
  value
end

def require_bool(value, path)
  fail_config("#{path} must be true or false") unless value == true || value == false
  value
end

def require_string_list(value, path)
  require_array(value, path).each_with_index.map do |item, index|
    require_string(item, "#{path}[#{index}]")
  end
end

def require_safe_slug(value, path)
  value = require_string(value, path)
  fail_config("#{path} is not a safe slug: #{value}") unless OrchestrationPolicy.safe_slug?(value)
  value
end

def ensure_path_under(root, path, label)
  root_with_slash = root.end_with?('/') ? root : "#{root}/"
  return if path == root || path.start_with?(root_with_slash)

  fail_config("#{label} escapes workspace root: #{path}")
end

def expand_under_root(root, value, path)
  raw = require_string(value, path)
  expanded = raw.start_with?('/') ? File.expand_path(raw) : File.expand_path(raw, root)
  ensure_path_under(root, expanded, path)
  expanded
end

def repo_path(root, value, path)
  raw = require_string(value, path)
  fail_config("#{path} must be relative to workspace root") if raw.start_with?('/')
  expanded = File.expand_path(raw, root)
  ensure_path_under(root, expanded, path)
  expanded
end

def realpath_under_root(root, path, label)
  real_root = File.realpath(root)
  real_path = File.realpath(path)
  real_root_with_slash = real_root.end_with?('/') ? real_root : "#{real_root}/"
  return real_path if real_path == real_root || real_path.start_with?(real_root_with_slash)

  fail_config("#{label} resolves outside workspace root: #{path} -> #{real_path}")
end

def validate_context_source(source, path, deny_raw_tmux_logs)
  fail_config("#{path} must be relative") if source.start_with?('/')
  fail_config("#{path} must not contain control characters") if source.match?(/[\0\r\n]/)
  parts = source.split('/')
  fail_config("#{path} must not contain empty path segments") if parts.any?(&:empty?)
  fail_config("#{path} must not contain .. segments") if parts.include?('..')
  fail_config("#{path} must not allow raw tmux logs") if deny_raw_tmux_logs && source.match?(RAW_TMUX_LOG_PATTERN)
end

def validate_branch_prefix(prefix, path)
  value = require_string(prefix, path)
  fail_config("#{path} must be relative") if value.start_with?('/')
  fail_config("#{path} must end with /") unless value.end_with?('/')
  fail_config("#{path} must not contain control characters") if value.match?(/[\0\r\n]/)
  fail_config("#{path} must not contain whitespace") if value.match?(/\s/)
  fail_config("#{path} must not contain glob characters") if value.match?(/[?*\[]/)
  parts = value.split('/')
  fail_config("#{path} must not contain empty path segments") if parts[0...-1].any?(&:empty?)
  fail_config("#{path} must not contain .. segments") if parts.include?('..')
end

def normalize_workspace(config, config_path)
  workspace = require_hash(config['workspace'], 'workspace')
  config_dir = File.dirname(File.expand_path(config_path))
  root_raw = require_string(workspace['root'], 'workspace.root')
  root = root_raw.start_with?('/') ? File.expand_path(root_raw) : File.expand_path(root_raw, config_dir)

  normalized = {
    'root' => root,
    'worktreesDir' => require_string(workspace['worktreesDir'], 'workspace.worktreesDir'),
    'promptsDir' => require_string(workspace['promptsDir'], 'workspace.promptsDir'),
    'logsDir' => require_string(workspace['logsDir'], 'workspace.logsDir'),
    'docsDir' => require_string(workspace['docsDir'], 'workspace.docsDir'),
    'scriptsDir' => require_string(workspace['scriptsDir'], 'workspace.scriptsDir'),
    'sessionsDir' => require_string(workspace['sessionsDir'], 'workspace.sessionsDir')
  }

  normalized['paths'] = {
    'worktrees' => expand_under_root(root, normalized['worktreesDir'], 'workspace.worktreesDir'),
    'prompts' => expand_under_root(root, normalized['promptsDir'], 'workspace.promptsDir'),
    'logs' => expand_under_root(root, normalized['logsDir'], 'workspace.logsDir'),
    'docs' => expand_under_root(root, normalized['docsDir'], 'workspace.docsDir'),
    'scripts' => expand_under_root(root, normalized['scriptsDir'], 'workspace.scriptsDir'),
    'sessions' => expand_under_root(root, normalized['sessionsDir'], 'workspace.sessionsDir')
  }

  ensure_path_under(normalized['paths'].fetch('logs'), normalized['paths'].fetch('sessions'), 'workspace.sessionsDir')

  normalized
end

def normalize_naming(config)
  naming = require_hash(config['naming'], 'naming')
  required = %w[
    branchTemplate legacyBranchTemplate worktreePathTemplate legacyWorktreePathTemplate
    tmuxSessionTemplate promptPathTemplate contextPathTemplate logPathTemplate
  ]
  required.each_with_object({}) do |key, memo|
    memo[key] = require_string(naming[key], "naming.#{key}")
  end
end

def normalize_agents(config)
  agents = require_hash(config['agents'], 'agents')
  default_agent = require_safe_slug(agents['default'], 'agents.default')
  allow_auto_start = require_string_list(agents['allowAutoStart'], 'agents.allowAutoStart').map.with_index do |agent, index|
    require_safe_slug(agent, "agents.allowAutoStart[#{index}]")
  end
  fail_config('agents.default must be included in agents.allowAutoStart') unless allow_auto_start.include?(default_agent)

  { 'default' => default_agent, 'allowAutoStart' => allow_auto_start }
end

def normalize_repos(config, root)
  repos = require_hash(config['repos'], 'repos')
  fail_config('repos must not be empty') if repos.empty?

  repos.each_with_object({}) do |(repo_id, repo_config), memo|
    require_safe_slug(repo_id, "repos key #{repo_id}")
    repo_config = require_hash(repo_config, "repos.#{repo_id}")
    base_branch = require_hash(repo_config['baseBranch'], "repos.#{repo_id}.baseBranch")
    default = require_string(base_branch['default'], "repos.#{repo_id}.baseBranch.default")
    fail_config("repos.#{repo_id}.baseBranch.default must be one of: #{BASE_DEFAULTS.join(', ')}") unless BASE_DEFAULTS.include?(default)
    detached_policy = require_string(base_branch['detachedHeadPolicy'], "repos.#{repo_id}.baseBranch.detachedHeadPolicy")
    unless DETACHED_HEAD_POLICIES.include?(detached_policy)
      fail_config("repos.#{repo_id}.baseBranch.detachedHeadPolicy must be one of: #{DETACHED_HEAD_POLICIES.join(', ')}")
    end

    install = require_string_list(repo_config['install'], "repos.#{repo_id}.install")
    validate = require_array(repo_config['validate'], "repos.#{repo_id}.validate").map.with_index do |command_config, index|
      command_config = require_hash(command_config, "repos.#{repo_id}.validate[#{index}]")
      {
        'name' => require_safe_slug(command_config['name'], "repos.#{repo_id}.validate[#{index}].name"),
        'command' => require_string(command_config['command'], "repos.#{repo_id}.validate[#{index}].command")
      }
    end

    memo[repo_id] = {
      'path' => require_string(repo_config['path'], "repos.#{repo_id}.path"),
      'absolutePath' => repo_path(root, repo_config['path'], "repos.#{repo_id}.path"),
      'baseBranch' => { 'default' => default, 'detachedHeadPolicy' => detached_policy },
      'install' => install,
      'validate' => validate
    }
  end
end

def normalize_context(config)
  context = require_hash(config['context'], 'context')
  deny_raw_tmux_logs = require_bool(context['denyRawTmuxLogs'], 'context.denyRawTmuxLogs')
  allowed_sources = require_string_list(context['allowedSources'], 'context.allowedSources')
  allowed_sources.each_with_index do |source, index|
    validate_context_source(source, "context.allowedSources[#{index}]", deny_raw_tmux_logs)
  end

  {
    'maxContextPackBytes' => require_positive_integer(context['maxContextPackBytes'], 'context.maxContextPackBytes'),
    'maxGeneratedPromptBytes' => require_positive_integer(context['maxGeneratedPromptBytes'], 'context.maxGeneratedPromptBytes'),
    'allowedSources' => allowed_sources,
    'denyRawTmuxLogs' => deny_raw_tmux_logs
  }
end

def normalize_security(config)
  security = require_hash(config['security'], 'security')
  {
    'forbiddenFilenames' => require_string_list(security['forbiddenFilenames'], 'security.forbiddenFilenames'),
    'forbidSecretLikeContent' => require_bool(security['forbidSecretLikeContent'], 'security.forbidSecretLikeContent')
  }
end

def normalize_cleanup(config)
  cleanup = require_hash(config['cleanup'], 'cleanup')
  allowed_branch_prefixes = require_string_list(cleanup['allowedBranchPrefixes'], 'cleanup.allowedBranchPrefixes')
  allowed_branch_prefixes.each_with_index do |prefix, index|
    validate_branch_prefix(prefix, "cleanup.allowedBranchPrefixes[#{index}]")
  end

  {
    'refuseDirtyWorktree' => require_bool(cleanup['refuseDirtyWorktree'], 'cleanup.refuseDirtyWorktree'),
    'deleteBranchByDefault' => require_bool(cleanup['deleteBranchByDefault'], 'cleanup.deleteBranchByDefault'),
    'deleteGeneratedPromptsByDefault' => require_bool(cleanup['deleteGeneratedPromptsByDefault'], 'cleanup.deleteGeneratedPromptsByDefault'),
    'killTmuxSessionByDefault' => require_bool(cleanup['killTmuxSessionByDefault'], 'cleanup.killTmuxSessionByDefault'),
    'allowedBranchPrefixes' => allowed_branch_prefixes
  }
end

def check_filesystem!(config)
  root = config.fetch('workspace').fetch('root')
  fail_config("workspace.root does not exist: #{root}") unless File.directory?(root)
  real_root = realpath_under_root(root, root, 'workspace.root')

  config.fetch('workspace').fetch('paths').each do |name, path|
    next if name == 'sessions'
    fail_config("workspace path does not exist: #{name}=#{path}") unless File.directory?(path)
    realpath_under_root(real_root, path, "workspace.paths.#{name}")
  end

  config.fetch('repos').each do |repo_id, repo_config|
    repo_dir = repo_config.fetch('absolutePath')
    fail_config("repo path does not exist: #{repo_id}=#{repo_dir}") unless File.directory?(repo_dir)
    realpath_under_root(real_root, repo_dir, "repos.#{repo_id}.path")
    git_path = File.join(repo_dir, '.git')
    fail_config("repo is not a git repository: #{repo_id}=#{repo_dir}") unless File.directory?(git_path) || File.file?(git_path)
  end
end

def load_config(path, check_filesystem: false)
  fail_config("config file not found: #{path}") unless File.file?(path)
  raw = YAML.safe_load(File.read(path), permitted_classes: [], permitted_symbols: [], aliases: false)
  config = require_hash(raw, 'config')
  version = require_positive_integer(config['version'], 'version')
  fail_config('version must be 1') unless version == 1
  workspace = normalize_workspace(config, path)
  normalized = {
    'version' => version,
    'configPath' => File.expand_path(path),
    'workspace' => workspace,
    'naming' => normalize_naming(config),
    'agents' => normalize_agents(config),
    'repos' => normalize_repos(config, workspace.fetch('root')),
    'context' => normalize_context(config),
    'security' => normalize_security(config),
    'cleanup' => normalize_cleanup(config)
  }
  fail_config('context.maxContextPackBytes must be <= context.maxGeneratedPromptBytes') if normalized.dig('context', 'maxContextPackBytes') > normalized.dig('context', 'maxGeneratedPromptBytes')
  check_filesystem!(normalized) if check_filesystem
  normalized
end

def discover_config(start_dir)
  current = File.expand_path(start_dir)

  loop do
    candidate = File.join(current, 'orchestration.config.yml')
    return candidate if File.file?(candidate)

    parent = File.dirname(current)
    break if parent == current

    current = parent
  end

  File.expand_path('orchestration.config.yml', start_dir)
end

def shell_escape(value)
  Shellwords.shellescape(value.to_s)
end

def print_shell(config)
  workspace = config.fetch('workspace')
  paths = workspace.fetch('paths')
  agents = config.fetch('agents')
  puts "ORCHESTRATION_CONFIG=#{shell_escape(config.fetch('configPath'))}"
  puts "ORCHESTRATION_ROOT=#{shell_escape(workspace.fetch('root'))}"
  puts "ORCHESTRATION_WORKTREE_ROOT=#{shell_escape(paths.fetch('worktrees'))}"
  puts "ORCHESTRATION_PROMPT_ROOT=#{shell_escape(paths.fetch('prompts'))}"
  puts "ORCHESTRATION_LOG_ROOT=#{shell_escape(paths.fetch('logs'))}"
  puts "ORCHESTRATION_DOCS_ROOT=#{shell_escape(paths.fetch('docs'))}"
  puts "ORCHESTRATION_SCRIPTS_ROOT=#{shell_escape(paths.fetch('scripts'))}"
  puts "ORCHESTRATION_SESSION_ROOT=#{shell_escape(paths.fetch('sessions'))}"
  puts "ORCHESTRATION_DEFAULT_AGENT=#{shell_escape(agents.fetch('default'))}"
  puts "ORCHESTRATION_AUTO_START_AGENTS=#{shell_escape(agents.fetch('allowAutoStart').join(' '))}"
  puts "ORCHESTRATION_REPOS=#{shell_escape(config.fetch('repos').keys.join(' '))}"
end

default_config = ENV.fetch('ORCHESTRATION_CONFIG') { discover_config(Dir.pwd) }
options = { config: default_config, format: 'json', check_filesystem: false }

OptionParser.new do |parser|
  parser.banner = 'Usage: orchestration/lib/config-loader.rb [options]'
  parser.on('--config PATH', 'Path to orchestration.config.yml') { |value| options[:config] = value }
  parser.on('--format FORMAT', 'Output format: json or shell') { |value| options[:format] = value }
  parser.on('--check-filesystem', 'Verify configured workspace and repo paths exist') { options[:check_filesystem] = true }
  parser.on('-h', '--help', 'Show help') do
    puts parser
    exit 0
  end
end.parse!

begin
  config = load_config(File.expand_path(options.fetch(:config)), check_filesystem: options.fetch(:check_filesystem))
  case options.fetch(:format)
  when 'json'
    puts JSON.pretty_generate(config)
  when 'shell'
    print_shell(config)
  else
    fail_config("unknown output format: #{options.fetch(:format)}")
  end
rescue ConfigError => error
  warn "Config error: #{error.message}"
  exit 78
rescue Psych::Exception => error
  warn "Config YAML error: #{error.message}"
  exit 78
end
