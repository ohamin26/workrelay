#!/usr/bin/env bash
set -euo pipefail

suite_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

for suite in \
  test-portable-intake.rb \
  test-verification-evidence.rb \
  test-pr-handoff.rb \
  test-feedback.rb \
  test-decision-notice.rb \
  test-supervised-agent.rb \
  test-supervised-process.rb \
  test-live-claude.rb \
  test-live-codex.rb \
  test-verification-snapshot.rb \
  test-validator-isolation.rb \
  test-regression-evidence.rb \
  test-supervisor.rb \
  test-repair-guidance.rb \
  test-supervise-cli.rb \
  test-manage.rb \
  test-finish.rb \
  test-execution-routing.rb \
  test-workflow-status.rb \
  test-verified-merge.rb
do
  ruby "$suite_dir/$suite"
done
