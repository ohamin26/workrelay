# frozen_string_literal: true

require 'rbconfig'
require 'json'

# Owns one child process group per call. The signal trap only sets the latch.
class WorkRelayProcess
  class Cancelled < StandardError; end
  class Interrupted < StandardError; end
  class TimedOut < StandardError; end
  class Failed < StandardError; end

  OUTPUT_LIMIT = 8 * 1024 * 1024
  CHUNK_SIZE = 16 * 1024
  POLL_INTERVAL = 0.05

  class Conversation
    class UniqueObject < Hash
      def []=(key, value)
        raise JSON::ParserError, 'Duplicate key' if key?(key)

        super
      end
    end
    private_constant :UniqueObject

    def initialize(reader, writer, poll, remaining)
      @reader = reader
      @writer = writer
      @poll = poll
      @remaining = remaining
      @buffer = String.new(encoding: Encoding::BINARY)
      @received = 0
    end

    def send_json(message)
      raise Failed, 'Expected a JSON object.' unless message.is_a?(Hash)

      line = JSON.generate(message).b + "\n"
      raise Failed, 'Child process input exceeded the limit.' if line.bytesize > OUTPUT_LIMIT

      offset = 0
      while offset < line.bytesize
        readable, writable = IO.select(@reader.closed? ? [] : [@reader], [@writer], nil, wait)
        read_available if readable&.include?(@reader)
        if writable&.include?(@writer)
          count = @writer.write_nonblock(line.byteslice(offset, CHUNK_SIZE), exception: false)
          offset += count if count.is_a?(Integer)
        end
        ended if offset < line.bytesize && @poll.call
      end
      nil
    rescue Errno::EPIPE
      ended
    rescue JSON::GeneratorError
      raise Failed, 'Invalid child process input.', cause: nil
    end

    def receive_json
      loop do
        delay = wait
        index = @buffer.index("\n")
        if index
          line = @buffer.slice!(0, index + 1).force_encoding(Encoding::UTF_8)
          raise Failed, 'Invalid child process response.' unless line.valid_encoding?

          # Older JSON parsers use the custom object's setter. Newer
          # versions also accept an explicit duplicate-key option.
          message = JSON.parse(line, object_class: UniqueObject, allow_duplicate_key: false)
          raise Failed, 'Expected a JSON object from the child process.' unless message.is_a?(Hash)

          return message
        end

        ended if @reader.closed?
        readable, = IO.select([@reader], [], nil, delay)
        if readable
          read_available
        elsif @poll.call
          # The direct child has exited. The group is now stopping and its
          # remaining stdout might still contain a terminal frame.
          read_available
        end
      end
    rescue JSON::ParserError
      raise Failed, 'Invalid child process response.', cause: nil
    end

    def finish
      wait
      status = @poll.call
      abnormal_exit(status) if status && !status.success?
    end

    private

    def wait
      [@remaining.call, POLL_INTERVAL].min
    end

    def read_available
      case (bytes = @reader.read_nonblock(CHUNK_SIZE, exception: false))
      when nil then @reader.close
      when String
        @received += bytes.bytesize
        raise Failed, 'Child process output exceeded the limit.' if @received > OUTPUT_LIMIT

        @buffer << bytes
      end
    end

    def ended
      status = @poll.call
      # A pipe can close slightly before waitpid observes the cause.
      unless status
        sleep(wait)
        status = @poll.call
      end
      abnormal_exit(status)
    end

    def abnormal_exit(status)
      signal = status&.termsig
      if signal == Signal.list.fetch('INT') || status&.exitstatus == 130
        raise Cancelled, 'Child process cancelled.'
      end
      if %w[HUP TERM KILL].any? { |name| signal == Signal.list.fetch(name) } || status&.exitstatus == 143
        raise Interrupted, 'Child process interrupted.'
      end

      raise Failed, 'Child process ended the conversation.'
    end
  end
  private_constant :Conversation

  def initialize(workspace, timeout: 1800)
    unless timeout.is_a?(Numeric) && timeout.finite? && timeout.positive?
      raise Failed, 'Invalid child process timeout.'
    end

    @workspace = workspace
    @timeout = timeout
    @cancelled = false
  end

  def cancel!
    @cancelled = true
  end

  def cancelled?
    @cancelled
  end

  def check_deadline!
    raise Cancelled if cancelled?

    remaining_time(@conversation_deadline) if @conversation_deadline
  end

  def call(argv, input, snapshot: nil, environment: nil)
    raise Failed, 'Expected process input.' unless input.is_a?(String)

    with_child(argv, snapshot: snapshot, environment: environment) do |reader, writer, deadline, poll|
      stdout = pump(reader, writer, input, deadline, &poll)
      [poll.call, stdout]
    end
  end

  def converse(argv)
    previous_deadline = @conversation_deadline
    with_child(argv) do |reader, writer, deadline, poll|
      @conversation_deadline = deadline
      channel = Conversation.new(reader, writer, poll, -> { remaining_time(deadline) })
      result = yield channel
      channel.finish
      result
    end
  ensure
    @conversation_deadline = previous_deadline
  end

  private

  def with_child(argv, snapshot: nil, environment: nil)
    unless argv.is_a?(Array) && !argv.empty? && argv.all? { |arg| arg.is_a?(String) } && !argv.first.empty?
      raise Failed, 'Expected an executable and arguments.'
    end
    deadline = clock + @timeout
    deadline = [deadline, @conversation_deadline].min if @conversation_deadline
    remaining_time(deadline)
    reader, child_output = IO.pipe
    child_input, writer = IO.pipe
    guard_input, guard = IO.pipe
    [reader, writer].each(&:binmode)
    # Keep the group ID pinned by an unreaped child even after the provider's
    # status is collected. Only the supervisor holds the guard pipe open.
    group = Process.spawn(RbConfig.ruby, '--disable-gems', '-e', 'STDIN.read',
                          in: guard_input, out: File::NULL, err: File::NULL, pgroup: true, close_others: true)
    guard_input.close
    executable, *args = argv
    # Do not let an inherited Git worktree or index redirect a snapshot check.
    env = if environment
            environment
          elsif snapshot
            ENV.keys.grep(/\AGIT_/).to_h { |name| [name, nil] }.merge(
              'PWD' => snapshot, 'OLDPWD' => nil, 'GIT_OPTIONAL_LOCKS' => '0',
              'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => File::NULL, 'GIT_ALLOW_PROTOCOL' => ''
            )
          else
            {}
          end
    pid = Process.spawn(env, [executable, executable], *args, chdir: snapshot || @workspace, pgroup: group,
                        close_others: true, unsetenv_others: !environment.nil?,
                        in: child_input, out: child_output, err: File::NULL)
    child_input.close
    child_output.close
    status = nil
    group_stopped = false
    poll = lambda do
      next status if status

      finished, status = Process.waitpid2(pid, Process::WNOHANG)
      next unless finished

      pid = nil
      signal_kill(-group)
      group_stopped = true
      status
    end
    yield reader, writer, deadline, poll
  rescue SystemCallError, IOError, ArgumentError
    raise Failed, 'Could not execute or communicate with the child process.', cause: nil
  ensure
    signal_kill(-group) if group && !group_stopped
    signal_kill(pid) if pid
    [reader, child_output, child_input, writer, guard_input, guard].compact.each { |io| io.close unless io.closed? }
    reap(pid) if pid
    reap(group) if group
  end

  def clock
    Process.clock_gettime(Process::CLOCK_MONOTONIC)
  end

  def remaining_time(deadline)
    raise Cancelled, 'Child process cancelled.' if cancelled?

    remaining = deadline - clock
    raise TimedOut, 'Child process timed out.' unless remaining.positive?

    remaining
  end

  def pump(reader, writer, input, deadline)
    output = String.new(encoding: Encoding::BINARY)
    written = 0
    writer.close if input.empty?
    loop do
      wait = [remaining_time(deadline), POLL_INTERVAL].min
      exited = yield
      writer.close if exited && !writer.closed?
      break if exited && reader.closed?

      readable, writable = IO.select(reader.closed? ? [] : [reader], writer.closed? ? [] : [writer], nil, wait)
      if readable&.include?(reader)
        data = reader.read_nonblock(CHUNK_SIZE, exception: false)
        case data
        when nil then reader.close
        when String
          raise Failed, 'Child process output exceeded the limit.' if output.bytesize + data.bytesize > OUTPUT_LIMIT

          output << data
        end
      end
      if writable&.include?(writer)
        written = write_input(writer, input, written)
      end
    end
    output.force_encoding(Encoding::UTF_8)
  end

  def write_input(writer, input, offset)
    count = writer.write_nonblock(input.byteslice(offset, CHUNK_SIZE), exception: false)
    offset += count if count.is_a?(Integer)
    writer.close if offset == input.bytesize
    offset
  rescue Errno::EPIPE
    writer.close
    offset
  end

  def signal_kill(target)
    Process.kill('KILL', target)
  rescue Errno::ESRCH
    # The process or process group exited without assistance.
  end

  def reap(pid)
    Process.waitpid(pid)
  rescue Errno::ECHILD
    # The child has already been reaped.
  end
end
