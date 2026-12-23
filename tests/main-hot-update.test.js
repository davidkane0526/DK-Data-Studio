'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const ctx=require('../src/core/plugins/kernel/modules/context');
const lifecycle=require('../src/core/plugins/kernel/modules/lifecycle');
const {bind:bindRoute,workspaceRoute}=require('../src/core/plugins/kernel/modules/main-hot-update-registry');
const {bind:bindMainOwner}=require('../src/core/plugins/kernel/modules/main-hot-update-owner');
const workspace=require('../src/app/modules/main-hot-update-workspace');
global.window={crypto:{randomUUID:()=>Math.random().toString()}};
function fixture(){
 const id='org.dkds.top.route',manifest={id,name:'Fixture',version:'1',pluginType:'workbench',window:{activity:'act',persistence:'project'},workspace:{role:'top',activity:'act'}};
 let factoryCalls=0;const definition={manifest,activate:()=>{factoryCalls++;},packageSource:'external'};
 ctx.definitions.push(definition);
 const owner={pluginId:id,ownerId:'main',projectId:'p1',tabId:'t1',activityId:'act',sessionId:'old',documentGeneration:'g1',version:'1'};
 const next={...owner,sessionId:'new',documentGeneration:'g2',version:'2'};
 const data1={schema:2,artifacts:[{id:'existing-1',kind:'data.table',rows:[-1,2],metadata:{raw:true,units:'A'}},{id:'derived-1',kind:'result.table',parents:['existing-1'],rows:[3],metadata:{derived:true}}]},data2={schema:2,artifacts:[{id:'existing-2',kind:'data.table',rows:[3],metadata:{raw:true}}]};
 const tabs=[{id:'t1',projectId:'p1',title:'one',projectPath:'A',dirty:true,mainView:{mode:'select'},pluginState:{[id]:{settings:{v:2}}},host:{projectId:'p1'},store:{data:data1,revision:7},savedProject:null},
 {id:'t2',projectId:'p2',title:'two',projectPath:null,dirty:true,mainView:{mode:'select'},pluginState:{[id]:{settings:{v:4}}},host:{projectId:'p2'},store:{data:data2,revision:8},savedProject:null}];
 const readRow=t=>({...t,artifactRevision:t.store.revision,unsettledHistory:false,unsettledImport:false});
 const capture=full=>workspace.capture({readTabs:()=>tabs,readActive:()=> 't1',readActivity:()=> 'act',readRow,serializeData:store=>store.data,full});
 const candidate={state:'ready',owner:next,previousOwner:owner,ticket:'ticket',packageDigest:'a'.repeat(64),checkpointReceipt:'checkpoint',artifactRevision:7,manifest:{...manifest,version:'2'},isolationProven:true};
 let nativeStatus=candidate,registry;
 const host={isAuxiliaryWindow:false,registerMainWorkspaceHotUpdate:c=>registry=c,captureMainHotUpdateTabs:capture,mainHotUpdateNativeStatus:async()=>nativeStatus};
 ctx.state.host=host;bindRoute(host,lifecycle.lockHotUpdate);
 return {id,manifest,definition,owner,next,tabs,candidate,capture,registry,data1,data2,get factoryCalls(){return factoryCalls},status:row=>nativeStatus=row,clean(){ctx.definitions.splice(ctx.definitions.indexOf(definition),1);ctx.active.delete(id);ctx.state.superPluginId=null;ctx.state.host=null;}};
}
test('main registration-only route stages no factory and commits only exact published native manifest, keeping old main definition',async()=>{
 const f=fixture();try{
  assert.equal((await f.registry.stage(f.candidate)).state,'ready');assert.equal(workspaceRoute(f.id),null);assert.equal(f.registry.verify(f.id,'ticket'),true);
  assert.throws(()=>lifecycle.assertHotUnlocked(f.id),/热更新/);
  f.status({...f.candidate,state:'published',packageDigest:'b'.repeat(64)});assert.equal((await f.registry.commit(f.id,'ticket')).state,'reconcile-required');
  f.status({...f.candidate,state:'published'});assert.equal((await f.registry.commit(f.id,'ticket')).state,'applied');
  assert.equal(workspaceRoute(f.id).workspaceVersion,'2');assert.equal(workspaceRoute(f.id).mainVersion,'1');assert.equal(f.definition.manifest.version,'1');assert.equal(f.factoryCalls,0);assert.deepEqual(f.data1.artifacts[0].rows,[-1,2]);assert.deepEqual(f.data2.artifacts[0].rows,[3]);lifecycle.assertHotUnlocked(f.id);
 }finally{f.clean();}
});
test('all-tab revision changes defer route and exact native discard releases old registry without overwrite',async()=>{
 const f=fixture();try{
  assert.equal((await f.registry.stage(f.candidate)).state,'ready');f.tabs[1].store.revision++;
  assert.equal(f.registry.verify(f.id,'ticket'),false);f.status({...f.candidate,state:'published'});assert.equal((await f.registry.commit(f.id,'ticket')).state,'reconcile-required');
  f.status({...f.candidate,state:'discarded'});assert.equal(await f.registry.rollback(f.id,'ticket'),true);assert.equal(workspaceRoute(f.id),null);assert.equal(f.definition.manifest.version,'1');assert.equal(f.factoryCalls,0);
 }finally{f.clean();}
});
test('active main/SUPER refuses dedicated registration path; global main idle lease covers all active runtimes',async()=>{
 const f=fixture();let controller,frozen=false,released=0,blocked=false;const other={manifest:{id:'org.other',version:'1'},packageSource:'builtin'};
 ctx.definitions.push(other);
 const lease=request=>({ready:!blocked,owner:request,release:()=>{released++;return true;}});
 const target={prepareHotUpdate:lease};ctx.active.set(f.id,{manifest:f.manifest,instance:target});
 ctx.active.set(other.manifest.id,{manifest:other.manifest,instance:{prepareMainHotUpdate:lease}});
 ctx.state.superPluginId=f.id;
 assert.equal((await f.registry.stage(f.candidate)).state,'deferred-active');
 const host={isAuxiliaryWindow:false,registerMainHotUpdateOwner:c=>controller=c,readMainHotUpdateOwner:()=>f.owner,freezeMainHotUpdate:()=>{frozen=true;return()=>{frozen=false;}},captureMainHotUpdateTabs:f.capture};
 ctx.state.host=host;bindMainOwner(host);
 try{
  assert.equal(controller.prepare(f.owner).reason,'old-target-rollback-unsupported');
  Object.assign(target,{hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true});
  assert.equal(controller.prepare({...f.owner,documentGeneration:'stale'}).ready,false);
  const held=controller.prepare(f.owner);assert.equal(held.ready,true);assert.equal(frozen,true);
  assert.throws(()=>lifecycle.assertHotUnlocked('unrelated-new-plugin'),/热更新/);
  const checkpoint=controller.checkpoint(held);assert.equal(checkpoint.snapshot.tabs.length,2);assert.deepEqual(checkpoint.snapshot.tabs[0].dataModel,f.data1);
  assert.equal(controller.verifyCheckpoint(checkpoint),true);f.tabs[1].pluginState[f.id].settings.v=5;assert.equal(controller.verifyCheckpoint(checkpoint),false);
  assert.equal(controller.release(held).state,'released');assert.equal(released,2);assert.equal(frozen,false);lifecycle.assertHotUnlocked('unrelated-new-plugin');
  blocked=true;const denied=controller.prepare(f.owner);assert.equal(denied.ready,false);assert.equal(frozen,false);lifecycle.assertHotUnlocked('unrelated-new-plugin');
 }finally{ctx.active.delete(other.manifest.id);ctx.definitions.splice(ctx.definitions.indexOf(other),1);f.clean();}
});
test('isolated all-tab restore reconstructs data independently and refuses non-fresh destinations',()=>{
 const f=fixture();try{
  const checkpoint=f.capture(true);assert.equal(checkpoint.verify(),true);
  let installed=null;
  assert.equal(workspace.restore(checkpoint.snapshot,{fresh:()=>installed===null,makeTab:()=>({}),restoreStore:data=>({data,revision:0}),install:(rows,active)=>{installed={rows,active};return true;}}),true);
  assert.equal(installed.active,'t1');assert.equal(installed.rows[1].projectId,'p2');assert.deepEqual(installed.rows[1].artifactStore.data,f.data2);
  assert.notStrictEqual(installed.rows[1].artifactStore.data,f.data2);assert.equal(installed.rows[1].artifactStore.revision,0);assert.deepEqual(installed.rows[0].artifactStore.data,f.data1);assert.equal(installed.rows[0].dirty,true);assert.equal(installed.rows[0].projectPath,'A');
  assert.throws(()=>workspace.restore(checkpoint.snapshot,{fresh:()=>false}),/snapshot invalid/);
  assert.deepEqual(f.data1.artifacts[0].rows,[-1,2]);assert.deepEqual(f.data2.artifacts[0].rows,[3]);
 }finally{f.clean();}
});
test('full checkpoint detects raw in-place change even without revision and failed isolated restore never installs tabs',()=>{
 const f=fixture();try{
  const before=f.capture(true);assert.equal(before.verify(),true);
  f.data1.artifacts[0].rows[0]=-9;assert.equal(before.verify(),false);f.data1.artifacts[0].rows[0]=-1;
  const checkpoint=f.capture(true);let installs=0,stores=0;
  assert.throws(()=>workspace.restore(checkpoint.snapshot,{fresh:()=>true,makeTab:()=>({}),restoreStore:data=>{if(++stores===2)throw Error('restore failed');return {data};},install:()=>{installs++;return true;}}),/restore failed/);
  assert.equal(installs,0);assert.deepEqual(f.data1.artifacts[0].rows,[-1,2]);assert.deepEqual(f.data2.artifacts[0].rows,[3]);
 }finally{f.clean();}
});

