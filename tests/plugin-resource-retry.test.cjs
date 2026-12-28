'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {create}=require('../desktop/preload-modules/plugin-resource-retry-intent');
const id='com.dkts.keithley-4200';
const pinned=require('../sdk/plugin-resource-recipes.json').recipes[0];
let recipe=pinned,asset;
const runtimeFile=require.resolve('../desktop/main-modules/plugin-resource-runtime');
let runtime;
if(process.env.DKDS_KULT_RESOURCE_FIXTURE){
 // Optional integration against the exact production-pinned package bytes.
 asset=fs.readFileSync(process.env.DKDS_KULT_RESOURCE_FIXTURE);
 runtime=require(runtimeFile);
 assert.deepEqual(runtime.verifyBundle(asset,recipe),asset);
}else{
 // Self-contained generic CI fixture: replace only the module's static
 // registry dependency at test-load time. Production still accepts no registry
 // or config from any caller. The production digest validator remains intact.
 const hash=raw=>require('node:crypto').createHash('sha256').update(raw).digest('hex');
 const text='int proof(void){return 0;}';
 const member={name:'Proof.c',bytes:Buffer.byteLength(text),sha256:hash(text),text};
 const data={schema:1,pluginId:id,recipe:pinned.id,revision:'fixture',libraries:[{name:'Fixture',modules:['Proof']}],files:[member]};
 asset=Buffer.from(JSON.stringify(data));
 recipe={...pinned,revision:data.revision,bytes:asset.length,sha256:hash(asset),libraries:data.libraries,files:[{name:member.name,bytes:member.bytes,sha256:member.sha256}]};
 const {createRequire,wrap}=require('node:module'),realRequire=createRequire(runtimeFile),localModule={exports:{}};
 const localRequire=name=>name==='../../sdk/plugin-resource-recipes.json'?{recipes:[recipe]}:realRequire(name);
 require('node:vm').runInThisContext(wrap(fs.readFileSync(runtimeFile,'utf8')),{filename:runtimeFile})(
  localModule.exports,localRequire,localModule,runtimeFile,path.dirname(runtimeFile));
 runtime=localModule.exports;
}
const {createPluginResourceRuntime,wirePluginResourceRuntime}=runtime;
const sleep=() => new Promise(r=>setImmediate(r));
async function settle(r){while(r.busy()) await sleep();}
test('failed launch remains dormant until one explicit valid retry and gets a fresh job',async ()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'resource-retry-fixture-'));const jobs=[];let finish;
 const r=createPluginResourceRuntime({userData:dir,platform:'win32',exists:()=>true,getPackage:()=>({manifest:{id},files:{[recipe.asset]:asset}}),runner:async stage=>{jobs.push(stage.job);if(jobs.length===1)throw Error('fixture only');return new Promise(resolve=>finish=resolve);}});
 try{
  await r.check();assert.equal(r.status()[0].state,'failed');
  await r.check();assert.equal(jobs.length,1);
  assert.equal(r.retry('unknown.owner'),false);
  assert.equal(r.retry(id),true);assert.equal(r.retry(id),false);
  assert.equal(r.status()[0].state,'installing');assert.equal(jobs.length,2);assert.notEqual(jobs[0],jobs[1]);
  finish('installed');await settle(r);assert.equal(r.status()[0].state,'installed');assert.equal(r.retry(id),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('unavailable cannot trigger malicious resource, then recovers after valid asset; non-local refused',async ()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'resource-retry-fixture-'));let bytes='bad',local=true,calls=0;
 const r=createPluginResourceRuntime({userData:dir,platform:'win32',exists:()=>local,getPackage:()=>({manifest:{id},files:{[recipe.asset]:bytes}}),runner:async()=>{calls++;return 'installed';}});
 try{
  await r.check();assert.equal(r.status()[0].state,'unavailable');assert.equal(r.retry(id),true);await settle(r);assert.equal(calls,0);
  local=false;assert.equal(r.retry(id),false);local=true;
  bytes=asset;assert.equal(r.retry(id),true);await settle(r);assert.equal(r.status()[0].state,'installed');assert.equal(calls,1);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('only accepted primary invocation can request retry; lifecycle preserves disabled window',async()=>{
 let start,events={},handlers={},retries=[];
 const app={getPath:()=>os.tmpdir(),whenReady:()=>new Promise(r=>start=r),on:(k,f)=>events[k]=f};
 const ipcMain={handle:(k,f)=>handlers[k]=f};const owner={};
 wirePluginResourceRuntime({app,ipcMain,getPackage:()=>null,acceptRetry:event=>event===owner,createRuntime:()=>({start(){},stop(){},status(){return[]},retry(x){retries.push(x);return true;}})});
 const invoke=(event,x)=>handlers['plugins:resourceRetry'](event,x);
 assert.equal(invoke(owner,id),false);start();await Promise.resolve();assert.equal(invoke({},id),false);assert.equal(invoke(owner,id),true);assert.deepEqual(retries,[id]);events['will-quit']();assert.equal(invoke(owner,id),false);
});
test('preload accepts exactly one real matching card click, rejects fake, wrong owner and stale clicks',()=>{
 let handler,now=0;const doc={addEventListener:(type,cb,capture)=>{assert.equal(type,'click');assert.equal(capture,true);handler=cb;}},r=create({document:doc,eligible:true,now:()=>now});
 const card={dataset:{pluginId:id}},btn={closest:s=>card,disabled:false},target={closest:s=>btn};
 handler({isTrusted:false,target});assert.equal(r.consume(id),false);
 handler({isTrusted:true,target});assert.equal(r.consume('other'),false);assert.equal(r.consume(id),false);
 handler({isTrusted:true,target});assert.equal(r.consume(id),true);assert.equal(r.consume(id),false);
 handler({isTrusted:true,target});now=2000;assert.equal(r.consume(id),false);
 handler({isTrusted:true,target:{closest:()=>null}});assert.equal(r.consume(id),false);
 const other=create({document:{addEventListener:()=>assert.fail()},eligible:false});assert.equal(other.consume(id),false);
});

test('100 waiting runs and explicit failures leave no staged jobs, only unrelated files survive',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'resource-cleanup-proof-'));
 const root=path.join(dir,'plugin-resources',recipe.id);
 const original=path.join(dir,'original.measurement'),unrelated=path.join(root,'unrelated');
 fs.mkdirSync(unrelated,{recursive:true});fs.writeFileSync(original,'original');fs.writeFileSync(path.join(unrelated,'preserve'),'untouched');
 const jobs=new Set();let failed=false;
 const r=createPluginResourceRuntime({userData:dir,platform:'win32',exists:()=>true,getPackage:()=>({manifest:{id},files:{[recipe.asset]:asset}}),runner:async stage=>{
  assert(!jobs.has(stage.job));jobs.add(stage.job);assert.deepEqual(fs.readFileSync(stage.bundle),asset);
  const work=path.join(stage.job,'kult-build-fixture','kiuser','usrlib');fs.mkdirSync(work,{recursive:true});fs.writeFileSync(path.join(work,'output.tmp'),'synthetic compile');
  if(failed)throw Error('fixture failure');return 'waiting-idle';
 }});
 try{
  for(let i=0;i<100;i++){
   await r.check();assert.equal(r.status()[0].state,'waiting-idle');
   assert.deepEqual(fs.readdirSync(root),['unrelated']);
  }
  failed=true;await r.check();assert.equal(r.status()[0].state,'failed');
  for(let i=0;i<15;i++){assert(r.retry(id));await settle(r);assert.equal(r.status()[0].state,'failed');assert.deepEqual(fs.readdirSync(root),['unrelated']);}
  assert.equal(jobs.size,116);assert.equal(fs.readFileSync(original,'utf8'),'original');assert.equal(fs.readFileSync(path.join(unrelated,'preserve'),'utf8'),'untouched');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('cleanup refuses same-name ordinary directory replacement and junction outside the owned stage',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'resource-cleanup-boundary-'));
 const root=path.join(dir,'plugin-resources',recipe.id),original=path.join(dir,'original');
 fs.mkdirSync(original);fs.writeFileSync(path.join(original,'measurement'),'irreplaceable');
 let job,retired,call=0;
 const r=createPluginResourceRuntime({userData:dir,platform:'win32',exists:()=>true,getPackage:()=>({manifest:{id},files:{[recipe.asset]:asset}}),runner:async stage=>{
  job=stage.job;call++;
  if(call===1){
   retired=job+'.retired';fs.renameSync(job,retired);fs.mkdirSync(job);fs.writeFileSync(path.join(job,'replacement-data'),'do not delete');
  }else fs.symlinkSync(original,path.join(job,'junction'),'junction');
  return 'waiting-idle';
 }});
 try{
  await r.check();assert.equal(r.status()[0].state,'failed');await r.check();assert.equal(call,1);assert.equal(fs.readFileSync(path.join(job,'replacement-data'),'utf8'),'do not delete');assert(fs.existsSync(path.join(retired,'resource.json')));
  assert(r.retry(id));await settle(r);
  assert(fs.lstatSync(path.join(job,'junction')).isSymbolicLink());assert.equal(fs.readFileSync(path.join(original,'measurement'),'utf8'),'irreplaceable');assert.equal(fs.readdirSync(root).length,3);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('timeout with potentially surviving child retains only its isolated stage',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'resource-cleanup-timeout-'));let first;
 const r=createPluginResourceRuntime({userData:dir,platform:'win32',exists:()=>true,getPackage:()=>({manifest:{id},files:{[recipe.asset]:asset}}),runner:async stage=>{
  if(!first){first=stage.job;const err=Error('fixture still running');err.retainResourceStage=true;throw err;}
  return 'installed';
 }});
 try{
  await r.check();assert.equal(r.status()[0].state,'failed');assert(fs.existsSync(path.join(first,'resource.json')));
  assert(r.retry(id));await settle(r);assert.equal(r.status()[0].state,'installed');assert.deepEqual(fs.readdirSync(path.dirname(first)),[path.basename(first)]);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('verified online fallback is downloaded once across waiting, launch failure and one explicit retry',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'resource-online-retry-'));let gets=0,runs=0,embedded;
 const r=createPluginResourceRuntime({userData:dir,platform:'win32',exists:()=>true,getPackage:()=>({manifest:{id},files:embedded===undefined?{}:{[recipe.asset]:embedded}}),fetcher:async(url)=>{assert.equal(url,recipe.url);gets++;return {status:200,body:[asset]};},runner:async()=>{runs++;if(runs===1)return'waiting-idle';if(runs===2)throw Error('fixture failed');return'installed';}});
 try{
  await r.check();assert.equal(r.status()[0].state,'waiting-idle');assert.equal(gets,1);
  await r.check();assert.equal(r.status()[0].state,'failed');assert.equal(gets,1);
  assert.equal(r.retry(id),true);await settle(r);assert.equal(r.status()[0].state,'installed');assert.equal(gets,1);assert.equal(runs,3);
 }finally{r.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
test('bad download never enters cache; invalid embedded always rejects despite verified fallback; absent plugin stops use',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'resource-online-retry-'));let gets=0,runs=0,embedded,installed=true;
 const r=createPluginResourceRuntime({userData:dir,platform:'win32',exists:()=>true,getPackage:()=>installed?{manifest:{id},files:embedded===undefined?{}:{[recipe.asset]:embedded}}:null,fetcher:async()=>({status:200,body:[++gets===1?Buffer.from('bad'):asset]}),runner:async()=>{runs++;return'waiting-idle';}});
 try{
  await r.check();assert.equal(r.status()[0].state,'unavailable');assert.equal(gets,1);assert.equal(runs,0);
  assert.equal(r.retry(id),true);await settle(r);assert.equal(r.status()[0].state,'waiting-idle');assert.equal(gets,2);assert.equal(runs,1);
  embedded='tampered';await r.check();assert.equal(r.status()[0].state,'unavailable');assert.equal(gets,2);assert.equal(runs,1);
  installed=false;await r.check();assert.equal(r.status()[0].state,'not-installed');assert.equal(gets,2);assert.equal(runs,1);
  installed=true;embedded=undefined;await r.check();assert.equal(r.status()[0].state,'waiting-idle');assert.equal(gets,3);assert.equal(runs,2);
 }finally{r.stop();fs.rmSync(dir,{recursive:true,force:true});}
});

