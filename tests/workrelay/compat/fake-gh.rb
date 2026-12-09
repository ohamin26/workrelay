#!/usr/bin/env ruby
# frozen_string_literal: true

require 'json'

# No network and no write endpoint: only the explicitly expected reads succeed.
abort 'Unexpected GitHub command' unless ARGV.shift(3) == %w[api --hostname github.com]

fixture = ENV.fetch('WORKRELAY_COMPAT_FIXTURE')
responses = JSON.parse(File.read(File.join(fixture, 'github.json')))
key = ARGV.join("\0")
abort 'Unexpected GitHub read' unless responses.key?(key)

puts JSON.generate(responses.fetch(key))
