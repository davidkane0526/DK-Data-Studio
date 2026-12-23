'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime'),{create:policy,ID}=require('../desktop/main-modules/official-dkts-startup-selection');
const {readValidatedPluginPackageBytes:readPackage,writePluginPackage}=require('../desktop/plugin-package-reader');
const sample=readPackage(Buffer.from(fs.readFileSync(path.join(__dirname,'fixtures/electron-main-product-sample.b64'),'utf8').trim(),'base64'));
function packageFor(version){
 const activity='dkts-keithley-4200',manifest={...sample.manifest,id:ID,version,name:'Synthetic signed native policy',workspace:{...sample.manifest.workspace,activity,title:'Fixture',defaultSuper:true},window:{...sample.manifest.window,activity,title:'Fixture',prewarm:false}};
 let source=sample.files[manifest.entry],i=source.indexOf(',async ctx=>{');assert.ok(i>0);source='DKDSPlugins.define('+JSON.stringify(manifest)+source.slice(i);source=source.replaceAll('fixture-native-top',activity);
 return readPackage(writePluginPackage({...sample,manifest,files:{...sample.files,[manifest.entry]:source}}));
}
const signed=pkg=>({revision:{id:ID,version:pkg.manifest.version},bytes:writePluginPackage(pkg)});
function fixture(t,legacyVersion,legacyJson=false){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-official-legacy-policy-')),userData=path.join(directory,'profile'),appRoot=path.join(directory,'host'),folder=path.join(appRoot,'src','plugins','dkts');
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));fs.mkdirSync(folder,{recursive:true});fs.mkdirSync(path.join(userData,'plugin-overrides'),{recursive:true});
 const baseline=packageFor('0.8.264'),legacy=packageFor(legacyVersion),next=packageFor('0.8.265');
 fs.writeFileSync(path.join(folder,'plugin.json'),JSON.stringify(baseline.manifest));
 for(const [rel,contents] of Object.entries(baseline.files)){const file=path.join(folder,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,contents);}
 const file=path.join(userData,'plugin-overrides',ID+'.dkplugin'),bytes=legacyJson?Buffer.from(JSON.stringify({schema:1,manifest:legacy.manifest,files:legacy.files})):writePluginPackage(legacy);fs.writeFileSync(file,bytes);
 const runtime=createPluginPackageRuntime({app:{getPath:()=>userData,getAppPath:()=>appRoot},BrowserWindow:{getAllWindows:()=>[]}});
 return {runtime,file,bytes,baseline,legacy,next};
}
test('actual native package runtime preserves older legacy JSON/ZIP bytes and uses signed override selection, refuses unsigned mutations',async t=>{
 const f=fixture(t,'0.8.263',true),r=f.runtime,l=r.readOfficialLegacyOverride();assert.equal(l.state,'valid');assert.equal(l.pkg.manifest.version,'0.8.263');assert.deepEqual(fs.readFileSync(f.file),f.bytes);
 const p=policy({baselineVersion:'0.8.264',signedSelection:signed(f.next),legacy:l,readPackage,writer:true});r.configureOfficialSelection(p);
 assert.equal(r.readInstalledPluginOverrides().packages.find(x=>x.manifest.id===ID).manifest.version,'0.8.265');assert.equal(r.currentPluginPackage(ID).manifest.version,'0.8.265');
 assert.throws(()=>r.pluginInstallPlan(packageFor('0.8.266')),e=>e.code==='OFFICIAL_DKTS_SIGNED_CHANNEL_REQUIRED');
 assert.throws(()=>r.restoreInstalledPackage(ID),e=>e.code==='OFFICIAL_DKTS_SIGNED_CHANNEL_REQUIRED');
 await assert.rejects(r.installLanPluginPackage(writePluginPackage(packageFor('0.8.266'))),e=>e.code==='OFFICIAL_DKTS_SIGNED_CHANNEL_REQUIRED');
 assert.deepEqual(fs.readFileSync(f.file),f.bytes);
});
test('actual native legacy newer user package stays selected, never migrated or shadowed by older signed offer',t=>{
 const f=fixture(t,'0.8.266'),r=f.runtime,l=r.readOfficialLegacyOverride(),p=policy({baselineVersion:'0.8.264',signedSelection:signed(f.next),legacy:l,readPackage,writer:true});
 assert.equal(p.mode(),'legacy-active');assert.equal(p.writer,false);r.configureOfficialSelection(p);assert.equal(r.currentPluginPackage(ID).manifest.version,'0.8.266');assert.deepEqual(fs.readFileSync(f.file),f.bytes);
});