test('resource retry reuses authoritative main document identity and allows only live product modes',()=>{
 const {EventEmitter}=require('node:events');
 const {createOwnerIdentity,validateLiveMode}=require('../desktop/main-modules/plugin-hot-runtime');
 const {pathToFileURL}=require('node:url');const wc=new EventEmitter();
 wc.isDestroyed=()=>false;wc.mainFrame={url:pathToFileURL(path.join(__dirname,'../src/index.html')).href};
 let closed=false;const win={webContents:wc,isDestroyed:()=>closed};const identify=createOwnerIdentity({primary:()=>win,revoke:()=>{}});
 const own={sender:wc,senderFrame:wc.mainFrame};
 assert(identify(own));assert(!identify({sender:{},senderFrame:wc.mainFrame}));assert(!identify({sender:wc,senderFrame:{url:wc.mainFrame.url}}));
 wc.mainFrame.url='file:///wrong/src/index.html';assert(!identify(own));wc.mainFrame.url=pathToFileURL(path.join(__dirname,'../src/index.html')).href;
 closed=true;assert(!identify(own));
 assert(validateLiveMode(null,own));assert(validateLiveMode({mode:()=> 'ordinary'},own));assert(validateLiveMode({mode:()=> 'live'},own));
 assert(!validateLiveMode({mode:()=> 'trial'},own));assert(!validateLiveMode({mode:()=>{throw Error('disposed')}},own));
});

