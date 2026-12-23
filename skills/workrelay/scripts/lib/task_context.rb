# frozen_string_literal: true

# Presentation only. Keep the full request, active plan and private observations
# intact. A failure can point to the criterion already in the same prompt.
module WorkRelayTaskContext
  module_function

  def compact(data)
    return data if data.fetch('failures').empty?

    criteria = data.fetch('criteria').to_h { |row| [row.fetch('id'), row] }
    failures = data.fetch('failures').map do |failure|
      criterion = criteria.fetch(failure.fetch('id'))
      failure.reject do |key, value|
        %w[kind required method outcome].include?(key) && criterion.fetch(key).eql?(value)
      end
    end
    data.merge('failures' => failures)
  end
end
