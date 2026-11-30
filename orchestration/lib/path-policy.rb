#!/usr/bin/env ruby
# frozen_string_literal: true

class PathPolicyError < StandardError; end

module OrchestrationPathPolicy
  module_function

  def ensure_path_under(path, parent)
    expanded_path = File.expand_path(path)
    expanded_parent = File.expand_path(parent)
    parent_real = real_parent_path(expanded_parent)

    unless path_under_parent?(expanded_path, expanded_parent)
      raise PathPolicyError, "path escapes expected parent. path=#{expanded_path} parent=#{expanded_parent}"
    end

    current = expanded_parent
    relative_path(expanded_path, expanded_parent).each do |part|
      current = File.join(current, part)
      break unless File.exist?(current) || File.symlink?(current)

      if File.symlink?(current)
        raise PathPolicyError, "refusing symlink inside managed path: #{current}"
      end

      real = File.realpath(current)
      next if path_under_parent?(real, parent_real)

      raise PathPolicyError, "path resolves outside expected parent. path=#{current} real=#{real} parent=#{parent_real}"
    end

    true
  end

  def real_parent_path(parent)
    if File.symlink?(parent)
      raise PathPolicyError, "refusing symlink parent: #{parent}"
    end

    File.realpath(parent)
  rescue Errno::ENOENT
    raise PathPolicyError, "expected parent does not exist: #{parent}"
  end

  def path_under_parent?(path, parent)
    path == parent || path.start_with?("#{parent}/")
  end

  def relative_path(path, parent)
    path.delete_prefix(parent).sub(%r{\A/}, '').split('/').reject(&:empty?)
  end
end

def usage
  warn 'Usage: path-policy.rb ensure-under <path> <parent>'
  exit 64
end

if $PROGRAM_NAME == __FILE__
  begin
    command = ARGV.shift
    usage unless command == 'ensure-under' && ARGV.length == 2

    OrchestrationPathPolicy.ensure_path_under(ARGV.fetch(0), ARGV.fetch(1))
  rescue PathPolicyError => e
    warn "Error: #{e.message}"
    exit 73
  end
end