test('always-on dual resource fixture: cold v1, unconfirmed trial, hot v2, failure retry, downgrade, no fallback for v2',async()=>{
 const crypto=require('node:crypto'),digest=b=>crypto.createHash('sha256').update(b).digest('hex');
 const make=version=>{const key='keithley-4200-kult-v'+version,revision='fixture-'+version,source='/* inert fixture '+version+' */',file={name:'Smutimed.c',bytes:Buffer.byteLength(source),sha256:digest(source),text:source},libraries=[{name:'Fixture'+version,modules:['Smutimed']}];const raw=Buffer.from(JSON.stringify({schema:1,pluginId:id,recipe:key,revision,libraries,files:[file]}));return {raw,policy:{...pinned,id:key,revision,asset:'resources/kult-v'+version+'.json',bytes:raw.length,sha256:digest(raw),libraries,files:[{name:file.name,bytes:file.bytes,sha256:file.sha256}]}};};
 const v1=make(1),v2=make(2),localModule={exports:{}},{createRequire,wrap}=require('node:module'),realRequire=createRequire(runtimeFile);
 require('node:vm').runInThisContext(wrap(fs.readFileSync(runtimeFile,'utf8')),{filename:runtimeFile})(localModule.exports,name=>name==='../../sdk/plugin-resource-recipes.json'?{recipes:[v1.policy,v2.policy]}:realRequire(name),localModule,runtimeFile,path.dirname(runtimeFile));
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'resource-two-recipes-')),script1=path.join(dir,'v1.ps1'),script2=path.join(dir,'v2.ps1');fs.writeFileSync(script1,'# fixed v1 test script');fs.writeFileSync(script2,'# fixed v2 test script');
 let selected={manifest:{id,version:'0.8.286'},files:{[v1.policy.asset]:v1.raw}},runs=[],fetches=0,failed=false;
 const r=localModule.exports.createPluginResourceRuntime({userData:dir,platform:'win32',exists:()=>true,getPackage:()=>selected,scriptPath:script1,scriptPathV2:script2,fetcher:async()=>{fetches++;throw Error('no fixture download');},runner:async(stage,recipe)=>{runs.push(recipe.id);assert.deepEqual(fs.readFileSync(stage.runner),fs.readFileSync(recipe.id===v1.policy.id?script1:script2));if(recipe.id===v2.policy.id&&!failed){failed=true;throw Error('synthetic v2 launch failure');}return 'installed';}});
 try{
  await r.check();assert.deepEqual(r.status().map(x=>x.state),['installed']);assert.deepEqual(runs,[v1.policy.id]);
  selected={manifest:{id,version:'0.8.287'},files:{[v1.policy.asset]:v1.raw,[v2.policy.asset]:v2.raw},resourceSelectionPending:true};await r.check();assert.deepEqual(r.status().map(x=>x.state),['installed']);
  delete selected.resourceSelectionPending;r.status();await settle(r);assert.deepEqual(r.status().map(x=>x.state),['installed','failed']);
  assert.equal(r.retry('wrong-owner'),false);assert.equal(r.retry(id),true);await settle(r);assert.deepEqual(r.status().map(x=>x.state),['installed','installed']);assert.deepEqual(runs,[v1.policy.id,v2.policy.id,v2.policy.id]);
  selected={manifest:{id,version:'0.8.286'},files:{[v1.policy.asset]:v1.raw}};await r.check();assert.deepEqual(r.status().map(x=>x.state),['installed']);assert.equal(fetches,0);
  selected={manifest:{id,version:'0.8.287'},files:{[v1.policy.asset]:v1.raw,[v2.policy.asset]:'tampered v2'}};await r.check();assert.deepEqual(r.status().map(x=>x.state),['installed','unavailable']);assert.deepEqual(runs,[v1.policy.id,v2.policy.id,v2.policy.id]);assert.equal(fetches,0);
 }finally{r.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
