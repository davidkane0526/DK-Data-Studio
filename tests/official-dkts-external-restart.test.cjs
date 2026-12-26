'use strict';
// Offline proof using immutable official public archives only. No hardware,
// main renderer or user profile is opened. Both fixture paths are explicit.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createExternalSelection:create,acceptsExternalManifest:exactManifest,stockCoreVersion}=require('../desktop/main-modules/official-dkts-product-runtime');
const {readValidatedPluginPackageBytes:readPackage,writePluginPackage}=require('../desktop/plugin-package-reader');
const {exposed}=require('../desktop/main-modules/plugin-hot-runtime');
const {URL}=require('../desktop/main-modules/official-dkts-plugin-verifier');
const ID='com.dkts.keithley-4200',ACTIVITY='dkts-keithley-4200';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function publishedFixture(version,dir,hashes){
 assert(dir,'Supply immutable official fixture directory for v'+version);
 const archive=fs.readFileSync(path.join(dir,'DKTS-4200A-native-v'+version+'.dkplugin')),
  index=fs.readFileSync(path.join(dir,'latest-recovery.json')),signature=fs.readFileSync(path.join(dir,'latest-recovery.json.sig'));
 assert.deepEqual([archive,index,signature].map(sha),hashes);
 const row=JSON.parse(index);assert.equal(row.version,version);return {archive,index,signature,row};
}
const old=publishedFixture('0.8.272',process.env.DKDS_OFFICIAL_EXTERNAL_272_DIR,['23e62ffe79ec6d5282fb6b1ee91689ca98f288565f0db92d127a7fd5a5963add','67a0fa530f8bd0f487594ee4350331fe6d9eb6614770520922f9b41ecf036c75','b6e342199f22933979b3ee0e652ea20fa2875c24418ad047ec135ca609e76055']);
const next=publishedFixture('0.8.273',process.env.DKDS_OFFICIAL_EXTERNAL_273_DIR,['22658473655f982d992849fb65e6cfbd86a6c5c2889f7953e46dc91234d363f3','7a3c5cb2bb2c6309d07d011c93a30eb79ddb6af5709d644ea3765bfcd35df77a','f53ae09c486b036d92302d683e8bff408708e99f08815505fa89f27c708cd016']);

function historicalProject(root){
 const vm=require('node:vm'),window={},context=vm.createContext({window,console,structuredClone,queueMicrotask});
 for(const name of ['edit-memory','table-owner-feed','model']){
  const file=path.resolve(__dirname,'../src/core/data',name+'.js');vm.runInContext(fs.readFileSync(file,'utf8'),context,{filename:file});
 }
 const D=window.DKDSData,store=D.createStore(),F=require('../src/core/project/format');
 const run='ci-stock-retention',id='dkts:kxci:'+run;
 // Deliberately known fixture, not instrument output. This uses the ordinary historical
 // acquisition schema so the real Store classifies the rows as protected on reopen.
 store.add(D.createTable({id,semanticType:'science.transport.iv',metadata:{testFixture:'signed-update-readback-only',instrument:'KI4200A',rawInstrumentResponse:true,acquisition:{runId:run,provenance:'source'},dktsRun:{provenance:'kxci-native-acquisition'}},columns:[{key:'Vd',unit:'V',values:[-0.25,0,0.25]},{key:'Id',unit:'A',values:[-2e-9,1e-12,3e-9]}]}));
 assert.equal(store.hasProtectedAcquisition(id),true);
 const dataModel=D.serializeStore(store),bytes=Buffer.from(F.serializeProject({format:F.FORMAT,schemaVersion:F.SCHEMA_VERSION,version:'3.72.105',dataModel,host:{projectId:'isolated-stock-preservation'},plugins:{}}),'utf8');
 const p=path.join(root,'projects','preserved-historical.dkds.json');fs.mkdirSync(path.dirname(p));fs.writeFileSync(p,bytes,{flag:'wx'});
 const stamp=()=>{const s=fs.statSync(p,{bigint:true});return [s.dev,s.ino,s.size,s.mtimeNs,s.birthtimeNs];},savedStamp=stamp();
 const ref=structuredClone(dataModel);
 return ()=>{
  const current=fs.readFileSync(p);assert(current.equals(bytes),'Prior protected project bytes changed');assert.deepEqual(stamp(),savedStamp,'Original protected project was rewritten or replaced');
  const reopened=D.restoreStore(F.parseProjectBytes(current).project.dataModel);
  assert.equal(reopened.hasProtectedAcquisition(id),true);assert.deepEqual(structuredClone(D.serializeStore(reopened)),ref,'Protected columns, units, values and history must round-trip');
 };
}