test('real main owner refuses only exact official target enum and retries only after clean lease release',()=>{
 const {create}=require('../src/core/plugins/kernel/modules/main-hot-update-owner');
 for(const [id,reason,release,expected,retryable] of [
  ['com.dkts.keithley-4200','RECOVERY_LOADING',()=>true,'RECOVERY_LOADING',true],
  ['com.dkts.keithley-4200','DIRTY_DRAFT',()=>true,'DIRTY_DRAFT',false],
  ['com.dkts.keithley-4200','RECOVERY_LOADING',()=>false,'RECOVERY_LOADING',false],
  ['com.dkts.keithley-4200','not-allowlisted',()=>true,undefined,undefined],
  ['org.dkds.fixture','RECOVERY_LOADING',()=>true,undefined,undefined]
 ]){
  const owner={pluginId:id,ownerId:'owner',projectId:'p',tabId:'t',activityId:'a',sessionId:'s',documentGeneration:'d',version:'1'};
  const instance={hotUpdateReady(){},commitHotUpdate(){},publishHotUpdate(){},rollbackHotUpdate(){},prepareMainHotUpdate:()=>({ready:false,reason,release})};
  const controller=create({readOwner:()=>owner,inspectActive:()=>[{id,version:'1',activityId:'a',instance}],lock:()=>()=>true,freeze:()=>()=>true,nonce:()=> 'n'});
  const result=controller.prepare(owner);assert.equal(result.targetReason,expected);assert.equal(result.targetRetryable,retryable);
 }
});

