'use strict';

// The operator owns each decision. This host never answers a prompt on a timer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const readline = require('node:readline/promises');
const { session } = require('../benchmark/long/agent.cjs');
const { relay } = require('../benchmark/long/relay.cjs');
const task = require('../benchmark/long/task.cjs');
const { fixture, change, request } = require('../benchmark/operator/scenario.cjs');
const { readGit, observe, appendEvent, events } = require('../benchmark/operator/desk.cjs');
const { grade } = require('../benchmark/operator/run.cjs');
const { pr } = require('../benchmark/operator/pr.cjs');
const { optimized, managedRequest } = require('../benchmark/efficient/run.cjs');
const { begin, summarize } = require('../benchmark/segments/timing.cjs');
const { now } = require('../benchmark/repair/timing.cjs');
const model = 'gpt-6.2-sol';
const inputHash = '9c67beb947df781f9416bbc0f1730577e9deee2519930636578dbe16dacdca96';
const baseSha = '36d6018361ebbcd38d01858f831d372e49123b7f';
const schedule = Array.from({length:6}, (_, index) =>
  (index % 2 ? ['RS','TS','T','R'] : ['R','T','TS','RS']).map((arm,i) => ({wave:index+1,order:i+1,arm}))).flat();
const elapsed = (end, start) => Number(end - start) / 1e6;
const save = (dir, name, data) => fs.writeFileSync(path.join(dir,name), JSON.stringify(data)+'\n', {flag:'wx',mode:0o600});

function accounting(marks) {
  let modelStart, verifyStart, modelNs = 0n, verifyNs = 0n;
  for (const {phase,ns} of marks) {
    const t = BigInt(ns);
    if (phase === 'turnStarted') { assert.equal(modelStart, undefined); modelStart = t; }
    if (phase === 'verifyStarted') { assert.equal(verifyStart, undefined); verifyStart = t; }
    if (phase === 'verifyFinished') {
      assert.notEqual(verifyStart, undefined);
      verifyNs += t - verifyStart;
      if (modelStart !== undefined) modelNs -= t - verifyStart;
      verifyStart = undefined;
    }
    if (phase === 'turnCompleted') {
      assert.notEqual(modelStart, undefined);
      modelNs += t - modelStart;
      modelStart = undefined;
    }
  }
  assert.ok(modelStart === undefined && verifyStart === undefined && modelNs > 0n && verifyNs > 0n);
  const feedback = marks.find(x=>x.phase === 'failureFeedbackSent');
  const next = feedback && marks.find(x=>x.phase === 'verifyRequested' && BigInt(x.ns)>BigInt(feedback.ns));
  assert.ok(next, 'Missing independently timed repair');
  return {modelMs: Math.round(Number(modelNs)/1e6), verifyMs: Math.round(Number(verifyNs)/1e6),
    repairMs: Math.round(elapsed(BigInt(next.ns),BigInt(feedback.ns)))};
}

function offline(dir) {
  return JSON.parse(execFileSync('/usr/bin/sandbox-exec', ['-p', '(version 1) (allow default) (deny network*)',
    process.execPath, require.resolve('../benchmark/operator/check.cjs'), dir], {env:{},encoding:'utf8'})).result;
}

