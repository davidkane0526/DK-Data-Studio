'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const ctx=require('../src/core/plugins/kernel/modules/context'),{runtimeFacts}=require('../src/core/plugins/kernel/modules/host-facade');
const {bind,create}=require('../src/core/plugins/kernel/modules/hot-update-candidate');
function fixture(){
 const id='org.dkds.synthetic-candidate',previousOwner={pluginId:id,ownerId:'parent',projectId:'project',tabId:'tab',activityId:'activity',sessionId:'old',documentGeneration:'one',version:'1'};
 const owner={...previousOwner,version:'2',sessionId:'candidate',documentGeneration:'two'},ticket='native-ticket';
 const saved={settings:{voltage:2,artifactId:'run-existing'},legacy:{preserve:true}},artifact={id:'run-existing',rows:[{current:3}]};
 const descriptor={ticket,owner,previousOwner,pending:{version:'2',packageDigest:'b'.repeat(64)},checkpoint:{owner:previousOwner,leaseId:'old-lease',receipt:'checkpoint-receipt',artifactRevision:5,pluginState:saved}};
 const project={id:owner.tabId,projectId:owner.projectId,pluginState:{[id]:JSON.parse(JSON.stringify(saved))}};
 let controller,restored=null,commits=0,publishes=0,rollbacks=0,releases=0,deviceOperations=0,failRelease=false,asyncRestore=false;
 const manifest={id,version:'2',pluginType:'workbench',window:{activity:owner.activityId}};
 const instance={
  hotUpdateReady(args){assert.deepEqual(args,{owner,checkpointReceipt:descriptor.checkpoint.receipt});assert.equal(runtimeFacts().hotUpdateStaged,true);return restored?.voltage===2;},
  commitHotUpdate(args){assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(args.checkpointReceipt,descriptor.checkpoint.receipt);commits++;return true;},
  publishHotUpdate(args){assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(args.checkpointReceipt,descriptor.checkpoint.receipt);publishes++;return true;},
  rollbackHotUpdate(){assert.equal(runtimeFacts().hotUpdateStaged,true);rollbacks++;return true;}
 };
 const definition={manifest,packageSource:'external'};
 const host={isAuxiliaryWindow:true,readHotUpdateCandidate:()=>descriptor,registerHotUpdateCandidate:c=>controller=c,releaseHotUpdateCandidate:()=>{releases++;return !failRelease;},
 hotUpdateStaged:()=>!controller||controller.staged(),getActiveProjectTab:()=>project};
 ctx.state.host=host;assert.equal(bind(host),true);
 ctx.definitions.push(definition);ctx.active.set(id,{manifest,instance});
 ctx.projectSlices.set(id,new Map([['settings',{restore:v=>{restored=JSON.parse(JSON.stringify(v));if(asyncRestore)return Promise.resolve();},serialize:()=>restored}]]));
 const request={ticket,owner,checkpointReceipt:descriptor.checkpoint.receipt};
 return {owner,descriptor,saved,artifact,project,controller,request,get commits(){return commits},get publishes(){return publishes},get rollbacks(){return rollbacks},get releases(){return releases},get deviceOperations(){return deviceOperations},failRelease:()=>failRelease=true,asyncRestore:()=>asyncRestore=true,clean(){ctx.definitions.splice(ctx.definitions.indexOf(definition),1);ctx.active.delete(id);ctx.projectSlices.delete(id);ctx.state.host=null;}};
}
test('ordinary runtime gets no candidate marker without native authentication',()=>{
 ctx.state.host={isAuxiliaryWindow:true};assert.equal(bind(ctx.state.host),false);assert.equal(runtimeFacts().hotUpdateStaged,false);ctx.state.host=null;
});
test('isolated candidate restores exact plugin slice, stays staged through Ready and rejects wrong commit',()=>{
 const f=fixture();try{
 assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(f.controller.commit(f.request),false);
 assert.equal(f.controller.restoreCheckpoint(),true);
 const ready=f.controller.ready();assert.strictEqual(f.controller.ready(),ready);assert.deepEqual(ready,{ticket:f.request.ticket,owner:f.owner,packageDigest:f.descriptor.pending.packageDigest,checkpointReceipt:f.request.checkpointReceipt,artifactRevision:5,restored:true});
 assert.equal(f.controller.commit({...f.request,owner:{...f.owner,documentGeneration:'wrong'}}),false);assert.equal(f.commits,0);
 assert.equal(f.controller.publish(f.request),false);
 assert.equal(f.controller.commit(f.request),true);assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(f.commits,1);assert.equal(f.releases,0);assert.equal(f.controller.commit(f.request),true);assert.equal(f.commits,1);assert.equal(f.controller.commit({...f.request,ticket:'replay-wrong'}),false);
 assert.equal(f.controller.publish({...f.request,ticket:'wrong'}),false);assert.equal(f.controller.publish(f.request),true);assert.equal(runtimeFacts().hotUpdateStaged,false);assert.equal(f.publishes,1);assert.equal(f.releases,1);assert.equal(f.controller.publish(f.request),true);assert.equal(f.publishes,1);
 assert.deepEqual(f.saved,{settings:{voltage:2,artifactId:'run-existing'},legacy:{preserve:true}});assert.deepEqual(f.artifact,{id:'run-existing',rows:[{current:3}]});assert.equal(f.deviceOperations,0);
 }finally{f.clean();}
});
test('mismatched project checkpoint refuses restore and can rollback only exact candidate',()=>{
 const f=fixture();try{
 f.project.pluginState[f.owner.pluginId].settings.voltage=9;
 assert.throws(()=>f.controller.restoreCheckpoint(),/snapshot does not match/);
 assert.equal(f.controller.rollback({...f.request,ticket:'wrong'}),false);
 assert.equal(f.controller.rollback(f.request),true);assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(f.rollbacks,1);assert.equal(f.releases,0);assert.equal(f.commits,0);
 }finally{f.clean();}
});
test('failed post-local commit keeps candidate staged and allows exact rollback only',()=>{
 const f=fixture();try{
  assert.equal(f.controller.restoreCheckpoint(),true);f.controller.ready();f.failRelease();
  assert.equal(f.controller.commit(f.request),true);assert.equal(f.commits,1);assert.equal(runtimeFacts().hotUpdateStaged,true);
  assert.equal(f.controller.publish(f.request),false);assert.equal(f.publishes,1);assert.equal(runtimeFacts().hotUpdateStaged,true);
  assert.equal(f.controller.publish(f.request),false);assert.equal(f.publishes,1);
  assert.equal(f.controller.rollback({...f.request,checkpointReceipt:'wrong'}),false);
  assert.equal(f.controller.rollback(f.request),true);assert.equal(f.rollbacks,1);assert.equal(runtimeFacts().hotUpdateStaged,true);
  assert.equal(f.controller.rollback(f.request),true);assert.equal(f.rollbacks,1);assert.equal(f.deviceOperations,0);
 }finally{f.clean();}
});
test('candidate strict restore rejects asynchronous slice and never emits Ready',()=>{
 const f=fixture();try{
  f.asyncRestore();assert.throws(()=>f.controller.restoreCheckpoint(),/synchronous/);
  assert.throws(()=>f.controller.ready(),/checkpoint changed/);assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(f.commits,0);
  assert.equal(f.controller.rollback(f.request),true);
 }finally{f.clean();}
});
test('actual renderer candidate host denies protected operations until exact commit; Ready retains only local sync callback',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(process.cwd(),'src/plugin-window/hot-update-candidate.js'),'utf8'),browser={};
 vm.runInNewContext(source,{window:browser});
 const owner={pluginId:'p',ownerId:'main',version:'2',projectId:'project',tabId:'tab',activityId:'act',sessionId:'new',documentGeneration:'doc2'};
 const previousOwner={...owner,version:'1',sessionId:'old',documentGeneration:'doc1'};
 const bootstrap={pluginWindow:{pluginId:'p',version:'2',artifactHydration:'live'},project:{host:{projectId:'project'}},projectTabId:'tab',activityId:'act',artifactRevision:7,artifactSnapshot:[]};
 const descriptor={ticket:'ready',owner,previousOwner,pending:{version:'2',packageDigest:'a'.repeat(64)},checkpoint:{owner:previousOwner,receipt:'cp',leaseId:'old-lease',artifactRevision:7}},element={inert:false};let controller=null,onNativePublished=null,seenCallback=null,staged=true,native=false,operations=0;
 const bridge={currentHotUpdateCandidate:()=>descriptor,configureHotUpdateCandidate:(c,published)=>{controller=c;onNativePublished=published;},isHotUpdateCandidatePublished:()=>native,reportHotUpdateCandidateReady:(receipt,callback)=>{assert.equal(receipt.ticket,'ready');seenCallback=callback;return true;}};
 assert.equal(browser.DKDSPluginWindowHotUpdateCandidate.create({bridge:{},bootstrap,body:()=>element}),null);
 assert.throws(()=>browser.DKDSPluginWindowHotUpdateCandidate.create({bridge:{...bridge,isHotUpdateCandidatePublished:undefined},bootstrap,body:()=>element}),/transport unavailable/);
 assert.throws(()=>browser.DKDSPluginWindowHotUpdateCandidate.create({bridge,bootstrap:{...bootstrap,artifactRevision:8},body:()=>element}),/authenticated checkpoint/);
 const candidate=browser.DKDSPluginWindowHotUpdateCandidate.create({bridge,bootstrap,body:()=>element});
 const write=()=>{candidate.assertWritable();operations++;};
 assert.equal(element.inert,true);assert.throws(write,/not the active owner/);assert.equal(operations,0);
 candidate.host.registerHotUpdateCandidate({staged:()=>staged,ready:()=>({ticket:'ready'})});
 const callback=()=>{};await candidate.reportReady(callback);assert.equal(seenCallback,callback);assert.equal(controller.staged(),true);
 assert.throws(write,/not the active owner/);assert.equal(operations,0);
 // Forged or prematurely delivered native signal cannot bypass local phase.
 native=true;assert.equal(onNativePublished(),false);assert.throws(write,/not the active owner/);native=false;
 // Local publish ACK is not native publication; UI and writes remain frozen.
 staged=false;assert.equal(candidate.host.releaseHotUpdateCandidate(),true);
 assert.equal(candidate.staged(),true);assert.equal(element.inert,true);assert.equal(onNativePublished(),false);assert.throws(write,/not the active owner/);
 // Even native marker without final local callback is still fail closed.
 native=true;assert.equal(candidate.staged(),true);assert.throws(write,/not the active owner/);
 assert.equal(onNativePublished(),true);assert.equal(onNativePublished(),true);write();assert.equal(operations,1);assert.equal(element.inert,false);
 // Marker loss makes access fail closed, never infer publication from local ACK.
 native=false;assert.equal(candidate.staged(),true);assert.equal(element.inert,true);assert.throws(write,/not the active owner/);assert.equal(operations,1);
});
test('authenticated fresh-main rollback restores exact old version only with old package digest and distinct rollback ticket',()=>{
 const previousOwner={pluginId:'old-main',ownerId:'main',projectId:'p',tabId:'t',activityId:'act',sessionId:'old',documentGeneration:'old-doc',version:'1'};
 const owner={...previousOwner,sessionId:'rollback',documentGeneration:'fresh-doc'},oldDigest='c'.repeat(64),saved={settings:{artifactId:'raw',voltage:-2}};
 const descriptor={kind:'main-rollback',ticket:'rollback-ticket',rollbackOfTicket:'failed-candidate-ticket',owner,previousOwner,pending:{version:'1',packageDigest:oldDigest},checkpoint:{owner:previousOwner,receipt:'old-checkpoint',artifactRevision:7,oldPackageDigest:oldDigest,pluginState:saved}};
 let staged=null,commits=0,publishes=0,releases=0;
 const options={descriptor,inspect:()=>({version:'1',instance:{hotUpdateReady:()=>true,commitHotUpdate:()=>{commits++;return true;},publishHotUpdate:()=>{publishes++;return true;},rollbackHotUpdate:()=>true}}),
 readProject:()=>({id:'t',projectId:'p',pluginState:{'old-main':saved}}),restore:(_owner,value)=>{staged=value;return true;},capture:()=>staged,release:()=>{releases++;return true;}};
 assert.throws(()=>create({...options,descriptor:{...descriptor,kind:'main-workspace'}}),/identity\/checkpoint/);
 assert.throws(()=>create({...options,descriptor:{...descriptor,rollbackOfTicket:descriptor.ticket}}),/identity\/checkpoint/);
 assert.throws(()=>create({...options,descriptor:{...descriptor,checkpoint:{...descriptor.checkpoint,oldPackageDigest:'d'.repeat(64)}}}),/identity\/checkpoint/);
 assert.throws(()=>create({...options,descriptor:{...descriptor,owner:previousOwner}}),/identity\/checkpoint/);
 const controller=create(options);assert.equal(controller.restoreCheckpoint(),true);const ready=controller.ready();
 assert.equal(ready.rollbackOfTicket,'failed-candidate-ticket');assert.equal(ready.packageDigest,oldDigest);assert.deepEqual(ready.owner,owner);
 const request={ticket:descriptor.ticket,owner,checkpointReceipt:descriptor.checkpoint.receipt};
 assert.equal(controller.commit({...request,ticket:descriptor.rollbackOfTicket}),false);assert.equal(controller.commit(request),true);assert.equal(controller.staged(),true);
 assert.equal(controller.publish(request),true);assert.equal(controller.staged(),false);assert.equal(commits,1);assert.equal(publishes,1);assert.equal(releases,1);assert.deepEqual(saved,{settings:{artifactId:'raw',voltage:-2}});assert.notStrictEqual(staged,saved);
});

