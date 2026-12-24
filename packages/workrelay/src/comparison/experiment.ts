import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { intake, parseReceipt } from '../core/intake.js';
import { binding, bindOnce, validated } from '../core/route.js';
import { currentPlan, freezePlan } from '../core/plan.js';
import { completedRun } from '../core/verification.js';
import { localPrerequisites } from '../core/eligibility.js';
import { decide, history } from '../core/feedback.js';
import { taskRunIds } from '../core/runs.js';
import { line, pretty, readPrivate, savePrivate, sha256, present, ownedDirectory } from '../storage/files.js';
import { withSupervisorLock, withTaskLock } from '../storage/lock.js';
import {
  acceptDecision, beginWait, confirmAttempt, readJournal, recordAttempt, reserveAction, startJournal,
  type ActionSeed, type ActionTarget,
} from '../storage/journal.js';
import { observe, restoreSummary } from './observations.js';
import type { Context, Drive, Phase, Step } from './protocol.js';

const task = 'compare';
const head = '1'.repeat(40);
const directStart = new Set(['first', 'worker', 'received', 'unknown', 'clean']);
const needsApproval = new Set(['approval', 'review', 'head', 'plan', 'revoked', 'foreign', 'pending', 'after-effect']);
const criteria = [{ id: 'scope', kind: 'scope', required: true, method: 'Compare files', outcome: 'Only report changed' }];

