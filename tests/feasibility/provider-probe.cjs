'use strict';

const { fork, spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const boundaries = ['before_delivery', 'after_start_before_ack', 'after_exit_before_summary'];
const validId = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

function save(file, data) {
  let descriptor = fs.openSync(file + '.new', 'wx', 0o600);
  try {
    fs.writeFileSync(descriptor, JSON.stringify(data) + '\n');
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  fs.renameSync(file + '.new', file);
  descriptor = fs.openSync(path.dirname(file), 'r');
  try {
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

function read(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

function argsFor(provider, sessionId) {
  if (provider === 'codex') {
    return [
      '--no-daemon', '-a', 'never', 'exec', '--ephemeral', '--json', '--sandbox', 'read-only',
      '--ignore-user-config', '--no-subagents',
      ...['hooks', 'apps', 'plugins', 'memories', 'shell_tool', 'unified_exec', 'request_permissions_tool']
        .flatMap(feature => ['--disable', feature]),
      '-c', 'mcp_servers={}', '-c', 'web_search="disabled"', '-',
    ];
  }
  return [
    '-p', '--safe-mode', '--tools', '', '--disallowedTools', 'mcp__*', '--strict-mcp-config',
    '--mcp-config', '{"mcpServers":{}}', '--output-format', 'stream-json', '--verbose',
    '--session-id', sessionId, '--no-session-persistence',
  ];
}

function observe(provider, token, sessionId) {
  let id, reply = false, terminal = false, malformed = false;
  const exactReply = text => typeof text === 'string' && text.trim() === token;
  return {
    push(line) {
      if (!line.trim()) return;
      let event;
      try {
        event = JSON.parse(line);
        if (!event || typeof event.type !== 'string' || terminal) {
          malformed = true;
          return;
        }
      } catch {
        malformed = true;
        return;
      }
      if (provider === 'codex') {
        if (event.type === 'thread.started') {
          if (id || !validId(event.thread_id)) malformed = true;
          else id = event.thread_id;
        }
        if (event.type.startsWith('item.') && !['reasoning', 'agent_message'].includes(event.item?.type)) malformed = true;
        if (event.type === 'item.completed' && event.item?.type === 'agent_message') reply = exactReply(event.item.text);
        if (event.type === 'turn.completed') terminal = true;
        if (event.type === 'turn.failed' || event.type === 'error') malformed = true;
      } else {
        if (event.session_id && event.session_id !== sessionId) malformed = true;
        if (event.type === 'system' && event.subtype === 'init' && event.session_id === sessionId) {
          id = event.session_id;
          if ((event.tools && (!Array.isArray(event.tools) || event.tools.length)) ||
              (event.mcp_servers && (!Array.isArray(event.mcp_servers) ||
                event.mcp_servers.some(server => server?.status === 'connected')))) malformed = true;
        }
        if (event.type === 'result') {
          terminal = true;
          reply = event.session_id === sessionId && event.subtype === 'success' && event.is_error === false &&
            !event.permission_denials?.length && exactReply(event.result);
        }
      }
    },
    proof(status, signal) { return { sessionId: id || null, receipt: Boolean(id && reply && terminal && !malformed && status === 0 && signal === null), status, signal }; },
  };
}

function decide(expected, record, witnessAttached) {
  if (!record || !validId(expected.taskId) || !validId(expected.launchId) ||
      !['codex', 'claude'].includes(expected.provider) ||
      record.taskId !== expected.taskId || record.provider !== expected.provider ||
      record.launchId !== expected.launchId) return 'stop_unconfirmed';
  if (record.state === 'idle' && record.starts === 0 && witnessAttached) return 'dispatch_once';
  if (record.state === 'started' && record.starts === 1 && witnessAttached) return 'observe_existing';
  if (record.state === 'exited' && record.starts === 1 && record.status === 0 && record.signal === null &&
      record.receipt === true && validId(record.sessionId)) return 'recover_result';
  return 'stop_unconfirmed';
}

function supervisor(file, summary, binding, witnessAttached) {
  const child = fork(__filename, ['--supervisor', file, summary, JSON.stringify(binding), witnessAttached ? 'yes' : 'no'], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const exited = once(child, 'exit');
  const answered = Promise.race([
    once(child, 'message').then(([answer]) => answer),
    exited.then(() => { throw new Error('supervisor_exited_without_decision'); }),
  ]);
  return {
    child, answered, exited,
    async terminate(signal = 'SIGKILL') {
      child.kill(signal);
      return exited;
    },
  };
}

function groupExists(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
    return false;
  }
}

function killGroup(pid) {
  if (!pid) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

async function runBoundary({ provider, binary, timeoutMs }, boundary) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-provider-')));
  const workspace = path.join(root, 'checkout');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
  const gitInProbe = (...args) => spawnSync('git',
    ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args],
    { cwd: workspace, env, encoding: 'utf8', timeout: 5000 });
  const file = path.join(root, 'witness.json');
  const summary = path.join(root, 'supervisor-result.json');
  const binding = { provider, taskId: randomUUID(), launchId: randomUUID() };
  const sessionId = randomUUID();
  const token = 'WORKRELAY_PROBE_' + binding.taskId.replaceAll('-', '');
  let record = { ...binding, state: 'idle', starts: 0 };
  let providerChild, providerClosed, expired = false, watchdog;
  const supervisors = [];
  function journal(delta) { record = { ...record, ...delta }; save(file, record); }
  function startSupervisor(attached = true, evidencePath = file) {
    if (expired) throw new Error('provider_probe_timeout');
    const candidate = supervisor(evidencePath, summary, binding, attached);
    supervisors.push(candidate);
    return candidate;
  }
  function launch() {
    if (record.state !== 'idle') throw new Error('duplicate_launch_blocked');
    // Commit the attempt before spawning. An attached witness can report a
    // launch or a result. A reservation alone can never authorize another one.
    journal({ state: 'reserved' });
    const events = observe(provider, token, sessionId);
    const child = spawn(binary, argsFor(provider, sessionId), {
      cwd: workspace, env, detached: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    providerChild = child;
    const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', line => events.push(line));
    child.stdin.on('error', () => {}); // The executable may fail before reading the prompt.
    let spawnError = false;
    child.on('error', () => { spawnError = true; });
    const begun = once(child, 'spawn').then(() => {
      journal({ state: 'started', starts: 1 });
      child.stdin.end(`Respond with this exact token and no other text. Do not use tools: ${token}\n`);
    }, () => {});
    providerClosed = new Promise(resolve => child.once('close', (status, signal) => {
      journal({ state: 'exited', ...events.proof(status, signal), spawnError });
      resolve();
    }));
    return begun;
  }

  try {
    fs.mkdirSync(workspace, { mode: 0o700 });
    if (gitInProbe('init', '--quiet', '--template=').status !== 0)
      throw new Error('git_init_failed');
    journal({});
    watchdog = setTimeout(() => {
      expired = true;
      // The leader may already have exited while a descendant still has the
      // stdout pipe open. Bound the entire detached group and the pipe wait.
      if (providerChild?.pid && record.state !== 'exited') {
        if (groupExists(providerChild.pid)) killGroup(providerChild.pid);
        providerChild.stdout.destroy();
      }
      for (const worker of supervisors) worker.child.kill('SIGKILL');
    }, timeoutMs);

    const first = startSupervisor();
    if (await first.answered !== 'dispatch_once') throw new Error('initial_decision_failed');
    if (boundary !== 'before_delivery') await launch();
    if (boundary === 'after_exit_before_summary') await providerClosed;
    const stateAtKill = record.state;
    const [exit, signal] = await first.terminate();
    const summaryAbsent = read(summary) === null;
    // Exercise a separate restart with no witness channel or usable evidence.
    const unavailable = startSupervisor(false, path.join(root, 'missing-witness.json'));
    const missingEvidenceStopped = await unavailable.answered === 'stop_unconfirmed';
    await unavailable.terminate();
    const resumed = startSupervisor();
    const decision = await resumed.answered;
    await resumed.terminate();
    if (decision === 'dispatch_once' && boundary === 'before_delivery') await launch();
    await providerClosed;
    if (expired) throw new Error('provider_probe_timeout');
    if (providerChild?.pid && groupExists(providerChild.pid)) throw new Error('worker_group_still_running');
    const final = startSupervisor(false);
    const result = await final.answered;
    if (result === 'recover_result') {
      final.child.send('summarize');
      const [code] = await final.exited;
      if (code !== 0) throw new Error('supervisor_summary_failed');
    }
    const git = gitInProbe('status', '--porcelain');
    if (git.status !== 0 || git.stdout !== '') throw new Error('worker_checkout_changed_or_unreadable');

    const decisionMatches = boundary === 'before_delivery' ? decision === 'dispatch_once' :
      boundary === 'after_exit_before_summary' ? decision === 'recover_result' :
        ['observe_existing', 'recover_result'].includes(decision);
    const boundaryMatches = stateAtKill === ({
      before_delivery: 'idle', after_start_before_ack: 'started', after_exit_before_summary: 'exited',
    })[boundary];
    return {
      boundary, stateAtKill, decision, recovered: !expired && result === 'recover_result' &&
        read(summary)?.sessionId === record.sessionId && decisionMatches && boundaryMatches,
      supervisorKilled: exit === null && signal === 'SIGKILL', summaryAbsent,
      workerStarts: record.starts, workerExit: record.status, workerSignal: record.signal,
      attachedSession: Boolean(record.sessionId), receivedToken: record.receipt, workerGroupExited: true,
      missingEvidenceStopped,
    };
  } finally {
    clearTimeout(watchdog);
    if (providerChild?.pid && groupExists(providerChild.pid)) killGroup(providerChild.pid);
    await Promise.allSettled(supervisors.map(worker => worker.terminate()));
    await providerClosed;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function runProbe({ provider, binary, timeoutMs = 60_000 }) {
  if (!['codex', 'claude'].includes(provider) || !path.isAbsolute(binary) ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 300_000)
    throw new Error('usage');
  const version = spawnSync(binary, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
  const release = version.status === 0 && version.stdout.match(/\b[0-9]+\.[0-9]+\.[0-9]+(?:[-.][A-Za-z0-9]+)*\b/)?.[0];
  if (!release) throw new Error('worker_version_unavailable');
  const cases = [];
  for (const boundary of boundaries) cases.push(await runBoundary({ provider, binary, timeoutMs }, boundary));
  const pass = cases.every(row => row.recovered && row.supervisorKilled && row.summaryAbsent &&
    row.workerStarts === 1 && row.missingEvidenceStopped);
  return { provider, version: release, pass, cases };
}

module.exports = { argsFor, observe, decide, runProbe };

if (require.main === module) {
  const [provider, binary, timeout] = process.argv.slice(2);
  if (provider === '--supervisor') {
    const file = binary, summary = timeout;
    const binding = JSON.parse(process.argv[5]);
    const attached = process.argv[6] === 'yes';
    process.on('message', command => {
      const record = read(file);
      if (command !== 'summarize' || decide(binding, record, attached) !== 'recover_result') process.exit(1);
      save(summary, { ...binding, sessionId: record.sessionId, receipt: true });
      process.disconnect();
    });
    process.send(decide(binding, read(file), attached));
  } else {
    runProbe({ provider, binary, timeoutMs: timeout === undefined ? undefined : Number(timeout) }).then(result => {
      console.log(JSON.stringify(result, null, 2));
      process.exitCode = result.pass ? 0 : 1;
    }).catch(error => {
      console.error(JSON.stringify({ error: /^[a-z_]+$/.test(error.message) ? error.message : 'probe_failed' }));
      process.exitCode = 1;
    });
  }
}