test('main owner reports only explicit status monitor polling transient after all prior leases released',()=>{
 const {create}=require('../src/core/plugins/kernel/modules/main-hot-update-owner'),id='com.dkts.keithley-4200';
 const owner={pluginId:id,ownerId:'owner',projectId:'p',tabId:'t',activityId:'a',sessionId:'s',documentGeneration:'d',version:'1'};
 for(const [providerId,reason,release,expected] of [['builtin.status-monitor','STATUS_POLL_INFLIGHT',()=>true,true],['builtin.status-monitor','STATUS_POLL_INFLIGHT',()=>false,false],['other','STATUS_POLL_INFLIGHT',()=>true,undefined],['builtin.status-monitor','unknown',()=>true,undefined]]){
 const target={hotUpdateReady(){},commitHotUpdate(){},publishHotUpdate(){},rollbackHotUpdate(){},prepareMainHotUpdate:o=>({ready:true,owner:o,release})};
 const status={prepareMainHotUpdate:()=>({ready:false,reason})};const c=create({readOwner:()=>owner,inspectActive:()=>[{id,version:'1',activityId:'a',instance:target},{id:providerId,version:'1',activityId:'status',instance:status}],lock:()=>()=>true,freeze:()=>()=>true,nonce:()=> 'n'});
 const result=c.prepare(owner);assert.equal(result.providerRetryable,expected);assert.equal(result.retryAfterNativeAbort,expected===false?true:undefined);
 }
});