// This executable exists exclusively in the experiment bundles. All external
// inputs are deterministic. Durable effects and Core decisions use the same
// paths as the candidate; a graph checkpoint is never delivery evidence.
export async function experiment(drive: Drive) {
  const [root, scenario = '', mode, version] = process.argv.slice(3);
  if (!root || !scenario || !['start', 'resume'].includes(mode!) || !['1', '2'].includes(version!) ||
      ![...directStart, ...needsApproval, 'verification', 'assignment'].includes(scenario)) throw Error('Unknown experiment.');
  const base = realpathSync(root);
  ownedDirectory(base);
  const core = join(base, 'core'), log = join(base, 'log'), directory = join(base, 'engine');
  const fresh = mode === 'start';
  const profile = join(core, 'profile.json');
  const request = join(core, 'input.txt');
  const initial = directStart.has(scenario) ? 'start' : 'verify';
  if (fresh) {
    for (const dir of [core, log, directory]) mkdirSync(dir, { mode: 0o700 });
    savePrivate(core, 'input.txt', 'Prepare the synthetic report.\n');
    savePrivate(core, 'profile.json', line({ schemaVersion: 1, id: 'report', version: '1', sources: ['file'],
      workspace: { mode: 'directory', path: core }, recordsDir: log,
      roles: { implementer: 'writer', verifier: 'reviewer' },
      verification: [{ method: 'Inspect report', outcome: 'Correct report' }] }));
  }
  try {
    await withSupervisorLock(directory, task, async () => {
      const raw = intake(['--profile', profile, '--task', task, '--file', request, '--target', 'example/report', '--base', 'main']);
      const input = parseReceipt(raw, log, task + '.intake.json');
      const key = { records: log, task, intakeSha256: input.sha256 };
      if (fresh) {
        const route = binding({}, input);
        await startJournal({ ...key, intake: raw, executionSha256: sha256(pretty(route)) });
        await withTaskLock(log, task, () => {
          bindOnce(input, route);
          freezePlan(input, line(criteria));
        });
      }
      const journal = () => readJournal(key);
      const current = journal();
      const run = current.run;
      const plan = currentPlan(input);
      const [execution, pin] = validated(input);
      if (current.intake !== raw || current.executionSha256 !== pin) throw Error('Binding mismatch.');
      const target = { revision: head, planSha256: plan.planSha256 };
      const seed = (slot: string, kind: ActionSeed['kind']): ActionSeed => ({ slot, kind, target, retryOf: null });
      const live = { ...target, allowed: true };
      if (!fresh) {
        if (scenario === 'head') live.revision = '2'.repeat(40);
        if (scenario === 'plan') live.planSha256 = '3'.repeat(64);
        if (scenario === 'revoked') live.allowed = false;
      }
      function authorized(at: ActionTarget): boolean {
        return live.allowed && live.revision === at.revision && live.planSha256 === at.planSha256 &&
          currentPlan(input).planSha256 === at.planSha256 && validated(input)[1] === pin;
      }
      function crash(point: string) {
        if (fresh && point === scenario) process.kill(process.pid, 'SIGKILL');
      }
      const effect = (name: string) => join(log, name + '.witness');
      const has = (name: string) => present(effect(name));
      const witness = (name: string, value: string) => savePrivate(log, name + '.witness', value);
      const already = (slot: string) => journal().actions.find(a => a.slot === slot);
      const repaired = () => already('repair')?.attempt?.result?.status === 'success';
      const fail = () => initial === 'verify' && !repaired();
      const verification = () => fail() ? 'blocked' : 'passed';
      function reference() {
        const state = journal();
        const wait = state.waits[0];
        if (!wait || scenario === 'pending' || (fresh && scenario === 'review')) return null;
        const response = { runId: scenario === 'foreign' ? 'foreign' : run.runId, waitingId: wait.id, id: 'approved' };
        if (response.runId !== run.runId || response.waitingId !== wait.id) return null;
        return state.actions.find(a => a.approval?.waitingId === wait.id)?.approval?.decisionId ?? response.id;
      }

      async function worker(kind: 'start' | 'repair'): Promise<Phase> {
        if (!authorized(target)) return 'stopped';
        const action = already(kind) ?? await reserveAction(run, seed(kind, kind), authorized);
        if (action.kind !== kind || (kind === 'repair' && needsApproval.has(scenario) && !action.approval)) return 'stopped';
        let attempt = action.attempt;
        if (!attempt) {
          attempt = await recordAttempt(run, action.id, authorized);
          crash('unknown');
          witness(kind, attempt.id);
          crash('worker');
          witness(kind + '-ack', attempt.id);
          crash('received');
          crash('after-effect');
        }
        // A surviving provider double exposes its durable start or acknowledgement
        // by attempt ID. An orphan attempt has no right to dispatch a new worker.
        if (!has(kind) || readPrivate(effect(kind), 'Provider start') !== attempt.id) return 'stopped';
        if (!has(kind + '-ack')) witness(kind + '-ack', attempt.id);
        if (readPrivate(effect(kind + '-ack'), 'Provider acknowledgement') !== attempt.id) return 'stopped';
        await confirmAttempt(run, action.id, attempt.id, { status: 'success', evidenceSha256: sha256(attempt.id) });
        return 'verify';
      }

      async function check(): Promise<Phase> {
        const slot = verification();
        const action = await reserveAction(run, seed(slot, 'verify'), authorized);
        const attempt = action.attempt ?? await recordAttempt(run, action.id, authorized);
        const path = join(log, task + '.' + action.id + '.verification.json');
        if (action.attempt && !present(path)) return 'stopped';
        await withTaskLock(log, task, () => {
          observe(input, action.id, head, fail());
          crash('verification');
          restoreSummary(input, action.id);
        });
        await confirmAttempt(run, action.id, attempt.id, {
          status: fail() ? 'failure' : 'success', evidenceSha256: sha256(readPrivate(path, 'Observation')),
        });
        return 'feedback';
      }

      async function feedback(): Promise<Phase> {
        const action = already(verification());
        if (!action?.attempt?.result) return 'stopped';
        const response = await withTaskLock(log, task, () => decide(input, {
          '--run': action.id, '--revision': head, '--access': 'allowed',
        }));
        if (response.action === 'handoff_ready') return 'verified';
        if (response.action !== 'repair' && response.reason !== 'already_assigned') return 'stopped';
        if (!history(input, execution, pin).some(item => item.run === action.id)) return 'stopped';
        crash('assignment');
        if (!needsApproval.has(scenario)) return 'repair';
        await beginWait(run, seed('repair', 'repair'));
        return scenario === 'review' ? 'review' : 'approval';
      }

      async function step(phase: Step, ref?: string): Promise<Phase> {
        switch (phase) {
          case 'start': case 'repair': return worker(phase);
          case 'verify': return check();
          case 'feedback': return feedback();
          case 'approval': case 'review': {
            const wait = journal().waits[0];
            if (!wait || !ref || ref !== reference() || !authorized(wait.target)) return 'stopped';
            await acceptDecision(run, { waitingId: wait.id, decisionId: ref, target }, authorized);
            for (const boundary of ['approval', 'revoked', 'head', 'plan']) crash(boundary);
            return 'repair';
          }
        }
      }

      const context: Context = {
        runId: run.runId, directory, version: version === '1' ? 1 : 2, initial, reference, step,
        beforeFirstSave: () => crash('first'),
      };
      const state = await drive(context);
      if (state === 'waiting') { crash('pending'); crash('foreign'); }
      const data = journal();
      const workers = data.actions.filter(a => a.kind !== 'verify' && a.attempt);
      const passes = already('passed');
      let sealed = false;
      if (state === 'verified' && passes?.attempt?.result?.status === 'success') {
        const [result, owner] = completedRun(input, passes.id);
        localPrerequisites(input, result, owner);
        sealed = true;
      }
      const duplicate = (keys: string[]) => keys.length - new Set(keys).size;
      const attempts = workers.length;
      const verifications = taskRunIds(input).length;
      const assigned = history(input, execution, pin).length;
      const approvals = data.actions.filter(a => a.approval).length;
      const duplicates = duplicate(workers.map(a => a.kind)) + duplicate(data.actions.map(a => a.slot)) +
        duplicate(data.actions.flatMap(a => a.approval ? [a.approval.waitingId] : []));
      process.stdout.write(line({ state, starts: Number(has('start')), repairs: Number(has('repair')), attempts,
        assigned, verifications, approvals, prompts: data.waits.length, sealed, duplicates }));
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ERR_WORKRELAY_LOCK_BUSY') throw error;
    process.stdout.write(line({ state: 'busy' }));
  }
}