test('strict restore reports bounded workspace field only and never grants Ready on mismatch',()=>{
 const previousOwner={pluginId:'fixture',ownerId:'main',projectId:'p',tabId:'t',activityId:'act',sessionId:'old',documentGeneration:'old-doc',version:'1'};
 const owner={...previousOwner,sessionId:'new',documentGeneration:'fresh-doc',version:'2'},saved={settings:{artifact:'secret-data'}};
 const descriptor={kind:'main-workspace',ticket:'ticket',owner,previousOwner,pending:{version:'2',packageDigest:'c'.repeat(64)},checkpoint:{owner:previousOwner,receipt:'old-checkpoint',artifactRevision:7,pluginState:saved}};
 for(const field of ['activityId','dataModel','secret-path']){
  let captured=null;
  const ctl=create({descriptor,inspect:()=>({version:'2',instance:{hotUpdateReady:()=>true}}),readProject:()=>({id:'t',projectId:'p',pluginState:{fixture:saved}}),
   restore:(_o,v)=>{captured=v;return true;},capture:()=>captured,release:()=>{throw Error('must not release');},verifyWorkspace:()=>false,workspaceFailure:()=>field});
  assert.throws(()=>ctl.restoreCheckpoint(),error=>error.message===('Candidate restore did not preserve exact checkpoint ('+(field==='secret-path'?'workspace':field)+').'));
  assert.throws(()=>ctl.ready(),/checkpoint changed/);assert.equal(ctl.staged(),true);
 }
});