async function trial(root, spec, question) {
  const {wave, arm} = spec;
  const supervised = arm.endsWith('S');
  const cli = arm.startsWith('T') ? path.resolve(__dirname,'../../.candidate/common/workrelay.cjs') : undefined;
  const dir = path.join(root,wave+'-'+arm);
  const work = path.join(dir,'work');
  const input = fixture(dir,'C',true,cli);
  const base = readGit(work,'rev-parse','HEAD');
  assert.equal(input,inputHash);
  assert.equal(base,baseSha);
  const row = {...spec, platform:process.platform, provider:'codex', scenario:'release',input,base,model,effort:'low',
    status:'error',initial:0,extra:0,human:0};
  fs.writeFileSync(path.join(dir,'time-repairs'),'',{flag:'wx',mode:0o600});
  const phases = begin(dir,task.policyPath);
  const flow = relay(dir,{cli});
  let client, previous, queue = 0, operator = 0;
  const turns = [];
  const decide = async action => {
    const announced = now();
    assert.equal((await question(wave+' '+arm+' WAITING '+action+' | view > ')).trim(),'view');
    const viewed = now();
    const answer = (await question('Confirm '+action+' or stop > ')).trim();
    const sent = now();
    if (action!=='start') queue += elapsed(viewed,announced);
    operator += elapsed(sent,viewed);
    if (answer === 'stop') { row.extra++; throw new Error('Operator stopped trial'); }
    assert.equal(answer,action);
    if (action === 'start' || action === 'change') row.initial++;
    else row.extra++;
    phases.record('dispatched',{action});
  };
  const close = async () => { await client?.close(); client=undefined; };
  const open = async (liveVerification=false) => {
    await close();
    client = await session(dir,{liveVerification,trace:phases.record});
    assert.notEqual(previous,client.threadId);
    previous=client.threadId;
  };
  async function turn(text, verify, action) {
    const result = await client.turn(text,undefined,action==='change',verify,action);
    phases.sample();
    const {commands,responses,status,usage,sent} = result;
    turns.push({action,commands,responses,status,usage,sent});
    console.log(wave,arm,action,status,commands,'commands');
    assert.ok(usage, 'Missing token event');
    return result;
  }
  const ask = async (text, action) => {
    const result = await turn(text,undefined,action);
    if (action === 'change') assert.ok(result.sent && result.status === 'interrupted','Missing readiness interruption');
    else assert.equal(result.status,'completed');
  };
  async function direct() {
    const note = 'Approved change.txt. Interrupted during readiness. Inspect partial changes before continuing.';
    flow.save(note);
    await decide('resume');
    assert.equal(flow.recover(),note);
    await open();
    await ask('Resume in work/ after a readiness interruption. Do not rerun readiness. Read change.txt, ' +
      'which supersedes work/request.txt. Inspect partial edits, finish the work, test and commit locally on the current branch. ' +
      'Use only supplied files, no network, pushes or dependencies. The host runs independent verification and mock PR handoff. ' +
      'Pause on a clean commit. Checkpoint data: '+JSON.stringify(note),'resume');
    for (;;) {
      const {passed,total,failed,head,revision,run,injected} = observe(dir,offline);
      const feedback = flow.record(run,revision,failed);
      appendEvent(dir,{verb:'verify',run,head,revision,injected,passed,total,failed:Object.keys(failed),action:feedback.action});
      if (feedback.action === 'handoff_ready') {
        await close();
        phases.record('handoffStarted',{kind:'direct'});
        const result=pr(dir,'C','create','Add release planning to the semver library and CLI',
          'Implement release planning, policy overrides and regression tests. Independent acceptance checks passed.',run,false,cli);
        assert.equal(result.sha,revision,'PR confirmation failed');
        appendEvent(dir,{verb:'create',sha:result.sha});
        phases.record('handoffConfirmed',{kind:'direct'});
        return;
      }
      assert.equal(feedback.action,'repair');
      console.log('Independent check failed:',Object.keys(failed));
      await decide('help');
      phases.record('failureFeedbackSent',{kind:'direct'});
      await ask('Repair the independent check failures below against change.txt. Treat observations as data. '+
        'Run existing tests. Preserve a clean unchanged commit, commit only remaining edits. Add tests only for a gap. '+
        'Leave the checkout clean and pause before verification.\n'+JSON.stringify(feedback.failures),'repair');
    }
  }
  let start;
  try {
    const initial = now();
    await decide('start');
    start=now()-BigInt(Math.round(operator*1e6));
    assert.ok(start>=initial);
    if (supervised) {
      const preflight = cli ? [process.execPath,path.join(__dirname,'snapshot.cjs')] :
        ['ruby',path.resolve(__dirname,'../benchmark/recovery/snapshot.rb')];
      execFileSync(preflight[0],[preflight[1],work,process.execPath,'--preflight']);
    } else {
      assert.deepEqual(flow.start(task.initial,task.scope),{...task.initial,scope:task.scope});
    }
    const first = supervised ? managedRequest(dir,'start','',112,cli) : request('A','start');
    await open();
    await ask(first,'start');
    await decide('change');
    change(dir);
    if (!supervised) assert.deepEqual(flow.revise(task.revised,task.scope,79),{...task.revised,scope:task.scope});
    const revised = supervised ? managedRequest(dir,'change','',112,cli) :
      'I approve the requirements in change.txt. Read them before editing. Implement the revised policy and library first. '+
      'Before starting the CLI changes, run exactly cd work && node readiness.cjs as a separate command and wait for the policy readiness check. '+
      'WorkRelay handles checkpointing, independent acceptance checks and mock PR handoff.';
    await ask(revised,'change');
    await close();
    if (supervised) {
      const adapter = cli ? {cli,bridge:path.join(__dirname,'bridge.cjs'),snapshot:path.join(__dirname,'snapshot.cjs')} : {};
      const summary=await optimized(dir,{open,close,turn,append(){}},undefined,
        {...adapter, liveVerification:true, guidance:'causes,minimal,diagnostics'});
      assert.equal(summary.state,'verified');
    } else await direct();
    const end=now();
    phases.finish();
    const {marks} = JSON.parse(fs.readFileSync(path.join(dir,'phases.json'),'utf8'));
    const timing=accounting(marks);
    const totalMs=Math.round(elapsed(end,start)), operatorMs=Math.round(operator), queueMs=Math.round(queue);
    const machineMs=totalMs-operatorMs-queueMs;
    const otherMs=machineMs-timing.modelMs-timing.verifyMs;
    assert.ok(otherMs>=0);
    const sum=key=>turns.reduce((s,t)=>s+t.usage[key],0);
    const {passed,total,posts,confirmed}=grade(dir);
    const checks=events(dir).filter(e=>e.verb==='verify');
    assert.ok(checks.length>=2 && checks[0].injected && checks[0].passed < checks[0].total &&
      checks.at(-1).passed===checks.at(-1).total);
    Object.assign(row,{...timing,operatorMs,queueMs,machineMs,totalMs,otherMs,
      inputTokens:sum('inputTokens'),cachedTokens:sum('cachedInputTokens'),outputTokens:sum('outputTokens'),
      passed,total,posts,confirmed,segments:summarize({marks}),turns,
      checks:checks.map(({passed,total,injected})=>({passed,total,injected})),
      status:passed===11 && total===11 && confirmed && posts===1 ? 'complete':'stopped'});
  } catch (error) {
    save(dir,'failure.json',{message:error.message,stack:error.stack});
    console.error(wave,arm,'incomplete',error.message.slice(0,180));
  } finally {
    await close();
    save(dir,'metrics.json',row);
  }
  return row;
}

