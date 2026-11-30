# frozen_string_literal: true

module OrchestrationPolicy
  SAFE_SLUG_PATTERN = /\A[A-Za-z0-9][A-Za-z0-9._-]{0,63}\z/.freeze

  module_function

  def safe_slug?(value)
    value.is_a?(String) && value.match?(SAFE_SLUG_PATTERN)
  end
end
