'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('esbuild');

const project = path.resolve(__dirname, '../..');
const source = path.join(project, 'packages/workrelay/src');
const supervisor = path.join(source, 'supervisor');
const version = fs.readFileSync(path.join(project, 'skills/workrelay/VERSION'), 'utf8').trim();

const fixtureRun = `
  import { intakeSnapshot } from '../core/intake.js';
  import { withSupervisorLock } from '../storage/lock.js';
  import { InvalidInput } from '../storage/files.js';
  import { updateNotice } from './notice.js';
  export const loadIntake = intakeSnapshot;
  export async function run(input, signal, onStart) {
    if (input.validator === 'preflight-fails') throw new InvalidInput('Private fixture path.');
    const intake = loadIntake(input.intake);
    return withSupervisorLock(intake.records, intake.task, async () => {
      const status = (state, reason, waitId) => updateNotice(intake, {
        state, reason, provider: input.provider, restarts: 0, repairs: 0, run: null, waitId,
      });
      const liveVerification = input.access === 'allowed' && !input.verifyFirst && input.live === 'on';
      status('running', null);
      onStart(liveVerification);
      if (input.validator === 'wait-for-signal' && !signal.aborted) {
        await new Promise(resolve => {
          const handle = setTimeout(resolve, 30000);
          signal.addEventListener('abort', () => { clearTimeout(handle); resolve(); }, { once: true });
        });
      }
      if (signal.aborted) return { ...status('cancelled', 'cancelled'), liveVerification };
      if (input.validator === 'wait-for-approval') {
        return { ...status('needs_input', 'approval_required', 'wait-fixture'), liveVerification };
      }
      return { ...status('verified', 'verified'), liveVerification, access: input.access,
        timeout: input.timeout, resume: input.resume, wait: input.wait, decision: input.decision };
    });
  }
`;

async function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-supervise-cli-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const entry = path.join(root, 'workrelay.cjs');
  fs.copyFileSync(path.join(project, '.candidate/common/flock.node'), path.join(root, 'flock.node'));
  await build({
    stdin: {
      contents: `
        import { supervise } from './supervisor/cli.js';
        import { updateNotice } from './supervisor/notice.js';
        import { intake, intakeSnapshot } from './core/intake.js';
        async function main([command, ...args]) {
          if (command === 'supervise') {
            const result = await supervise(args);
            process.stdout.write(result.stdout);
            if (result.stderr) process.stderr.write(result.stderr);
            process.exitCode = result.code;
          } else if (command === 'intake') {
            process.stdout.write(intake(args));
          } else if (command === 'notice') {
            const snapshot = intakeSnapshot(args.shift());
            const result = args.map(raw => updateNotice(snapshot, JSON.parse(raw)));
            process.stdout.write(JSON.stringify(result));
          }
        }
        void main(process.argv.slice(2));`,
      resolveDir: source,
    },
    bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile: entry,
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify(version) },
    plugins: [{
      name: 'supervisor-cli-fixture',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/(?:run|context)\.js$/ }, args => {
          if (args.importer === path.join(supervisor, 'cli.ts')) {
            return { namespace: 'fixture', path: args.path };
          }
        });
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
          contents: args.path === './run.js' ? fixtureRun : `
            export const features = value => value === 'none' ? [] : (value ?? 'causes,minimal,diagnostics').split(',');
          `,
          loader: 'js',
          resolveDir: supervisor,
        }));
      },
    }],
  });
  function command(...args) {
    const result = spawnSync(process.execPath, [entry, ...args], { cwd: root, encoding: 'utf8', timeout: 5000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return result;
  }

  const records = path.join(root, 'records');
  const profile = path.join(root, 'profile.json');
  const request = path.join(root, 'request.txt');
  fs.mkdirSync(records, { mode: 0o700 });
  fs.writeFileSync(profile, JSON.stringify({
    schemaVersion: 1, id: 'supervisor-cli', version: '1', sources: ['file'],
    workspace: { mode: 'directory', path: '.' }, recordsDir: 'records',
    roles: { implementer: 'fixture agent', verifier: 'independent reviewer' },
    verification: [{ method: 'Inspect the fixture', outcome: 'It satisfies the criterion' }],
  }));
  fs.writeFileSync(request, 'Private fixture.\n', { mode: 0o600 });
  const intake = command('intake', '--profile', profile, '--task', 'notice', '--file', request, '--record');
  assert.equal(intake.status, 0, intake.stderr);
  const receipt = path.join(records, 'notice.intake.json');
  const flags = ['--intake', receipt, '--request', request, '--provider', 'codex', '--access', 'allowed'];
  return {
    root, entry, records, receipt, flags, command,
    status: () => command('supervise', 'status', '--intake', receipt),
  };
}

module.exports = { fixture };