test('existing unreadable signed recovery record blocks ordinary startup and leaves original bytes untouched',async t=>{
 const {create:product}=require('../desktop/main-modules/official-dkts-product-runtime'),crypto=require('node:crypto');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-existing-recovery-')),appRoot=path.join(profile,'app.asar'),selector=path.join(profile,'official-dkts-verified-selector-v1');
 t.after(()=>fs.rmSync(profile,{recursive:true,force:true}));fs.mkdirSync(selector,{recursive:true});
 const archive=path.join(selector,'recovery-'+'a'.repeat(64)+'.checkpoint'),original=Buffer.from('protected original project checkpoint');fs.writeFileSync(archive,original);
 const ptr=path.join(selector,'selection-'+crypto.createHash('sha256').update(ID).digest('hex')+'.json');fs.writeFileSync(ptr,'unreadable original pointer');
 let exitCode=null;const app={isPackaged:true,getPath:()=>profile,getAppPath:()=>appRoot,exit:code=>{exitCode=code;}};
 const runtime=await product({app,appRoot,productAppId:'studio.dk.test',packageRuntime:{readBuiltinPluginPackage:()=>{throw Error('no ordinary plugin access');}}});
 assert.equal(runtime.recoveryBlocked,true);assert.equal(runtime.deferNativeStartup,true);assert.equal(runtime.mode({}),'denied');assert.equal(runtime.availability(),false);
 await assert.rejects(runtime.loadWindow({}),/未打开空白工程/);assert.deepEqual(fs.readFileSync(archive),original);assert.equal(fs.readFileSync(ptr,'utf8'),'unreadable original pointer');
 runtime.exitBlocked();assert.equal(exitCode,1);
});

test('signed hot retry keeps exact passive recovery pending longer, but stable undo and active logical work never bypass preflight',()=>{
 const {retryDelay,publicOutcome}=require('../desktop/main-modules/official-dkts-product-runtime');
 const passive={state:'deferred-active',targetReason:'RECOVERY_WRITE_PENDING',targetRetryable:true},run={state:'deferred-active',targetReason:'RUNTIME_BUSY',targetRetryable:true},undo={state:'deferred-active',targetReason:'UNDO_HISTORY',targetRetryable:true};
 const job={attempts:0,retryStartedAt:1000};for(let i=0;i<16;i++)assert.ok(retryDelay(job,passive,1000+i*1000)>0);
 assert.equal(retryDelay(job,passive,61000),null);assert.equal(retryDelay(job,undo,1000),null);
 assert.equal(retryDelay({attempts:8,retryStartedAt:1000},run,1001),null);
 assert.equal(retryDelay({attempts:0,retryStartedAt:1000},{...passive,targetRetryable:false},1001),null);
 assert.equal(retryDelay({attempts:0,retryStartedAt:1000},{...passive,state:'reconcile-required'},1001),null);
 assert.deepEqual(publicOutcome(undo),{state:'deferred-active',deferredReason:'UNDO_HISTORY',targetReason:'UNDO_HISTORY'});
 assert.deepEqual(publicOutcome({state:'deferred-active',reason:'secret-private-path',targetReason:'private',providerId:'builtin.connectivity-center',providerReason:'private-token'}),{state:'deferred-active',deferredReason:'hot-update-deferred'});
 assert.deepEqual(publicOutcome({state:'reconcile-required',error:'private project data'}),{state:'reconcile-required',deferredReason:'reconciliation-required'});
 assert.deepEqual(publicOutcome({state:'applied'}),{state:'applied'});
});

