import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { type Intake } from '../core/intake.js';
import { InvalidInput, RecordError, json, line, object, present, pretty, readPrivate, savePrivate } from '../storage/files.js';
import { ensureRecord, loadIntake, localRequirements, withRemoteLock } from './handoff.js';
import { mergeSha, MergeRemote, pullNumber, type MergeObservation } from './merge-remote.js';
import { HeadChanged, verifyCheckout } from './pull-request.js';
import { Blocked } from './transport.js';

const required = ['--intake', '--run', '--checkout', '--branch'];
const approval = ['--approve-pr', '--approve-head'] as const;
const USAGE = `Usage: node workrelay.cjs merge --intake RECEIPT.json --run RUN --checkout PATH --branch BRANCH
                                [--approve-pr https://github.com/OWNER/REPO/pull/N --approve-head FULL_SHA]

No GitHub writes by default. Supply both approval arguments only after a
separate trusted grant for this PR and verified commit. An inconclusive
submission must be reconciled read-only, never retried automatically.
`;

type Result = { code: number; stdout: string; stderr?: string };

function argumentsFor(args: string[]): Record<string, string> {
  const options: Record<string, string> = {};
  const flags = [...required, ...approval];
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]!;
    const value = args[i + 1];
    if (!flags.includes(key) || Object.hasOwn(options, key) || !value || value.startsWith('--')) {
      throw new InvalidInput('Invalid or repeated merge option. Use --help for usage.');
    }
    options[key] = value;
  }
  if (!required.every(key => Object.hasOwn(options, key)) ||
      Object.hasOwn(options, approval[0]) !== Object.hasOwn(options, approval[1])) {
    throw new InvalidInput('Specify the four required options; an approval requires both the PR URL and full verified HEAD.');
  }
  return options;
}

function stored(intake: Intake, name: string, label: string): unknown {
  return json(readPrivate(join(intake.records, name), label), label);
}

function binding(options: Record<string, string>, intake: Intake) {
  const { completed, checkout, pin } = localRequirements(options, intake);
  const { target, base, branch } = pin;
  const verifiedHead = completed.revision;
  const identity = object(stored(intake, intake.task + '.handoff-pr.json', 'PR identity'),
    ['schemaVersion', 'task', 'intakeSha256', 'target', 'base', 'branch', 'prUrl'], 'PR identity');
  const prUrl = identity.prUrl;
  if (typeof prUrl !== 'string' || !pullNumber(prUrl, target) || !isDeepStrictEqual(identity, { ...pin, prUrl }) ||
      !isDeepStrictEqual(stored(intake, intake.task + '.handoff-pin.json', 'Handoff pin'), pin)) {
    throw new RecordError('The handed-off repository, branches or PR identity do not match.');
  }
  const result = { ...pin, prUrl, run: completed.run, planSha256: completed.planSha256, verifiedHead };
  if (!isDeepStrictEqual(stored(intake, `${intake.task}.${completed.run}.handoff.json`, 'Handoff receipt'),
    { ...result, status: 'handed_off' })) {
    throw new RecordError('The selected run did not hand off this exact PR and verified HEAD.');
  }
  if (Object.hasOwn(options, approval[0]) && (options[approval[0]] !== prUrl || options[approval[1]] !== verifiedHead)) {
    throw new InvalidInput('Separate approval must match the exact handed-off PR URL and verified commit.');
  }
  verifyCheckout({ target, base, branch, revision: verifiedHead, checkout });
  return { result, checkout };
}

type Binding = ReturnType<typeof binding>['result'];

function observe(result: Binding, status: string, reason?: string, extra: Record<string, unknown> = {}): Result {
  const stdout = line({ prUrl: result.prUrl, verifiedHead: result.verifiedHead, status, ...extra });
  return { code: status === 'merged' ? 0 : 1, stdout, ...(reason ? { stderr: 'Error: ' + reason + '\n' } : {}) };
}

function attemptMatches(raw: unknown, expected: Binding): boolean {
  const marker = object(raw, [...Object.keys(expected), 'status', 'baseSha', 'mergeMethod'], 'Merge attempt');
  const { status, baseSha, mergeMethod, ...binding } = marker;
  if (status !== 'attempt_reserved' || mergeMethod !== 'squash' || typeof baseSha !== 'string' || !mergeSha.test(baseSha)) {
    throw new InvalidInput('The stored merge attempt has an invalid schema.');
  }
  return isDeepStrictEqual(binding, expected);
}

