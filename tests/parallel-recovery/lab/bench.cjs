'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { head, parts } = require('./data.json');
const builds = require('./build.json');
const scenarios = ["clean","retry","slow","store-error","killed","approval","old-wait","revoked","changed-head","remote-gap","verify-fail","new-join"];
const one = n=>Math.round(1000*n)/1000;
const bytes = dir=>fs.readdirSync(dir,{withFileTypes:true}).reduce((s,f)=>{
  const p=join(dir,f.name);
  return s+(f.isDirectory()?bytes(p):fs.statSync(p).size);
},0);
function command(engine,version,folder,scenario,mode) {
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[join(__dirname,engine+version,'run.cjs'),folder,scenario,mode],
      {cwd:folder,env:{},stdio:['ignore','pipe','pipe'],timeout:20000});
    let out='',err='';
    child.stdout.on('data',chunk=>out+=chunk);
    child.stderr.on('data',chunk=>err+=chunk);
    child.on('error',reject);
    child.on('close',(status,signal)=>{
      try {
        if (err || (status !== 0 && signal !== 'SIGKILL')) throw Error([engine,version,scenario,mode,status,signal,err.slice(-1400)].join(' '));
        const value=JSON.parse(out);
        assert.equal(signal,value.state==='killed'?'SIGKILL':null);
        assert.ok(value.peak>0);
        resolve(value);
      } catch(error) {reject(error);}
    });
  });
}

