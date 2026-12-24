import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Intake } from '../core/intake.js';
import { loadIntake } from '../supervisor/task.js';
import { confirmCompletion } from '../supervisor/inspection.js';
import { localPrerequisites, validateBranch } from '../core/eligibility.js';
import { completedRun } from '../core/verification.js';
import {
  descriptiveText, InvalidInput, json, line, object, present, pretty, readPrivate, readRegular,
  RecordError, savePrivate, sha256, type Fields,
} from '../storage/files.js';
import { withSupervisorLock, withTaskLock } from '../storage/lock.js';
import { inspectPullRequest } from './pull-request.js';

type Result = { code: number; stdout: string; stderr?: string };
type Options = Record<string, string>;
const required = ['--intake','--run','--checkout','--branch'];
const optional = ['--title','--body-file'];
const help = (finish: boolean) => 'Usage: node workrelay.cjs ' + (finish ? 'finish --provider codex|claude' : 'handoff') +
  ' --intake RECEIPT.json --run RUN --checkout PATH --branch BRANCH\n' +
  '       [--publish --title TITLE --body-file REVIEWED.md]\n\n' +
  'Check the exact open PR. GitHub is read-only by default. Never pushes or merges.\n';

function parse(args: string[], finish: boolean): Options {
  const options: Options = {};
  const allowed = [...required, ...optional, ...(finish ? ['--provider'] : [])];
  for (let i=0; i<args.length; i++) {
    const key = args[i]!;
    if (Object.hasOwn(options, key)) throw new InvalidInput('Handoff options may not be repeated.');
    if (key === '--publish') { options[key] = 'yes'; continue; }
    if (!allowed.includes(key)) throw new InvalidInput('Unknown handoff option.');
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new InvalidInput('A required option value is missing.');
    options[key] = value;
  }
  if (finish && !options['--provider']) throw new InvalidInput('A supervisor provider is required.');
  if (finish && !['codex','claude'].includes(options['--provider']!)) throw new InvalidInput('Supply one supported supervisor provider.');
  if (!required.every(key => options[key])) throw new InvalidInput('An intake, verification run, checkout, and branch are required.');
  if (optional.some(key => Boolean(options[key]) !== Boolean(options['--publish']))) {
    throw new InvalidInput('Use --publish only with both an explicit title and a reviewed body file.');
  }
  return options;
}

export function ensureRecord(records:string, name:string, expected:unknown, create:boolean) {
  const file = join(records,name);
  if (!present(file)) {
    if (create) savePrivate(records,name,pretty(expected));
    return;
  }
  const data = json(readPrivate(file,'Handoff record'),'Handoff record');
  if (!isDeepStrictEqual(data, expected)) throw new RecordError('Existing handoff record conflicts with this branch or verified PR.');
}

// Legacy handoff checks the *entire* version-one pin before contacting GitHub
// but does not know about publish-attempt.json. Bind a new reservation to that
// same create-only path, so an older installation stops even on a stale list.
export function checkHandoffPin(input: Intake, pin: Fields): boolean {
  const {records, task} = input;
  const file = join(records, task + '.handoff-pin.json');
  if (!present(file)) return false;
  const stored = json(readPrivate(file, 'Handoff pin'), 'Handoff pin');
  if (isDeepStrictEqual(stored, pin)) return true;
  const attempt = readPrivate(join(records, task + '.publish-attempt.json'), 'Publication attempt');
  if (!isDeepStrictEqual(stored, {...pin, schemaVersion:2, attemptSha256:sha256(attempt)})) {
    throw new RecordError('Existing handoff pin conflicts with this publication.');
  }
  return true;
}

