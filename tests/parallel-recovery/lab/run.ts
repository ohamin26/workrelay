import { appendFileSync, mkdirSync, realpathSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import type { Context, Part, Outcome, Drive } from './contract.js';
import { gate } from './gate.js';
import { digest, fingerprint } from './facts.js';
import { joinable, versionFor } from './policy.js';
import { present, readPrivate, savePrivate, replacePrivate, line } from './packages/workrelay/src/storage/files.js';
import { withSupervisorLock } from './packages/workrelay/src/storage/lock.js';
import { drive } from './scheduler';

const [folder, scenario, mode] = process.argv.slice(2) as [string,string,string];
const root = realpathSync(folder);
const path = (name:string) => join(root, name);
const saved = (name:string) => present(path(name));
const read = (name:string) => JSON.parse(readPrivate(path(name), 'Test record'));
const put = (name:string, data:unknown) => savePrivate(root,name,line(data));
const audit = (action:string, id?:string) => appendFileSync(path('audit'),line({action,id,mode}),{ mode:0o600 });
const peak = () => process.resourceUsage().maxRSS;
const finish = (state:string) => writeSync(1,line({state,peak:peak()}));
const first = mode === 'start';
const config = read('plan');
const head = config.head;
const parts:Part[] = config.parts.map(({id,kind}:Part) => ({id,kind}));
const engine = path('engine');
const store: Context['store'] = {
  read<T>(name:string) {
    const file = join(engine,name);
    return present(file) ? JSON.parse(readPrivate(file,'Engine checkpoint')) as T : undefined;
  },
  write(name,value) {
    const file = join(engine,name);
    if (present(file)) replacePrivate(file,line(value),readPrivate(file,'Engine checkpoint'));
    else savePrivate(engine,name,line(value));
  },
  delete(name) { const file = join(engine,name); if (present(file)) unlinkSync(file); },
};

async function until(done:()=>boolean) {
  const start = performance.now();
  while (!done()) {
    if (performance.now() - start > 10000) throw Error('Missing synchronization signal');
    await delay(2);
  }
}
function kill():never {
  finish('killed');
  process.kill(process.pid, 'SIGKILL');
  throw Error('Kill failed');
}

async function work() {
  // Force a real collision between two newly launched contenders.
  if (mode === 'resume') await until(() => saved('busy'));
  if (saved('done')) return read('done').state;
  if (!present(engine)) mkdirSync(engine, {mode:0o700});
  const authority = await gate(root,head,'prepare');
  const {runId} = authority;
  const done = (state:string) => { put('done',{state}); return state; };
  if (authority.state === 'blocked') return done('blocked');
  if (first) put('pin',{runId,head,plan:digest(line(config)),...versionFor()});
  const pin = read('pin');
  assert.deepEqual(pin,{runId,head,plan:digest(line(config)),...versionFor(pin)});
  const target = parts.at(-1)!.id;
  const receipt = (id:string) => 'result-' + id;
  const expected = (part:Part) => config.parts.find((p:Part)=>p.id===part.id);
  const recover = (part:Part):Outcome => {
    const record = read(receipt(part.id));
    assert.deepEqual(record,{runId,head,part,plan:pin.plan,digest:expected(part).digest});
    return {id:part.id,digest:record.digest};
  };
  const combine = (rows:Outcome[]) => {
    const ordered = rows.slice().sort((a,b)=>a.id.localeCompare(b.id));
    assert.deepEqual(ordered,parts.map(recover));
    if (!joinable(pin.version ?? 1,parts)) throw Error('Incomplete branch set');
    return digest(line(ordered));
  };

  // Model a remote service independent of both the graph and local receipt.
  // On uncertain completion, only a matching read may settle the reservation.
  const finalize = async (result:string, mode:'verify'|'fail'|'recheck') => {
    let state = 'blocked';
    await gate(root,head,mode,()=>{
      const request = {runId,head,result};
      if (saved('reserved')) {
        assert.deepEqual(read('reserved'),request);
        if (saved('receipt')) {
          assert.deepEqual(read('receipt'),request);
          state = 'verified';
          return;
        }
        audit('lookup');
        if (!saved('remote')) { state = 'unknown'; return; }
        assert.deepEqual(read('remote'),request);
      } else {
        put('reserved',request);
        audit('post');
        put('remote',request);
        if (scenario === 'remote-gap') kill();
      }
      put('receipt',request);
      if (scenario === 'receipt-gap') kill();
      state = 'verified';
    });
    return done(state);
  };
  if (saved('reserved')) return finalize(combine(parts.map(recover)),'recheck');

  const gated = ['approval','approval-gap','old-wait','changed-head','revoked'].includes(scenario);
  let approved = authority.approved === true;
  if (authority.state === 'waiting') {
    if (scenario === 'changed-head' || scenario === 'revoked') {
      const stop = await gate(root,head,scenario === 'revoked' ? 'revoke' : 'moved');
      assert.equal(stop.state,'blocked');
      return done('blocked');
    }
    // Only the separate test driver supplies this decision. A bare resume cannot approve.
    if (!saved('answer')) return 'wait';
    assert.deepEqual(read('answer'),{runId,head,waitId:authority.waitId,decision:'approved'});
    assert.equal((await gate(root,head,'approve')).state,'ready');
    audit('approval');
    if (scenario === 'approval-gap') kill();
    approved = true;
  }
  let fault:Error|undefined;
  const collect = async (part:Part) => {
    const {id} = part;
    if (saved(receipt(id))) { audit('hit',id); return recover(part); }
    const trip = first && id === target;
    if (trip && ['killed','retry','store-error'].includes(scenario)) {
      await until(() => parts.slice(0,-1).every(p=>saved(receipt(p.id))));
      if (scenario === 'killed') kill();
    }
    audit('read',id);
    const input = expected(part);
    const base = join(__dirname,'..','inputs');
    if (trip && scenario === 'retry') {
      try { await readFile(join(base,'missing')); }
      catch (e:any) { assert.equal(e.code,'ENOENT'); fault = e; throw e; }
      throw Error('Fault injection failed');
    }
    const bytes = await readFile(join(base,id));
    const value = fingerprint(part,bytes);
    assert.equal(value,input.digest);
    if (trip && scenario === 'slow') await delay(20);
    const record = {runId,head,part,plan:pin.plan,digest:value};
    if (trip && scenario === 'store-error') {
      // A real publication failure before the receipt has a final name.
      try { savePrivate(path('absent-directory'),receipt(id),line(record)); }
      catch(e:any) { fault = e; throw e; }
      throw Error('Fault injection failed');
    }
    put(receipt(id),record);
    audit('saved',id);
    return {id,digest:value};
  };

  let result;
  try {
    const run:Drive = drive;
    result = await run({parts,runId,approved,gatedId:gated ? target : undefined,collect,join:combine,store});
  } catch(e) {
    if (e && e === fault) { audit('fault',target); return 'retry'; }
    throw e;
  }
  if (result.state === 'wait') {
    assert.ok(gated && !approved);
    const requested = await gate(root,head,'wait');
    assert.equal(requested.state,'waiting');
    assert.ok(requested.waitId);
    put('requested',{waitId:requested.waitId});
    audit('wait');
    return 'wait';
  }
  assert.equal(result.digest,combine(parts.map(recover)));
  audit('check');
  return finalize(result.digest,scenario === 'verify-fail' ? 'fail' : 'verify');
}

withSupervisorLock(root,'parallel-report',work).then(finish).catch(err=>{
  if (err.code !== 'ERR_WORKRELAY_LOCK_BUSY' || mode !== 'resume') throw err;
  writeFileSync(path('busy'),'1',{flag:'wx',mode:0o600});
  finish('busy');
});