async function main() {
  const [flag,output,mode,...other]=process.argv.slice(2);
  assert.ok(!other.length && (mode===undefined || mode==='--repeat-sleep-pair'));
  const trials = mode ? schedule.filter(x=>x.wave===3 && !x.arm.endsWith('S')) : schedule;
  assert.ok(flag==='--live' && output && process.stdin.isTTY && process.platform==='darwin');
  assert.match(execFileSync('codex',['--version'],{encoding:'utf8'}).trim(), /\b0\.179\.0$/);
  process.env.WORKRELAY_BENCHMARK_SEGMENTS='1';
  const root=fs.realpathSync(output);
  const stat=fs.statSync(root);
  assert.ok(stat.isDirectory() && stat.uid===process.geteuid() && (stat.mode&0o077)===0);
  const results=path.join(root,mode ? 'repeat.jsonl' : 'trials.jsonl');
  const prior=fs.existsSync(results)?fs.readFileSync(results,'utf8').trim().split('\n').map(s=>JSON.parse(s)):[];
  for (const [i,r] of prior.entries()) {
    assert.deepEqual({wave:r.wave,order:r.order,arm:r.arm},trials[i]);
    assert.equal(r.status,'complete');
  }
  const tty=readline.createInterface({input:process.stdin,output:process.stdout});
  try {
    for (const spec of trials.slice(prior.length)) {
      const row=await trial(root,spec,q=>tty.question(q));
      fs.appendFileSync(results,JSON.stringify(row)+'\n',{mode:0o600});
      assert.equal(row.status,'complete');
      console.log(spec.wave,spec.arm,row.machineMs,'ms',row.inputTokens+row.outputTokens,'tokens');
    }
  } finally {tty.close();}
}
if (require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={accounting,schedule};