test('fresh main candidate restores exact authenticated SUPER instead of stale preference',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../src/core/plugins/kernel/modules/workspace/top.js'),'utf8');
 const id='com.dkts.keithley-4200',manifest={id,version:'0.8.264'};
 const state={host:{hotUpdateStaged:()=>true,readHotUpdateCandidate:()=>({kind:'main-rollback',owner:{pluginId:id,activityId:'dkts',version:'0.8.264'}})}};
 const definitions=new Map([[id,{manifest}],['other',{manifest:{id:'other',version:'1'}}]]);
 let preferenceReads=0,preferenceWrites=0,activations=[];
 const dependencies={
  '../context':{state,definitions,active:new Map([[id,{}],['other',{}]])},
  '../bootstrap':{isDefinitionEnabled:()=>true,definitionById:id=>definitions.get(id),isSuperEligibleDefinition:()=>true,readSuperPreference:()=>{preferenceReads++;return 'other';},writeSuperPreference:()=>preferenceWrites++,topWorkspaceForPlugin:()=>({}),topActivityIdForPlugin:id=>id==='other'?'other-activity':'dkts',superState:()=>({available:true,activityId:state.superPluginId==='other'?'other-activity':'dkts'})},
  '../events/history':{eventEmit:()=>{}},'../activity/shell':{setActiveActivity:async(activity,options)=>{assert.equal(options.forceEmbedded,true);state.activeActivityId=activity;activations.push(activity);return true;}},
  '../contributions/typed':{},'../lifecycle':{},'../../../../contracts/presentation':{},'../host-facade':{}
 };
 const module={exports:{}};vm.runInNewContext(source,{module,require:name=>dependencies[name],console});
 const {initializeSuperSelection}=module.exports;
 assert.equal(await initializeSuperSelection(),true);assert.equal(state.superPluginId,id);assert.equal(state.activeActivityId,'dkts');assert.equal(preferenceReads,0);assert.equal(preferenceWrites,0);
 state.host.readHotUpdateCandidate=()=>({kind:'main-workspace',owner:{pluginId:id,activityId:'wrong',version:'0.8.264'}});
 await assert.rejects(initializeSuperSelection(),/checkpoint identity unavailable/);assert.equal(activations.length,1);
 state.host.readHotUpdateCandidate=()=>({kind:'main-workspace',owner:{pluginId:id,activityId:'dkts',version:'0.8.999'}});
 await assert.rejects(initializeSuperSelection(),/checkpoint identity unavailable/);assert.equal(activations.length,1);
 state.host.hotUpdateStaged=()=>false;assert.equal(await initializeSuperSelection(),true);assert.equal(state.superPluginId,'other');assert.equal(preferenceReads,1);assert.equal(preferenceWrites,0);
});
