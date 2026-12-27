'use strict';
const fs = require('node:fs');
const {build, buildSync} = require('esbuild');
const {offlinePlugin, bundleNotices} = require('./scripts/build-candidates.cjs');
const {join} = require('node:path');
const crypto = require('node:crypto');
const path = name=>join(__dirname,name);
const read = name=>fs.readFileSync(path(name),'utf8');
const src = 'packages/workrelay/src/';
const files = [
  ['source',src+'supervisor/decision.ts'],
  ['test','tests/supervision/agent.test.cjs'],
  ['test','tests/supervision/recovery.test.cjs'],
  ['source',src+'providers/delivery.ts'],
  ['test','tests/supervision/decision.test.cjs'],
  ['docs','tests/supervision/README.ko.md'],
  ['docs','docs/architecture/roadmap.ko.md'],
];
const root = path('out');
fs.mkdirSync(join(root,'inputs'),{recursive:true});
fs.copyFileSync(path('packages/workrelay/native/flock.c'),join(root,'flock.c'));
fs.copyFileSync(path('bench.cjs'), join(root,'bench.cjs'));
buildSync({entryPoints:['facts.ts'],bundle:true,platform:'node',outfile:'out/facts.cjs'});
const {fingerprint}=require('./out/facts.cjs');
const parts = files.map(([kind,file],i)=>{
  const id = 'p'+i;
  const bytes = fs.readFileSync(path(file));
  fs.writeFileSync(join(root,'inputs',id),bytes);
  return {id,kind,digest:fingerprint({id,kind},bytes)};
});
const head = '6cef6f96fbd1cdd6e4fa7a6c850fc3acba06e1c9';
fs.writeFileSync(join(root,'data.json'),JSON.stringify({head,parts}));
const v1 = read('policy-v1.txt');
const baseline = read('facts.ts').replace(/^    case 'docs':.*\n/m,'');
const full = read('facts.ts');
if (baseline === full) throw Error('Missing new collector');
const measures = [];
async function bundle(engine,version) {
  const directory = join(root,engine+version);
  fs.mkdirSync(directory,{recursive:true});
  const select = {name:'variation',setup(builder) {
    builder.onResolve({filter:/^\.\/scheduler$/},()=>({path:path(engine+'.ts')}));
    builder.onLoad({filter:/\/policy\.ts$/},()=>({loader:'ts',contents:version===2?read('policy.ts'):v1}));
    builder.onLoad({filter:/\/facts\.ts$/},()=>({loader:'ts',contents:version===0?baseline:full}));
  }};
  const result = await build({
    entryPoints:['run.ts'],platform:'node',target:'node22',format:'cjs',
    bundle:true,minify:true,legalComments:'inline',metafile:true,write:false,plugins:[select,offlinePlugin],
    define:{WORKRELAY_BUILD_VERSION:JSON.stringify('0.11.0')},
  });
  const notices = bundleNotices(result,engine === 'tg');
  const inputs = Object.values(result.metafile.outputs)[0].inputs;
  const deps = new Set(Object.entries(inputs).filter(([name,x])=>name.includes('node_modules/')&&x.bytesInOutput)
    .map(([name])=>name.match(/^.*node_modules\/((?:@[^/]+\/)?[^/]+)/)[1]));
  const js = result.outputFiles[0].contents;
  fs.writeFileSync(join(directory,'run.cjs'),js);
  fs.writeFileSync(join(directory,'NOTICE.txt'),notices);
  measures.push({engine,version,jsBytes:js.byteLength,noticeBytes:Buffer.byteLength(notices),
    dependencies:[...deps].sort(),sha256:crypto.createHash('sha256').update(js).digest('hex')});
}
(async()=>{
  for(const version of [0,1,2])for(const engine of ['ts','tg']) await bundle(engine,version);
  fs.writeFileSync(join(root,'build.json'),JSON.stringify(measures,null,2)+'\n');
})().catch(err=>{console.error(err);process.exitCode=1});
