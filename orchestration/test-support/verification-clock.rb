# frozen_string_literal: true

require 'time'

# Drive the real verifier's clock in its subprocess. No sleeps or edits to
# durable evidence are needed to exercise ordering (including exact ties).
module VerificationTestClock
  ENV_KEY = 'WORKRELAY_TEST_VERIFICATION_EPOCH'

  def self.parameters(instant)
    return [{}, []] unless instant

    time = instant.is_a?(Time) ? instant : Time.iso8601(instant)
    [{ ENV_KEY => time.to_i.to_s }, ['-r', File.expand_path(__FILE__)]]
  end
end

if ENV.key?(VerificationTestClock::ENV_KEY)
  epoch = Integer(ENV.fetch(VerificationTestClock::ENV_KEY))
  Time.define_singleton_method(:now) { Time.at(epoch) }
end