function reportRemote(
  intake: Intake,
  result: Binding,
  state: Exclude<MergeObservation, { status: 'eligible' }>,
): Result {
  if (state.status !== 'merged') {
    return observe(result, state.status, 'reason' in state ? state.reason : 'Remote merge conditions are not satisfied.');
  }
  ensureRecord(intake.records, `${intake.task}.${result.run}.merge.json`,
    { ...result, status: 'merged', mergeSha: state.mergeSha }, true);
  return observe(result, 'merged', undefined, { mergeSha: state.mergeSha });
}

function reconcile(options: Record<string, string>, intake: Intake): Result {
  const initial = binding(options, intake);
  const { result } = initial;
  const remote = new MergeRemote(result);

  function recheckLocal(): void {
    const current = loadIntake(options['--intake']!);
    if (current.sha256 !== intake.sha256 || !isDeepStrictEqual(binding(options, current), initial)) {
      throw new RecordError('The intake or verification changed before merge.');
    }
  }

  const name = intake.task + '.merge-attempt.json';
  const reserved = present(join(intake.records, name));
  const otherReceipt = readdirSync(intake.records).some(file =>
    file.startsWith(intake.task + '.') && file.endsWith('.merge.json') && file !== `${intake.task}.${result.run}.merge.json`);
  const matching = !reserved || attemptMatches(stored(intake, name, 'Merge attempt'), result);
  const state = remote.inspect();
  if (!matching || otherReceipt) {
    return observe(result, 'unconfirmed',
      'A merge attempt or receipt is bound to another verification. Inspect it; no new request was sent.');
  }
  if (state.status !== 'eligible') {
    if (state.status === 'merged') recheckLocal();
    // A failed lookup cannot resolve an existing attempt, even if the current
    // response is also reporting a failed eligibility check.
    if (reserved && state.status === 'blocked') return observe(result, 'unconfirmed', state.reason);
    return reportRemote(intake, result, state);
  }

  if (reserved || present(join(intake.records, `${intake.task}.${result.run}.merge.json`))) {
    return observe(result, 'unconfirmed',
      'An attempt or merge receipt exists but GitHub does not confirm a merge. Inspect it; no new request was sent.');
  }
  if (!Object.hasOwn(options, approval[0])) {
    return observe(result, 'approval_required', 'No merge requested. Supply a separate trusted approval for this PR and commit.');
  }

  const fresh = remote.inspect();
  if (fresh.status !== 'eligible') {
    if (fresh.status === 'merged') recheckLocal();
    return reportRemote(intake, result, fresh);
  }
  if (state.baseSha !== fresh.baseSha) {
    return observe(result, 'blocked', 'The base changed or could not be verified. Recheck the new base.');
  }
  recheckLocal();
  // The create-only private-file writer syncs the contents and parent directory.
  // Any partial or inconclusive submission leaves this task-level marker in place.
  savePrivate(intake.records, name, pretty({
    ...result, status: 'attempt_reserved', baseSha: fresh.baseSha, mergeMethod: 'squash',
  }));
  remote.submit(recheckLocal);
  const after = remote.inspect();
  if (after.status === 'merged' || after.status === 'head_changed' || after.status === 'closed') {
    if (after.status === 'merged') recheckLocal();
    return reportRemote(intake, result, after);
  }

  return observe(result, 'unconfirmed', 'The remote merge was not confirmed. Re-run without approval to observe; do not resend.');
}

export async function merge(args: string[]): Promise<Result> {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { code: 0, stdout: USAGE };
  try {
    const options = argumentsFor(args);
    const intake = loadIntake(options['--intake']!);
    return await withRemoteLock(intake, () => reconcile(options, intake));
  } catch (error) {
    if (error instanceof HeadChanged) {
      return { code: 1, stdout: line({ status: 'head_changed' }), stderr: 'Error: ' + error.message + '\n' };
    }
    if (error instanceof Blocked || error instanceof InvalidInput || error instanceof RecordError) {
      return { code: 1, stdout: '', stderr: 'Error: ' + error.message + '\n' };
    }
    return { code: 1, stdout: '', stderr: 'Error: Cannot safely process the merge inputs or private records. Inspect the PR before retrying.\n' };
  }
}
