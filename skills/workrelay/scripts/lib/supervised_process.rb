# frozen_string_literal: true

# Owns one child process group per call. The signal trap only sets the latch.
class WorkRelayProcess
  class Cancelled < StandardError; end
  class TimedOut < StandardError; end
  class Failed < StandardError; end

  OUTPUT_LIMIT = 8 * 1024 * 1024
  CHUNK_SIZE = 16 * 1024
  POLL_INTERVAL = 0.05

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

  def call(argv, input)
    unless argv.is_a?(Array) && !argv.empty? && argv.all? { |arg| arg.is_a?(String) } &&
           !argv.first.empty? && input.is_a?(String)
      raise Failed, 'Expected an executable, arguments and process input.'
    end

    deadline = clock + @timeout
    remaining_time(deadline)
    reader, child_output = IO.pipe
    child_input, writer = IO.pipe
    [reader, writer].each(&:binmode)
    executable, *args = argv
    pid = Process.spawn([executable, executable], *args, chdir: @workspace, pgroup: true, close_others: true,
                        in: child_input, out: child_output, err: File::NULL)
    child_input.close
    child_output.close
    stdout = pump(reader, writer, input, deadline)
    while remaining = remaining_time(deadline)
      finished, status = Process.waitpid2(pid, Process::WNOHANG)
      if finished
        pid = nil
        return [status, stdout]
      end
      sleep([remaining, POLL_INTERVAL].min)
    end
  rescue SystemCallError, IOError, ArgumentError
    raise Failed, 'Could not execute or communicate with the child process.', cause: nil
  ensure
    [reader, child_output, child_input, writer].compact.each { |io| io.close unless io.closed? }
    terminate(pid) if pid
  end

  private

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
    until reader.closed? && writer.closed?
      wait = [remaining_time(deadline), POLL_INTERVAL].min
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

  def terminate(pid)
    begin
      Process.kill('KILL', -pid)
    rescue Errno::ESRCH
      # The process group exited without assistance.
    end
    Process.waitpid(pid)
  rescue Errno::ECHILD
    # The child has already been reaped.
  end
end