function fixture(t,baseBytes=old.archive){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-stock-dkts-')),pluginDir=path.join(root,'plugins'),basePath=path.join(pluginDir,ID+'.dkplugin');
 fs.mkdirSync(pluginDir);fs.writeFileSync(basePath,baseBytes);const checkHistorical=historicalProject(root);
 t.after(()=>{try{checkHistorical();}finally{fs.rmSync(root,{recursive:true,force:true});}});
 const owner={},event={owner,document:'main-doc'},foreign={owner:{},document:'foreign'},dir=path.join(root,'signed-external-'+sha(ID)+'-v1');
 const control={captures:0,document:'main-doc',lease:true,approved:true,approvals:0,requests:0,afterConfirm:null,feed:next,tamper:''};
 const captureBase=()=>{
  control.captures++;
  if(!fs.existsSync(basePath))return null;
  const bytes=fs.readFileSync(basePath),stat=fs.statSync(basePath,{bigint:true});
  return {bytes,digest:sha(bytes),revision:['dev','ino','size','mtimeNs','ctimeNs','birthtimeNs'].map(k=>String(stat[k])).join(':'),installedPath:basePath,pkg:readPackage(bytes)};
 };
 async function fetcher(url,options){
  control.requests++;assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
  const q=control.feed;let bytes=url===URL+'latest-recovery.json'?q.index:url===URL+'latest-recovery.json.sig'?q.signature:url===q.row.url?q.archive:null;
  assert(bytes,'Unexpected official URL: '+url);bytes=Buffer.from(bytes);
  if((control.tamper==='index'&&url===URL+'latest-recovery.json')||(control.tamper==='archive'&&url===q.row.url))bytes[0]^=1;
  return {ok:true,url,redirected:false,headers:new Headers({'content-length':String(bytes.length)}),body:new ReadableStream({start(c){c.enqueue(bytes);c.close();}})};
 }
 const start=()=>{
  const host=create({userData:root,coreVersion:'3.72.105',captureBase,leaseHeld:()=>control.lease,
   exactMain:e=>e?.owner===owner&&e.document===control.document?{owner,document:e.document}:null,
   confirm:async(e,dialog)=>{assert.equal(e.owner,owner);control.approvals++;assert(dialog.message.includes(control.feed.row.sha256));assert(dialog.message.includes(control.feed.row.version));control.afterConfirm?.();return control.approved;},fetcher});
  return {host,start:host.beginStartup()};
 };
 const scope=version=>({pluginId:ID,activityId:ACTIVITY,version});
 const operation=(op,version='0.8.272')=>({operation:op,scope:scope(version),version:control.feed.row.version,sha256:control.feed.row.sha256});
 const list=(host,e=event)=>{
  const base=captureBase(),selection=host.selectExternal(base),pkg=selection?.pkg||base.pkg;
  return host.externalList(e,{packages:[exposed(pkg)],errors:[]});
 };
 const unchanged=()=>{checkHistorical();assert(fs.readFileSync(basePath).equals(baseBytes),'Approved prior local base bytes must remain unchanged');};
 const archivePath=digest=>path.join(dir,'package-'+digest+'.dkplugin');
 return {root,dir,basePath,event,foreign,control,captureBase,start,operation,list,unchanged,archivePath};
}
test('exact official updater shape and native signed check/approval failures do not modify local base',async t=>{
 assert(exactManifest(readPackage(old.archive).manifest));assert(exactManifest(readPackage(next.archive).manifest));
 for(const mut of [m=>m.workspace.role='bottom',m=>m.workspace.defaultSuper=false,m=>m.window.activity='foreign',m=>m.window.persistence='global',m=>m.window.dependencies=[],m=>m.tasks[0].imports=[],m=>m.pluginDependencies[0].id='foreign',m=>m.systemCritical=true]){
  const m=structuredClone(readPackage(next.archive).manifest);mut(m);assert.equal(exactManifest(m),false);
 }
 const f=fixture(t),{host,start}=f.start();assert.equal(start.state,'ordinary');assert.equal(f.control.captures,0,'ordinary cold startup never reparses a multi-megabyte ZIP without a selector');
 assert(host.availability(f.event));assert(!host.availability(f.foreign));
 await assert.rejects(host.request(f.foreign,f.operation('check')));assert.equal(f.control.requests,0);
 const check=await host.request(f.event,f.operation('check'));assert.equal(check.version,'0.8.273');assert.equal(check.available,true);
 assert.equal(f.control.approvals,0);assert(!fs.existsSync(f.dir));f.unchanged();
 await assert.rejects(host.request(f.event,{...f.operation('install'),sha256:'0'.repeat(64)}));assert.equal(f.control.approvals,0);
 f.control.tamper='index';await assert.rejects(host.request(f.event,f.operation('install')));f.control.tamper='';assert.equal(f.control.approvals,0);
 f.control.approved=false;assert.deepEqual(await host.request(f.event,f.operation('install')),{cancelled:true});
 f.control.approved=true;f.control.tamper='archive';await assert.rejects(host.request(f.event,f.operation('install')));f.control.tamper='';
 f.control.afterConfirm=()=>{f.control.document='new-doc';};await assert.rejects(host.request(f.event,f.operation('install')));
 assert(!fs.existsSync(f.dir));f.unchanged();
});
test('one approved official ZIP stages for normal restart, exact document-bound trial settles and local replacement wins',async t=>{
 const f=fixture(t);let {host}=f.start();
 const staged=await host.request(f.event,f.operation('install'));assert.equal(staged.requiresRestart,true);assert.equal(staged.pendingVersion,'0.8.273');
 assert.equal(f.control.approvals,1);assert.equal(host.selectExternal(f.captureBase()),null);f.unchanged();
 assert(fs.readFileSync(f.archivePath(old.row.sha256)).equals(old.archive));
 assert(fs.readFileSync(f.archivePath(next.row.sha256)).equals(next.archive));
 const sameStage=await host.request(f.event,f.operation('install'));assert.equal(sameStage.pendingVersion,'0.8.273');assert.equal(f.control.approvals,1);
 ({host}=f.start());const trial=host.selectExternal(f.captureBase());assert.equal(trial.revision.version,'0.8.273');assert.equal(trial.trial,true);assert.equal(trial.pkg.installedPath,f.basePath);
 assert.equal(f.list(host,f.foreign).officialExternalTrial,undefined);
 const list=f.list(host),receipt=list.officialExternalTrial;assert.deepEqual(list.trialIds,[ID]);assert.equal(receipt.pluginId,ID);assert.equal(receipt.sha256,next.row.sha256);
 const input={operation:'settle-external',trialToken:receipt.trialToken,version:receipt.version,keep:true};
 await assert.rejects(host.request(f.foreign,input));await assert.rejects(host.request(f.event,{...input,version:'0.8.272'}));
 const ack=await host.request(f.event,input);assert.equal(ack.version,'0.8.273');await assert.rejects(host.request(f.event,input));
 assert.equal(f.list(host).officialExternalTrial,undefined);
 ({host}=f.start());assert.equal(host.selectExternal(f.captureBase()).revision.digest,next.row.sha256);
 assert.equal((await host.request(f.event,f.operation('check','0.8.273'))).available,false);f.unchanged();
 // Native explicit same-byte local install must retire the signed selector;
 // immutable signed/old revisions remain untouched.
 host.localChanged(ID);assert.equal(host.selectExternal(f.captureBase()),null);
 ({host}=f.start());assert.equal(host.selectExternal(f.captureBase()),null);assert(fs.readFileSync(f.archivePath(next.row.sha256)).equals(next.archive));f.unchanged();
});
test('tampered or interrupted trial rolls back verified prior, not mutable renderer input',async t=>{
 for(const mode of ['tamper','interrupt','reject','readonly','local-replace']){
  const f=fixture(t);let {host}=f.start();await host.request(f.event,f.operation('install'));f.unchanged();
  if(mode==='tamper'){const bad=Buffer.from(next.archive);bad[bad.length-1]^=1;fs.writeFileSync(f.archivePath(next.row.sha256),bad);}
  if(mode==='local-replace'){const tmp=f.basePath+'.tmp';fs.writeFileSync(tmp,next.archive);fs.renameSync(tmp,f.basePath);({host}=f.start());assert.equal(host.selectExternal(f.captureBase()),null);assert.equal(f.captureBase().pkg.manifest.version,'0.8.273');continue;}
  let run=f.start();host=run.host;
  if(mode==='tamper'){assert.equal(run.start.state,'rolled-back');assert.equal(host.selectExternal(f.captureBase()),null);}
  else if(mode==='reject'){
   const receipt=f.list(host).officialExternalTrial;const ack=await host.request(f.event,{operation:'settle-external',trialToken:receipt.trialToken,version:receipt.version,keep:false});
   assert.equal(ack.rolledBack,true);assert.equal(ack.package.manifest.version,'0.8.272');assert.equal(ack.package.installedPath,f.basePath);assert.deepEqual(ack.package.files,readPackage(old.archive).files);assert.equal(ack.package.packageGeneration,exposed(readPackage(old.archive)).packageGeneration);assert.equal(host.selectExternal(f.captureBase()),null);
  }else{
   assert.equal(run.start.state,'trial');
   if(mode==='readonly')f.control.lease=false;
   run=f.start();host=run.host;assert.equal(host.selectExternal(f.captureBase()),null);
   if(mode==='readonly'){assert(host.availability(f.event));await assert.rejects(host.request(f.event,f.operation('check')));}
   else assert.equal(run.start.state,'rolled-back');
  }
  f.unchanged();
 }
});
test('consecutive official updates preserve exact previous signed revision on rollback',async t=>{
 // Synthetic ordinary initial revision uses the actual .272 source and a
 // lower manifest version only as a local fixture; .272/.273 signed archives
 // and witness bytes remain real and immutable.
 const local=readPackage(old.archive);const base=writePluginPackage({...local,manifest:{...local.manifest,version:'0.8.271'}});
 const f=fixture(t,base);f.control.feed=old;let {host}=f.start();
 await host.request(f.event,f.operation('install','0.8.271'));({host}=f.start());
 let receipt=f.list(host).officialExternalTrial;
 await host.request(f.event,{operation:'settle-external',trialToken:receipt.trialToken,version:receipt.version,keep:true});
 f.control.feed=next;await host.request(f.event,f.operation('install','0.8.272'));({host}=f.start());
 assert.equal(host.selectExternal(f.captureBase()).revision.digest,next.row.sha256);
 receipt=f.list(host).officialExternalTrial;
 const result=await host.request(f.event,{operation:'settle-external',trialToken:receipt.trialToken,version:receipt.version,keep:false});
 assert.equal(result.sha256,old.row.sha256);assert.equal(result.package.manifest.version,'0.8.272');assert.deepEqual(result.package.files,readPackage(old.archive).files);assert.equal(result.package.packageGeneration,exposed(readPackage(old.archive)).packageGeneration);assert.equal(host.selectExternal(f.captureBase()).revision.digest,old.row.sha256);
 f.unchanged();assert(fs.readFileSync(f.archivePath(old.row.sha256)).equals(old.archive));assert(fs.readFileSync(f.archivePath(next.row.sha256)).equals(next.archive));
});
