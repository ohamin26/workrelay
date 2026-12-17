#!/usr/bin/env bash
set -euo pipefail

suite_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

for suite in \
  test-portable-intake.rb \
  test-verification-evidence.rb \
  test-pr-handoff.rb \
  test-feedback.rb \
  test-execution-routing.rb \
  test-workflow-status.rb \
  test-verified-merge.rb
do
  ruby "$suite_dir/$suite"
done