test('native official request persists approval before staged receipt and rehydrates exact approved bytes offline on a fresh document',async()=>{
 const vm=require('node:vm'),runtime=fs.readFileSync(path.join(__dirname,'../desktop/main-modules/official-dkts-product-runtime.js'),'utf8');
 const policy=runtime.slice(runtime.indexOf('const targetTransient='),runtime.indexOf('const selectorPointer='));
 const request=runtime.slice(runtime.indexOf(' async function request(event,input){'),runtime.indexOf(' async function loadWindow('));
 const id='com.dkts.keithley-4200',oldDigest='a'.repeat(64),digest='b'.repeat(64),stage={revision:{id,version:'0.8.265',digest},pkg:{manifest:{id,version:'0.8.265'}},oldDigest,bytes:123};
 let durable=null,failApproval=false,network=0,stageReads=0,events=[];
 const channel={approved:()=>durable,approve:row=>{events.push('approve');if(failApproval)return false;durable=row;return true;},
  check:()=>{network++;throw Error('offline');},stage:async()=>{stageReads++;events.push('stage');return stage;},recover:()=>({state:'ready'})};
 function documentHarness(projectId,frame,scopeValid=true){
  const scope={pluginId:id,activityId:'dkts-keithley-4200',version:'0.8.264',tabId:'tab',projectId};
  const wc={mainFrame:frame},event={senderFrame:frame};
  const sandbox={ID:id,channel,selection:{mode:()=> 'signed',current:()=>({manifest:{version:scope.version}})},supported:()=>true,currentScope:()=>scopeValid,
   scopeCopy:value=>({...value}),lease:{held:()=>true},primary:()=>({webContents:wc}),hotSupported:async()=>({supported:true}),
   setTimeout:()=>1,clearTimeout:()=>{},schedule:(event,job)=>events.push(['schedule',job.scope.projectId,job.staged.revision.digest]),module:{exports:{}}};
  vm.runInNewContext(policy+'\nlet pending=null,retry=null,scheduled=null,inProgress=false,lastOutcome=null,transport=null;'+request+'\nmodule.exports={request,pending:()=>pending};',sandbox);
  return {scope,event,...sandbox.module.exports};
 }
 const first=documentHarness('original-project',{});
 failApproval=true;await assert.rejects(first.request(first.event,{scope:first.scope,operation:'install',version:stage.revision.version,sha256:digest}),/approval not acknowledged/);
 assert.equal(durable,null);assert.equal(first.pending(),null);assert.deepEqual(events,['stage','approve']);
 failApproval=false;events=[];const outcome=await first.request(first.event,{scope:first.scope,operation:'install',version:stage.revision.version,sha256:digest});
 assert.equal(outcome.hotPending,true);assert.deepEqual(events,['stage','approve',['schedule','original-project',digest]]);
 assert.equal(durable,stage);assert.equal(network,0);
 // Simulate full native runtime recreation with fresh actual owner/project and
 // no network. No approval or staging action runs again.
 events=[];const second=documentHarness('fresh-project',{}),recovered=await second.request(second.event,{scope:second.scope,operation:'check'});
 assert.equal(recovered.pendingVersion,stage.revision.version);assert.equal(recovered.sha256,digest);assert.equal(recovered.hotStateVersion,stage.revision.version);assert.equal(recovered.installedVersion,'0.8.264');
 assert.deepEqual(events,[['schedule','fresh-project',digest]]);assert.equal(stageReads,2);assert.equal(network,0);
 await second.request(second.event,{scope:second.scope,operation:'check'});assert.equal(events.length,1);
 const stale=documentHarness('invalid-project',{},false);await assert.rejects(stale.request(stale.event,{scope:stale.scope,operation:'check'}),/owner unavailable/);assert.equal(stale.pending(),null);
 durable={...stage,bytes:0};const invalid=documentHarness('fresh-project',{});await assert.rejects(invalid.request(invalid.event,{scope:invalid.scope,operation:'check'}),/approval unavailable/);assert.equal(invalid.pending(),null);
});
