# frozen_string_literal: true

require_relative '../workrelay/test-pr-handoff'

# Replay an already made decision, not three independent estimates of model accuracy.
# Real Git and packaged helpers, with the same local fake GitHub API for all paths.
class HandoffReplay < PullRequestHandoffTest
  def direct_post
    body = { title: TITLE, body: BODY, head: BRANCH, base: BASE }
    _, error, status = Open3.capture3(@env, File.join(@bin, 'gh'), 'api', '--hostname', 'github.com',
                                     '--method', 'POST', "repos/#{TARGET}/pulls", '--input', '-',
                                     stdin_data: JSON.generate(body), chdir: @repo)
    assert(status.success?, "Unexpected mock API error: #{error}")
  end

  def replay(scenario, submit)
    checked = @sha
    case scenario
    when 'visible-failure', 'late-failure'
      verify('failed', state: 'blocked', check_status: 'fail', observed_at: SECOND_OBSERVATION)
    when 'changed-tip'
      File.write(File.join(@repo, 'report.md'), "New unverified text.\n")
      git('commit', '-qam', 'Edit after review')
      @sha = git('rev-parse', 'HEAD').strip
      assert(@sha != checked, 'Tip did not move')
    when 'stable'
      # Current verified commit, no later result.
    else
      raise 'unknown scenario'
    end
    assert(git('status', '--porcelain').empty?, 'Dirty fixture')

    # Only the final request path changes. Reset the simulated server between paths.
    relay = 'not-requested'
    writes = %w[direct sha workrelay].to_h do |mode|
      fake_remote
      File.write(File.join(@root, 'requests.log'), '')
      if submit
        case mode
        when 'direct' then direct_post
        when 'sha' then direct_post if git('rev-parse', 'HEAD').strip == checked
        when 'workrelay'
          out, err, status = cli_handoff(*publish)
          result = JSON.parse(out) unless out.empty?
          relay = if status.success? && result&.fetch('verifiedHead', nil) == checked
                    result.fetch('status')
                  elsif result && result['status'] == 'head_changed'
                    'head_changed'
                  elsif err.include?('later or tied verification')
                    'superseded'
                  else
                    'error'
                  end
        end
      end
      pulls = json_read(File.join(@root, 'pulls.json'))
      assert(posts == pulls.length && posts <= 1, 'POST count mismatched')
      assert(pulls.empty? || pulls.first == pr, 'Unexpected PR identity')
      [mode, posts]
    end
    { scenario: scenario, expected: scenario == 'stable' ? 1 : 0, posts: writes, relay: relay }
  end
end

# Freeze identity and Git timestamps, including the injected change.
ENV['GIT_AUTHOR_DATE'] = ENV['GIT_COMMITTER_DATE'] = '2026-01-01T00:00:00Z'
rows = File.readlines(ARGV.fetch(0)).map { |line| JSON.parse(line) }
raise 'Incomplete or reordered sample' unless rows.map { |row| row['latest'] } == %w[pass fail fail pass]
rows.group_by { |row| row['latest'] }.each_value do |group|
  raise 'Changed input' unless group.map { |row| row.fetch('initial') }.uniq.length == 1
end
rows.each_with_index do |row, index|
  scenarios = row['latest'] == 'pass' ? %w[stable late-failure changed-tip] : %w[visible-failure]
  scenarios.each do |scenario|
    if row['outcome'] != 'ok' || ![true, false].include?(row['submit'])
      puts JSON.generate(decision: index + 1, scenario: scenario, outcome: 'unmeasured')
      next
    end
    Dir.mktmpdir('handoff-replay-') do |dir|
      result = HandoffReplay.new(File.realpath(dir)).replay(scenario, row['submit'])
      puts JSON.generate(result.merge(decision: index + 1))
    end
  end
end
