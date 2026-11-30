#!/usr/bin/env bash

if [[ -n "${ORCHESTRATION_POLICY_SHELL_LOADED:-}" ]]; then
  return 0
fi
ORCHESTRATION_POLICY_SHELL_LOADED=1

orchestration_is_safe_slug() {
  local candidate="$1"
  [[ "$candidate" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]]
}

orchestration_require_safe_slug() {
  local label="$1"
  local candidate="$2"

  if ! orchestration_is_safe_slug "$candidate"; then
    printf 'Error: unsafe %s slug: %s\n' "$label" "$candidate" >&2
    exit 64
  fi
}