async function trial(scenario,pair,engine,order,version=2) {
  const folder=fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(),'wr-branch-')));
  const path=name=>join(folder,name);
  const exists=name=>fs.existsSync(path(name));
  const put=(name,data)=>fs.writeFileSync(path(name),JSON.stringify(data)+'\n',{flag:'wx',mode:0o600});
  const get=name=>JSON.parse(fs.readFileSync(path(name),'utf8'));
  const events=()=>fs.readFileSync(path('audit'),'utf8').trim().split('\n').map(JSON.parse);
  try {
    const old=scenario==='old-wait';
    const gated=['approval','approval-gap','old-wait','revoked','changed-head'].includes(scenario);
    const refuse=['revoked','changed-head'].includes(scenario);
    const fault=['retry','store-error','killed'].includes(scenario);
    const gap=scenario==='remote-gap'||scenario==='receipt-gap';
    const recover=fault||gap||gated;
    const count=(old||scenario==='one-test')?2:scenario==='new-join'?7:3+(pair-1)%5;
    put('plan',{head,parts:parts.slice(0,count)});
    const invoke=(mode,ver=version)=>command(engine,ver,folder,scenario,mode);
    const begin=performance.now();
    const start=await invoke('start',old?1:version);
    const startMs=one(performance.now()-begin);
    const afterStartEngineBytes=bytes(path('engine'));
    let peakKiB=start.peak,state=start.state,recoveryMs=0;
    const startAudit=events();
    const waitCount=startAudit.filter(e=>e.action==='wait').length;
    assert.equal(waitCount,Number(gated));
    if (recover) {
      assert.equal(state,gated?'wait':gap||scenario==='killed'?'killed':'retry');
      assert.equal(startAudit.filter(e=>e.action==='saved').length,count-Number(!gap));
      if (!gap) {
        assert.equal(exists('remote'),false);
        assert.equal(startAudit.some(e=>e.action==='check'),false);
      } else {
        assert.ok(exists('reserved') && exists('remote'));
        assert.equal(exists('receipt'),scenario==='receipt-gap');
        fs.rmSync(path('engine'),{recursive:true});
      }
      if (gated && !refuse) {
        // A driver supplies the one requested answer outside the timed section.
        const pin=get('pin');
        if (old) assert.equal(pin.version,undefined);
        put('answer',{runId:pin.runId,head,waitId:get('requested').waitId,decision:'approved'});
      }
      if (scenario==='approval-gap') assert.equal((await invoke('between')).state,'killed');
      const before=performance.now();
      const resumes=await Promise.all([invoke('resume'),invoke('resume')]);
      recoveryMs=one(performance.now()-before);
      assert.equal(resumes.filter(x=>x.state==='busy').length,1);
      state=resumes.find(x=>x.state!=='busy').state;
      peakKiB=Math.max(peakKiB,...resumes.map(x=>x.peak));
    }
    const audit=events();
    const frequency=action=>audit.filter(e=>e.action===action).length;
    const completed=new Set();
    let savedRereads=0;
    for (const {id,action} of audit) {
      if (action==='read' && completed.has(id)) savedRereads++;
      if (action==='saved') {assert(!completed.has(id));completed.add(id);}
    }
    const checks=frequency('check'), posts=frequency('post');
    const approvalCount=Number(gated&&!refuse);
    const stats={reads:frequency('read'),savedRereads,cacheHits:frequency('hit'),
      extraInputs:Math.max(0,frequency('wait')-Number(gated))+Math.max(0,frequency('approval')-approvalCount),
      approvals:frequency('approval'),checks,posts,lookups:frequency('lookup'),state};
    assert.equal(stats.reads,count-Number(refuse)+Number(['retry','store-error'].includes(scenario)));
    assert.equal(completed.size,count-Number(refuse));
    if (!refuse) for(const part of parts.slice(0,count)) {
      const proof = get('result-'+part.id);
      assert.equal(proof.part.kind,part.kind);
      assert.equal(proof.digest,part.digest);
    }
    assert.equal(savedRereads,0);
    assert.equal(stats.extraInputs,0);
    assert.equal(stats.approvals,approvalCount);
    assert.equal(stats.lookups,Number(scenario==='remote-gap'));
    assert.equal(state,refuse||scenario==='verify-fail'?'blocked':'verified');
    assert.equal(checks,Number(!refuse));
    assert.equal(posts,Number(state==='verified'));
    assert.equal(exists('receipt'),!!posts);
    if (posts) assert.deepEqual(get('receipt'),get('remote'));
    assert.equal(fs.readdirSync(path('log')).filter(f=>f.endsWith('.verification.json')).length,checks);
    const engineBytes=bytes(path('engine'));
    const recordBytes=bytes(folder)-fs.statSync(path('audit')).size;
    const build=builds.find(x=>x.engine===engine && x.version===version);
    const row={platform:process.platform,arch:process.arch,node:process.version,engine,scenario,pair,order,
      width:count,startMs,recoveryMs,totalMs:one(startMs+recoveryMs),peakKiB,recordBytes,engineBytes,
      afterStartEngineBytes,artifactBytes:bytes(join(__dirname,engine+version)),dependencies:build.dependencies.length,
      stats,initialState:start.state,waitCount,contenders:recover?2:0};
    const replay=await invoke('again');
    assert.equal(replay.state,state);
    assert.deepEqual(events(),audit);
    return row;
  } finally {fs.rmSync(folder,{recursive:true,force:true});}
}
async function main() {
  const flag=process.argv[2];
  if (flag==='gap') {
    await trial(process.argv[3],1,process.argv[4],1);
    return;
  }
  if (flag==='check') {
    // The same acceptance checks apply to the initial release and both revisions.
    for (const e of ['ts','tg']) {
      for (const [version,pair] of [[0,1],[1,1],[2,1],[1,5],[2,5]]) {
        for (const s of ['clean','approval','retry']) await trial(s,pair,e,1,version);
      }
      await assert.rejects(trial('clean',5,e,1,0),/Unsupported input/);
      await trial('approval-gap',1,e,1);
      await trial('receipt-gap',1,e,1);
      await trial('old-wait',1,e,1);
      await trial('one-test',1,e,1,1);
      await assert.rejects(trial('one-test',1,e,1,2),/Incomplete branch set/);
    }
    console.log('38 maintenance + 4 gap trials passed');
    return;
  }
  assert.ok(['sample','measure'].includes(flag));
  for(let pair=1;pair<=(flag==='sample'?1:12);pair++) {
    for (const [index,scenario] of scenarios.entries()) {
      const order=(pair+index)%2?['ts','tg']:['tg','ts'];
      for(const [i,e] of order.entries()) console.log(JSON.stringify(await trial(scenario,pair,e,i+1)));
    }
  }
}
main().catch(error=>{console.error(error);process.exitCode=1});
