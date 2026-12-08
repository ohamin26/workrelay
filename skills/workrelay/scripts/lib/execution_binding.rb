# frozen_string_literal: true

require_relative '../verify' unless defined?(WorkRelayVerify)

# Pins the explicit local execution selection; not an authentication boundary
# against another process running as the owner of the private records.
module WorkRelayBinding
  EXECUTION_KEYS = %w[schemaVersion status task intakeSha256 source method workspace owner session playbook
                      integrationAuthority].freeze

  module_function

  def path(intake, kind)
    File.join(intake.records, "#{intake.task}.#{kind}.json")
  end

  def seal_record(intake, raw)
    { 'schemaVersion' => 1, 'task' => intake.task, 'intakeSha256' => intake.sha256,
      'executionSha256' => Digest::SHA256.hexdigest(raw) }
  end

  def check_seal!(intake, expected)
    raw = WorkRelayVerify.read_private(path(intake, 'execution-seal'), 'Execution binding seal')
    seal = WorkRelayVerify.json(raw, 'Execution binding seal')
    unless seal.eql?(expected)
      raise WorkRelayVerify::InvalidInput, 'The execution binding differs from the explicitly selected route.'
    end
  end

  # Called only by route, after reconstructing the expected selection and while
  # holding the task lock. Existing compatible records are never overwritten.
  def seal!(intake, raw)
    expected = seal_record(intake, raw)
    begin
      File.lstat(path(intake, 'execution-seal'))
    rescue Errno::ENOENT
      WorkRelayVerify.save_private(intake.records, "#{intake.task}.execution-seal.json",
                                   JSON.pretty_generate(expected) + "\n")
      return
    end

    check_seal!(intake, expected)
  end

  def validated(intake)
    raw = WorkRelayVerify.read_private(path(intake, 'execution'), 'Execution binding')
    seal = seal_record(intake, raw)
    check_seal!(intake, seal)
    [validated_selection(intake, raw), seal.fetch('executionSha256')]
  end

  # Validate an existing selection without establishing or modifying a seal.
  # Status can use this for older records, but only validated_sha proves a pin.
  def validated_selection(intake, raw)
    require_relative '../route'

    selected = WorkRelayIntake.object(WorkRelayVerify.json(raw, 'Execution binding'), EXECUTION_KEYS,
                                     'Execution binding')
    options = { '--method' => selected['method'] }
    if selected['owner'] == 'registered-session'
      session = selected['session']
      unless session.is_a?(Hash)
        raise WorkRelayVerify::InvalidInput, 'A registered execution binding needs its original session.'
      end

      options['--session'] = WorkRelayIntake.descriptive_text(session['sessionPath'], 'Registered session path')
    end
    if selected['method'] == 'pstack'
      playbook = WorkRelayIntake.object(selected['playbook'], %w[name path version sha256], 'Execution playbook')
      skill_path = WorkRelayIntake.descriptive_text(playbook['path'], 'Selected playbook path')
      options['--pstack-root'] = File.expand_path('../../..', skill_path)
      options['--skill'] = playbook['name']
    end
    unless selected.eql?(WorkRelayRoute.binding(options, intake, local_only: true))
      raise WorkRelayVerify::InvalidInput, 'Execution binding does not match this intake and its selected route.'
    end

    selected
  end

  def validated_sha(intake)
    validated(intake).last
  end
end
