'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const ctx=require('../src/core/plugins/kernel/modules/context');
const lifecycle=require('../src/core/plugins/kernel/modules/lifecycle');
const {bind:bindRoute,workspaceRoute}=require('../src/core/plugins/kernel/modules/main-hot-update-registry');
const {bind:bindMainOwner}=require('../src/core/plugins/kernel/modules/main-hot-update-owner');
const workspace=require('../src/app/modules/main-hot-update-workspace');
global.window={crypto:{randomUUID:()=>Math.random().toString()}};
function fixture({scoped=false}={}){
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
 if(scoped)host.captureMainWorkspaceRoute=descriptor=>{
  const tab=tabs.find(row=>row.id===descriptor.previousOwner.tabId&&row.projectId===descriptor.previousOwner.projectId),revision=tab.store.revision,pluginState=JSON.stringify(tab.pluginState[id]);
  return {tabs:[{id:tab.id,projectId:tab.projectId}],verify:()=>tabs.includes(tab)&&tab.store.revision===revision&&JSON.stringify(tab.pluginState[id])===pluginState};
 };
 ctx.state.host=host;assert.equal(bindRoute(host),false);bindRoute(host,lifecycle.lockHotUpdate);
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
test('registration-only route notifies the actual history event owner after exact stage and publish',async()=>{
 const {eventOn}=require('../src/core/plugins/kernel/modules/events/history');
 const f=fixture(),events=[],off=eventOn('plugin:manager-changed',payload=>events.push(payload),f.id);
 try{
  assert.equal((await f.registry.stage(f.candidate)).state,'ready');
  assert.deepEqual(events,[{}]);
  f.status({...f.candidate,state:'published',packageDigest:'b'.repeat(64)});
  assert.equal((await f.registry.commit(f.id,'ticket')).state,'reconcile-required');
  assert.deepEqual(events,[{}]);
  f.status({...f.candidate,state:'published'});
  assert.equal((await f.registry.commit(f.id,'ticket')).state,'applied');
  assert.deepEqual(events,[{},{}]);assert.equal(f.factoryCalls,0);
  assert.equal(f.definition.manifest.version,'1');
 }finally{off();f.clean();}
});
test('all-tab revision changes defer route and exact native discard releases old registry without overwrite',async()=>{
 const f=fixture();try{
  assert.equal((await f.registry.stage(f.candidate)).state,'ready');f.tabs[1].store.revision++;
  assert.equal(f.registry.verify(f.id,'ticket'),false);f.status({...f.candidate,state:'published'});assert.equal((await f.registry.commit(f.id,'ticket')).state,'reconcile-required');
  f.status({...f.candidate,state:'discarded'});assert.equal(await f.registry.rollback(f.id,'ticket'),true);assert.equal(workspaceRoute(f.id),null);assert.equal(f.definition.manifest.version,'1');assert.equal(f.factoryCalls,0);
 }finally{f.clean();}
});
test('scoped native registration CAS ignores sibling edits and refuses changed owning slice',async()=>{
 const f=fixture({scoped:true});try{
  assert.equal((await f.registry.stage(f.candidate)).state,'ready');
  f.tabs[1].store.revision++;f.tabs[1].pluginState[f.id].settings.v=9;
  assert.equal(f.registry.verify(f.id,'ticket'),true);
  f.tabs[0].pluginState[f.id].settings.v=5;
  assert.equal(f.registry.verify(f.id,'ticket'),false);
  f.status({...f.candidate,state:'published'});assert.equal((await f.registry.commit(f.id,'ticket')).state,'reconcile-required');
  f.status({...f.candidate,state:'discarded'});assert.equal(await f.registry.rollback(f.id,'ticket'),true);
  assert.equal(f.definition.manifest.version,'1');assert.equal(f.factoryCalls,0);lifecycle.assertHotUnlocked(f.id);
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

test('fresh main candidate SUPER selects only authenticated exact owner, not empty/stale profile preferences',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../src/core/plugins/kernel/modules/workspace/top.js'),'utf8');
 for(const phase of ['main-workspace','main-rollback']){
  const target={pluginId:'fixture.exact',ownerId:'main',projectId:'p',tabId:'t',activityId:'fixture-activity',sessionId:'new',documentGeneration:'fresh',version:'2'};
  const state={superPluginId:null,activeActivityId:null},def={manifest:{id:target.pluginId,version:target.version}},fallback={manifest:{id:'fallback',version:'1'}},rows=[{pluginId:target.pluginId,value:{id:target.activityId}}],calls=[];
  let descriptor={kind:phase,ticket:'native-ticket',owner:target},reads=0,writes=0,retired=false;
  const bootstrap={isDefinitionEnabled:()=>true,isSuperEligibleDefinition:()=>true,definitionById:id=>id===target.pluginId?def:fallback,
   topWorkspaceForPlugin:id=>id===target.pluginId?{activity:target.activityId}:null,topActivityIdForPlugin:id=>id===target.pluginId?target.activityId:'wrong',
   superState:()=>({available:state.superPluginId===target.pluginId,activityId:target.activityId}),readSuperPreference:()=>{reads++;return 'fallback';},writeSuperPreference:()=>{writes++;}};
  state.host={hotUpdateStaged:()=>true,readHotUpdateCandidate:()=>descriptor,prepareSuperTransition:()=>{retired=true;throw Error('old owner transition');}};
  const module={exports:{}},req=id=>id==='../context'?{state,definitions:[fallback,def],active:new Map([[target.pluginId,{}]])}:id==='../bootstrap'?bootstrap:id==='../activity/shell'?{
    renderActivityBar(){},refreshActivityVisibility(){},setActiveActivity:async(id,options)=>{calls.push({id,options});state.activeActivityId=id;return true;}}:id==='../events/history'?{eventEmit(){}}:id==='../contributions/typed'?{listContributions:()=>rows}:{};
  vm.runInNewContext(source,{module,require:req,window:{DKDSProduct:{defaultWorkspace:'fallback'}},console});
  const api=module.exports;
  assert.equal(await api.initializeSuperSelection({preferredId:'fallback',persistFallback:true}),true);
  assert.equal(state.superPluginId,target.pluginId);assert.equal(state.activeActivityId,target.activityId);assert.equal(calls.length,1);assert.equal(calls[0].options.forceEmbedded,true);
  assert.equal(reads,0);assert.equal(writes,0);assert.equal(retired,false);
  for(const mismatch of [{...target,version:'wrong'},{...target,activityId:'wrong'}]){
   descriptor={kind:phase,ticket:'native-ticket',owner:mismatch};await assert.rejects(api.initializeSuperSelection(),/SUPER identity mismatch/);
  }
  descriptor=null;await assert.rejects(api.initializeSuperSelection(),/SUPER owner unavailable/);assert.equal(calls.length,1);
  descriptor={kind:phase,ticket:'native-ticket',owner:target};rows.push({pluginId:'other',value:{id:target.activityId}});
  await assert.rejects(api.initializeSuperSelection(),/SUPER identity mismatch/);assert.equal(calls.length,1);assert.equal(reads,0);assert.equal(writes,0);
 }
});
test('all-tab restore mismatch reports only bounded field name (never IDs, paths, or data)',()=>{
 const f=fixture();try{
  const before=f.capture(true).snapshot,clone=x=>JSON.parse(JSON.stringify(x));
  assert.equal(workspace.snapshotMismatch(before,clone(before)),null);
  for(const [field,edit] of [['activityId',s=>s.activityId='secret-activity'],['projectPath',s=>s.tabs[1].projectPath='secret-path'],['dataModel',s=>s.tabs[0].dataModel.artifacts[0].rows[0]=999],['pluginState',s=>s.tabs[1].pluginState={secret:'value'}],['tabIdentity',s=>s.tabs[0].id='secret-tab'],['snapshot',s=>s.extra='secret']]){
   const after=clone(before);edit(after);assert.equal(workspace.snapshotMismatch(before,after),field);
  }
  let actualActivity=null;assert.equal(workspace.restore(before,{fresh:()=>true,makeTab:()=>({}),restoreStore:data=>({data}),install:(_tabs,_id,activity)=>{actualActivity=activity;return true;}}),true);assert.equal(actualActivity,before.activityId);
 }finally{f.clean();}
});
