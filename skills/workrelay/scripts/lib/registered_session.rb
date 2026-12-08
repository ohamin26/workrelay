# frozen_string_literal: true

require 'yaml'
require_relative '../verify' unless defined?(WorkRelayVerify)
require_relative 'github_pull_request'

# Resolve existing local workspace records; never prepare or start an agent.
module WorkRelaySession
  InvalidInput = WorkRelayVerify::InvalidInput
  LEGACY_ID = /\A[A-Za-z0-9][A-Za-z0-9._-]{0,63}\z/
  AUTOMATED_SECTION = /^## Automated request \/ 자동 요청\n/
  REQUEST_SECTION = /^### User request \/ 사용자 요청\n\n/

  module_function

  def resolve(file, intake, local_only: false)
    metadata_path = input_path(File.expand_path(file), 'Session record', :file)
    raw = WorkRelayVerify.read_private(metadata_path, 'Session record')
    session = WorkRelayVerify.json(raw, 'Session record')
    unless session.is_a?(Hash) && session['version'].is_a?(Integer) && session['version'] == 1 &&
           session['taskSlug'] == intake.task && LEGACY_ID.match?(intake.task)
      raise InvalidInput, 'Session version or task does not match the intake.'
    end

    repo, agent = session.values_at('repo', 'agent')
    unless [repo, agent].all? { |id| id.is_a?(String) && LEGACY_ID.match?(id) }
      raise InvalidInput, 'Invalid registered repo or agent identifier.'
    end
    branch = WorkRelayIntake.descriptive_text(session['branch'], 'Registered branch')
    tmux = WorkRelayIntake.descriptive_text(session['tmuxSession'], 'Registered session name')
    config_path = input_path(session['configPath'], 'Session configuration', :file)
    config = YAML.safe_load(WorkRelayIntake.read_regular(config_path, WorkRelayVerify::INPUT_LIMIT, 'Session configuration'),
                            permitted_classes: [], permitted_symbols: [], aliases: false)
    roots, repo_path = configured_paths(config, config_path, repo)
    expected_metadata = File.join(roots.fetch('sessionsDir'), repo, "#{agent}-#{intake.task}.json")
    unless metadata_path == expected_metadata
      raise InvalidInput, 'Use the original configured session record for this repo and task.'
    end
    if input_path(session['repoPath'], 'Registered repo path', :directory) != repo_path
      raise InvalidInput, 'Registered repo path does not match the workspace configuration.'
    end

    checkout = contained_path(session['worktreePath'], roots.fetch('worktreesDir'), 'Registered worktree', :directory)
    unless intake.workspace['mode'] == 'worktree' && checkout == intake.workspace['path']
      raise InvalidInput, 'Registered worktree does not match the workspace in the intake.'
    end
    verify_local_worktree(repo_path, checkout, branch)
    verify_worktree(repo_path, checkout, branch) unless local_only

    prompt = contained_path(session['promptPath'], roots.fetch('promptsDir'), 'Registered prompt', :file)
    prompt_sha = verify_prompt(prompt, intake.source)
    logs = contained_path(session['logDir'], roots.fetch('logsDir'), 'Registered log directory', :directory)
    summary = contained_path(session['summaryPath'], logs, 'Registered summary', :file)

    { 'sessionPath' => metadata_path, 'sessionSha256' => Digest::SHA256.hexdigest(raw), 'repo' => repo,
      'repoPath' => repo_path, 'worktreePath' => checkout, 'promptPath' => prompt, 'promptSha256' => prompt_sha,
      'logDir' => logs,
      'summaryPath' => summary, 'agent' => agent, 'branch' => branch, 'tmuxSession' => tmux }
  rescue Psych::Exception
    raise InvalidInput, 'Cannot read the registered session configuration as plain YAML.'
  rescue SystemCallError, ArgumentError
    raise InvalidInput, 'Cannot locate the original registered session artifacts.'
  end

  def input_path(path, label, kind)
    unless path.is_a?(String) && path.start_with?('/') && !path.match?(/[[:cntrl:]]/)
      raise InvalidInput, "#{label} must be an absolute path."
    end

    stat = File.lstat(path)
    correct_type = kind == :directory ? stat.directory? : stat.file?
    unless correct_type && stat.uid == Process.euid && (stat.mode & 0o022).zero?
      raise InvalidInput, "#{label} must be an existing user-owned #{kind}, not writable by others."
    end

    File.realpath(path)
  end

  def contained_path(path, parent, label, kind, allow_root: false)
    real = input_path(path, label, kind)
    return real if real == parent ? allow_root : real.start_with?(parent == '/' ? '/' : "#{parent}/")

    raise InvalidInput, "#{label} is outside its configured directory."
  end

  def absolute_path(value, base, label)
    File.expand_path(WorkRelayIntake.descriptive_text(value, label), base)
  end

  def configured_paths(config, config_path, repo)
    unless config.is_a?(Hash) && config['version'].is_a?(Integer) && config['version'] == 1 &&
           config['workspace'].is_a?(Hash) && config['repos'].is_a?(Hash) && config['repos'][repo].is_a?(Hash)
      raise InvalidInput, 'Session configuration must contain a version 1 workspace and the registered repo.'
    end

    workspace = config['workspace']
    root = input_path(absolute_path(workspace['root'], File.dirname(config_path), 'Workspace root'),
                      'Workspace root', :directory)
    roots = %w[worktreesDir promptsDir logsDir sessionsDir].each_with_object({}) do |key, result|
      parent = key == 'sessionsDir' ? result.fetch('logsDir') : root
      path = absolute_path(workspace[key], root, 'Configured workspace subdirectory')
      # The legacy config permits a directory itself as the root (e.g., sessionsDir equal to logsDir).
      result[key] = contained_path(path, parent, 'Configured workspace subdirectory', :directory, allow_root: true)
    end
    local_repo = WorkRelayIntake.descriptive_text(config['repos'][repo]['path'], 'Configured repo path')
    raise InvalidInput, 'Configured repo path must be relative to the workspace.' if local_repo.start_with?('/')

    repo_path = contained_path(File.expand_path(local_repo, root), root, 'Configured repo path', :directory, allow_root: true)
    [roots, repo_path]
  end

  def git_directory(path)
    gitfile = File.join(path, '.git')
    return File.realpath(gitfile) if File.lstat(gitfile).directory?

    raw = git_metadata(gitfile)
    pointer = /\Agitdir: (.+)\z/.match(raw)
    raise InvalidInput, 'The linked checkout is missing its Git directory.' unless pointer

    File.realpath(File.expand_path(pointer[1], path))
  end

  def git_metadata(path)
    value = WorkRelayIntake.read_regular(path, 8192, 'Git worktree metadata').chomp
    raise InvalidInput, 'Git worktree metadata is malformed.' if value.match?(/[[:cntrl:]]/)

    value
  end

  def common_directory(git_dir)
    path = File.join(git_dir, 'commondir')
    begin
      File.lstat(path)
    rescue Errno::ENOENT
      return git_dir
    end
    File.realpath(File.expand_path(git_metadata(path), git_dir))
  end

  # Status and verification must read only the existing checkout, not run
  # Git, shell hooks, or any commands from the registered configuration.
  def verify_local_worktree(repo, checkout, branch)
    entry = File.join(checkout, '.git')
    git_dir = git_directory(checkout)
    common = common_directory(git_directory(repo))
    unless checkout != repo && File.lstat(entry).file? &&
           File.dirname(git_dir) == File.join(common, 'worktrees') &&
           common_directory(git_dir) == common &&
           File.realpath(File.expand_path(git_metadata(File.join(git_dir, 'gitdir')), git_dir)) == entry &&
           git_metadata(File.join(git_dir, 'HEAD')) == "ref: refs/heads/#{branch}"
      raise InvalidInput, 'The linked Git checkout, repo and branch do not match the registered session.'
    end
  end

  def verify_worktree(repo, checkout, branch)
    git = ResumePullRequest.method(:git_read)
    unless checkout != repo && File.lstat(File.join(checkout, '.git')).file? &&
           git.call(repo, 'rev-parse', '--show-toplevel').chomp == repo &&
           git.call(checkout, 'rev-parse', '--show-toplevel').chomp == checkout &&
           git.call(checkout, 'symbolic-ref', '--quiet', 'HEAD').chomp == "refs/heads/#{branch}" &&
           File.realpath(git.call(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir').chomp) ==
             File.realpath(git.call(checkout, 'rev-parse', '--path-format=absolute', '--git-common-dir').chomp)
      raise InvalidInput, 'The linked Git checkout, repo and branch do not match the registered session.'
    end

    rows = git.call(repo, 'worktree', 'list', '--porcelain', '-z').split("\0\0")
    fields = ["worktree #{checkout}", "branch refs/heads/#{branch}"]
    unless rows.any? { |row| (fields - row.split("\0")).empty? && !row.match?(/(?:\A|\0)prunable(?: |\z)/) }
      raise InvalidInput, 'The worktree is not registered under the recorded branch.'
    end
  rescue ResumePullRequest::Blocked, SystemCallError
    raise InvalidInput, 'Cannot verify the linked Git worktree for the registered session.'
  end

  def verify_prompt(path, source)
    prompt = WorkRelayIntake.read_regular(path, WorkRelayVerify::INPUT_LIMIT, 'Registered prompt')
    digest = source.fetch('sha256')
    prompt_sha = Digest::SHA256.hexdigest(prompt)
    return prompt_sha if source['type'] == 'file' && prompt_sha == digest

    # The shipped runner ends the generated prompt with the request followed by a newline.
    automated = AUTOMATED_SECTION.match(prompt)
    header = REQUEST_SECTION.match(prompt, automated.end(0)) if automated
    request = prompt[header.end(0)..-1] if header
    if request && [request, request.delete_suffix("\n")].any? { |value| Digest::SHA256.hexdigest(value) == digest }
      return prompt_sha
    end

    raise InvalidInput, 'The registered prompt does not match the intake source. Use the original request or prompt file.'
  end
end