export { loadIntake };
export async function withRemoteLock<T>(input: Intake, action:()=>T, finish = false): Promise<T> {
  const {records, task} = input;
  const guarded = () => present(join(records, task + '.supervision.json')) ||
    present(join(records, task + '.journal.json'));
  const supervise = finish || guarded();
  const locked = async () => {
    try {
      return await withTaskLock(records, task, () => {
        const selected = loadIntake(join(records, task + '.intake.json'));
        if (selected.sha256 !== input.sha256 || (!supervise && guarded())) {
          throw new InvalidInput('Intake changed while locking.');
        }
        return action();
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code?.startsWith('ERR_WORKRELAY_LOCK_')) {
        throw new RecordError('Cannot lock this task. Another verification, handoff or merge may be in progress.');
      }
      throw error;
    }
  };
  // Claiming a prepared task requires the task lock. A direct read can avoid
  // creating a supervisor lock and still reject a claim made while waiting.
  return supervise ? withSupervisorLock(records, task, locked) : locked();
}

export function localRequirements(options:Options, intake:Intake) {
  const [completed, execution] = completedRun(intake,options['--run']!);
  const destination = localPrerequisites(intake,completed,execution);
  confirmCompletion(intake, completed, options['--provider']);
  const {target,base} = destination;
  const branch = options['--branch']!;
  if (execution.owner !== 'registered-session') validateBranch(destination,branch);
  const checkout = realpathSync(options['--checkout']!);
  if (!lstatSync(checkout).isDirectory()) throw new InvalidInput('A Git checkout directory is required.');
  if (execution.owner === 'registered-session' && (execution.session?.worktreePath !== checkout ||
      execution.session.branch !== branch)) throw new InvalidInput('Use the worktree and branch from the selected registered execution session.');
  const pin = {schemaVersion:1,task:intake.task,intakeSha256:intake.sha256,target,base,branch};
  return {completed, checkout, pin};
}

function reviewed(options:Options, records:string) {
  if (!options['--publish']) return;
  const title = descriptiveText(options['--title'],'PR title');
  if (Buffer.byteLength(title) > 256) throw new InvalidInput('PR title must be valid UTF-8 and at most 256 bytes.');
  const name = resolve(options['--body-file']!);
  const path = realpathSync(name);
  const check = () => {
    const stat = lstatSync(name);
    if (!stat.isFile() || stat.nlink !== 1 || path.startsWith(records + '/') || realpathSync(name) !== path) {
      throw new InvalidInput('Expected a reviewed regular file outside the private records directory.');
    }
    return [stat.dev,stat.ino,stat.size,stat.mtimeMs];
  };
  const prior = check();
  const body = readRegular(path,64*1024,'PR body');
  if (!isDeepStrictEqual(prior,check())) throw new InvalidInput('The reviewed PR body changed.');
  return {title,body};
}

function blocked(status:string, hint:string): Result {
  return {code:1,stdout:line({status}),stderr:'Error: ' + hint + '\n'};
}

function reconcile(input:Intake, options:Options, boundary:(name:string)=>void): Result {
  const {task,records} = input;
  const local = localRequirements(options,input);
  const {completed, checkout, pin} = local;
  const {target,base,branch} = pin;
  const revision = completed.revision;
  const identity = task + '.handoff-pr.json';
  const receipt = task + '.' + completed.run + '.handoff.json';
  const pinName = task + '.handoff-pin.json';
  const attemptName = task + '.publish-attempt.json';
  const marker = join(records,attemptName);
  const exists = (name:string) => present(join(records,name));
  const pending = () => blocked('unconfirmed','The previous publication is unconfirmed. Inspect the recorded attempt and PR. No new request was sent.');
  const pinned = checkHandoffPin(input,pin);
  const publication = reviewed(options,records);
  let prior: Fields | undefined;
  if (present(marker)) {
    prior = object(json(readPrivate(marker,'Publication attempt'),'Publication attempt'),
      [...Object.keys(pin),'attemptId','verifiedHead','payloadSha256','run','planSha256','status'],'Publication attempt');
    if (!pinned || prior.status !== 'unconfirmed' || !Object.entries(pin).every(([k,v])=>prior![k]===v) ||
        !/^[a-f0-9-]{36}$/.test(String(prior.attemptId)) || !/^[a-f0-9]{64}$/.test(String(prior.payloadSha256)) ||
        !/^[a-f0-9]{64}$/.test(String(prior.planSha256))) throw new RecordError('Conflicting publication marker.');
  }
  const check = () => {
    const current = loadIntake(options['--intake']!);
    if (current.sha256 !== input.sha256 || !isDeepStrictEqual(local,localRequirements(options,current))) {
      throw new RecordError('The intake, execution binding or verification changed during handoff. Inspect GitHub before retrying.');
    }
  };
  let sent = false;
  const observed = inspectPullRequest({
    // A version-one pin with no identity may be an interrupted legacy POST.
    // A matching PR can still be confirmed by lookup, never by resubmission.
    target,base,branch,revision,checkout,task,publication:prior || pinned ? undefined : publication,
    beforePublish() {
      if (!publication || prior || exists(pinName) || exists(identity) || exists(receipt) || present(marker)) {
        throw new RecordError('A previous handoff or publication attempt exists. No replacement was opened.');
      }
      check();
      if (!isDeepStrictEqual(publication,reviewed(options,records))) throw new InvalidInput('The reviewed publication changed.');
      const attempt = pretty({...pin,attemptId:randomUUID(),verifiedHead:revision,
        payloadSha256:sha256(line(publication)),run:completed.run,planSha256:completed.planSha256,status:'unconfirmed'});
      savePrivate(records,pinName,pretty({...pin,schemaVersion:2,attemptSha256:sha256(attempt)}));
      savePrivate(records,attemptName,attempt);
      boundary('before-post');
      sent = true;
    },
  });
  if (sent) boundary('after-post');
  if (!['open','created'].includes(observed.status)) {
    if ((sent || prior || pinned) && !exists(identity) && ['no_pr','blocked'].includes(observed.status)) return pending();
    return blocked(observed.status, observed.status === 'no_pr' ?
      'No open PR matches. Confirm publication authority and use --publish with a reviewed title and body.' :
      observed.nextAction ?? 'Inspect GitHub and retry the read-only handoff.');
  }
  const prUrl = observed.prUrl;
  const prefix = 'https://github.com/' + target + '/pull/';
  if (![observed.localHead,observed.remoteHead,observed.prHead,observed.verifiedHead].every(h=>h===revision) ||
      !prUrl || !prUrl.toLowerCase().startsWith(prefix.toLowerCase()) || !/^[1-9][0-9]*$/.test(prUrl.slice(prefix.length))) {
    throw new RecordError('Could not confirm the canonical open PR URL and verified commit.');
  }
  if (prior && !exists(identity) && prior.verifiedHead !== revision) return pending();
  check();
  if (!checkHandoffPin(input,pin)) {
    if (pinned || sent || prior) throw new RecordError('Publication pin is missing.');
    savePrivate(records,pinName,pretty(pin));
  }
  ensureRecord(records,identity,{...pin,prUrl},true);
  const summary = {status:'handed_off',target,base,branch,verifiedHead:revision,prUrl};
  ensureRecord(records,receipt,{...summary,schemaVersion:1,task,run:completed.run,
    intakeSha256:input.sha256,planSha256:completed.planSha256},true);
  return {code:0,stdout:line(summary)};
}

async function execute(args:string[],finish:boolean,boundary:(name:string)=>void): Promise<Result> {
  if (args.length === 1 && ['-h','--help'].includes(args[0]!)) return {code:0,stdout:help(finish)};
  try {
    const options = parse(args,finish);
    const input = loadIntake(options['--intake']!);
    return await withRemoteLock(input, () => reconcile(input, options, boundary), finish);
  } catch (error) {
    const known = error instanceof InvalidInput || error instanceof RecordError;
    const locked = (error as NodeJS.ErrnoException).code?.startsWith('ERR_WORKRELAY_LOCK_');
    const message = locked ? 'Supervisor busy or unsafe lock.' :
      known ? error.message : 'Cannot safely process the handoff inputs or private records.';
    return {code:error instanceof InvalidInput ? 64 : known || locked ? 73 : 74,stdout:'',stderr:'Error: ' + message + '\n'};
  }
}
export function handoff(args:string[], boundary:(name:string)=>void = () => {}) { return execute(args,false,boundary); }
export function finish(args:string[]) { return execute(args,true,()=>{}); }
