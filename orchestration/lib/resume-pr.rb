# frozen_string_literal: true

require 'optparse'
require_relative '../../skills/workrelay/scripts/lib/github_pull_request'

options = {}
parser = OptionParser.new do |opts|
  %i[target base head local_head task worktree verified_head title body_file].each do |key|
    opts.on("--#{key.to_s.tr('_', '-')} VALUE") { |value| options[key] = value }
  end
  opts.on('--open-pr') { options[:open_pr] = true }
end

begin
  parser.parse!(ARGV)
  required = %i[target base head local_head task worktree]
  required.concat(%i[title body_file]) if options[:open_pr]
  invalid = required.reject { |key| options[key].is_a?(String) && !options[key].strip.empty? }
  invalid << :target unless ResumePullRequest::TARGET.match?(options[:target].to_s) &&
                           options[:target].to_s.split('/').none? { |part| %w[. ..].include?(part) }
  invalid << :local_head unless ResumePullRequest::SHA.match?(options[:local_head].to_s)
  if options[:verified_head] && !ResumePullRequest::SHA.match?(options[:verified_head])
    invalid << :verified_head
  end
  raise OptionParser::InvalidArgument, "invalid or missing: #{invalid.uniq.join(', ')}" unless invalid.empty?
  raise OptionParser::InvalidArgument, 'unexpected positional arguments' unless ARGV.empty?
  if !options[:open_pr] && (options[:title] || options[:body_file])
    raise OptionParser::InvalidArgument, '--title and --body-file require --open-pr'
  end

  request = ResumePullRequest.new(options)
  status = request.run
  puts JSON.generate(request.observation)
  exit status
rescue OptionParser::ParseError => e
  warn "Error: #{e.message}"
  exit 64
end
