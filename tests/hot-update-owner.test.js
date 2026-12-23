'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
let seq=0;
global.window={crypto:{randomUUID:()=>`nonce-${++seq}`}};
const kernel='../src/core/plugins/kernel/modules/';
const ctx=require(kernel+'context'),lifecycle=require(kernel+'lifecycle');
const {bind}=require(kernel+'hot-update-owner');
const {create}=require(kernel+'dedicated-hot-update-contract');
function fixture(){
 const id='org.dkds.synthetic-owner',owner={pluginId:id,ownerId:'parent',projectId:'project',tabId:'tab',activityId:'activity',sessionId:'old',documentGeneration:'one',version:'1'};
 const next={...owner,sessionId:'candidate',documentGeneration:'two',version:'2'};
 const manifest={id,version:'1',pluginType:'workbench',window:{activity:owner.activityId}};
 const originalState={settings:{voltage:2,artifactId:'run-existing'},legacy:{preserve:true}};
 const originalArtifact={id:'run-existing',rows:[{current:3}]};
 const tab={id:owner.tabId,projectId:owner.projectId,pluginState:{[id]:originalState}};
 let nativeOwner=owner,revision=5,scope=[tab,originalArtifact],pending=false,acquiring=false,uiFrozen=false,gated=false,deactivations=0,controller,refuseRelease=false;
 const instance={prepareHotUpdate(request){assert.deepEqual(request,owner);if(acquiring)return {ready:false};gated=true;return {ready:true,owner:request,release:()=>{if(refuseRelease)return false;gated=false;return true;}};},deactivate(){deactivations++;}};
 const definition={manifest,packageSource:'builtin'};
 ctx.definitions.push(definition);ctx.active.set(id,{manifest,instance});ctx.projectSlices.set(id,new Map([['settings',{serialize:()=>({...originalState.settings})}]]));ctx.state.activeActivityId=owner.activityId;
 const host={isAuxiliaryWindow:true,registerHotUpdateOwner:c=>controller=c,getActiveProjectTab:()=>tab,
  readHotUpdateOwner:()=>({owner:nativeOwner,scope,artifactRevision:revision,pendingArtifacts:pending}),
  freezeHotUpdateOwner:()=>{uiFrozen=true;return()=>uiFrozen=false;}};
 ctx.state.host=host;assert.equal(bind(host),true);
 function clean(){ctx.definitions.splice(ctx.definitions.indexOf(definition),1);ctx.active.delete(id);ctx.projectSlices.delete(id);ctx.state.host=null;}
 return {id,owner,next,tab,originalState,originalArtifact,controller,clean,get gated(){return gated},get uiFrozen(){return uiFrozen},get deactivations(){return deactivations},get current(){return nativeOwner},selectNext:()=>nativeOwner=next,busy:()=>acquiring=true,unsettled:()=>pending=true,changeRevision:()=>revision++,refuseRelease:value=>refuseRelease=value};
}
test('real Core admission refuses active acquisition and pending artifacts without deactivation',()=>{
 const f=fixture();try{f.busy();assert.equal(f.controller.prepare(f.owner).ready,false);assert.equal(f.gated,false);assert.equal(f.uiFrozen,false);assert.equal(f.deactivations,0);f.unsettled();assert.equal(f.controller.prepare(f.owner).ready,false);}finally{f.clean();}
});
test('stale document rejected; exact lease blocks lifecycle; changed artifact revision invalidates checkpoint',()=>{
 const f=fixture();try{
  assert.equal(f.controller.prepare({...f.owner,documentGeneration:'stale'}).ready,false);
  const lease=f.controller.prepare(f.owner);assert.equal(lease.ready,true);assert.equal(f.uiFrozen,true);assert.throws(()=>lifecycle.assertHotUnlocked(f.id),/热更新/);
  const checkpoint=f.controller.checkpoint(lease);assert.equal(f.controller.verifyCheckpoint(checkpoint),true);f.originalState.settings.voltage=4;assert.equal(f.controller.verifyCheckpoint(checkpoint),false);f.originalState.settings.voltage=2;
  f.changeRevision();assert.throws(()=>f.controller.checkpoint(lease),/stale/);
  assert.equal(f.controller.release({...lease,leaseId:'wrong'}).state,'stale');assert.equal(f.gated,true);
  assert.equal(f.controller.release(lease).state,'released');assert.equal(f.controller.release(lease).state,'released');assert.equal(f.uiFrozen,false);assert.equal(f.gated,false);lifecycle.assertHotUnlocked(f.id);
 }finally{f.clean();}
});
test('real Core owner lease and project checkpoint drive synthetic isolated Ready handoff, preserving existing data',async()=>{
 const f=fixture();try{
  const pending={version:'2',packageDigest:'a'.repeat(64)};
  let candidateState=null,discarded=false;
  const coordinator=create({
   currentOwner:async()=>f.current,
   prepare:owner=>{const lease=f.controller.prepare(owner);return lease.ready?{...lease,release:()=>{assert.equal(f.controller.release(lease).state,'released');}}:lease;},
   checkpoint:async(owner,lease)=>f.controller.checkpoint(lease),
   stageCandidate:async({checkpoint})=>{assert.equal(f.gated,true);assert.equal(f.uiFrozen,true);candidateState=JSON.parse(JSON.stringify(checkpoint.pluginState));return {owner:f.next,checkpoint};},
   waitReady:async candidate=>({owner:candidate.owner,restored:true,packageDigest:pending.packageDigest,checkpointReceipt:candidate.checkpoint.receipt,artifactRevision:candidate.checkpoint.artifactRevision}),
   verifyCheckpoint:async checkpoint=>f.controller.verifyCheckpoint(checkpoint),
   commit:async({candidate})=>{assert.equal(f.gated,true);f.selectNext();return {owner:candidate.owner,packageDigest:pending.packageDigest};},
   discard:async()=>{discarded=true;}
  });
  assert.equal((await coordinator.apply(f.owner,pending)).state,'applied');
  assert.deepEqual(candidateState,f.originalState);assert.strictEqual(f.tab.pluginState[f.id],f.originalState);
  assert.deepEqual(f.originalArtifact,{id:'run-existing',rows:[{current:3}]});assert.equal(discarded,false);assert.equal(f.deactivations,0);assert.equal(f.gated,false);assert.equal(f.uiFrozen,false);lifecycle.assertHotUnlocked(f.id);
 }finally{f.clean();}
});
test('explicit false from owner release retains lifecycle lock until exact retry',()=>{
 const f=fixture();try{
  const lease=f.controller.prepare(f.owner);assert.equal(lease.ready,true);f.refuseRelease(true);
  assert.equal(f.controller.release(lease).state,'reconcile-required');assert.equal(f.gated,true);assert.equal(f.uiFrozen,true);assert.throws(()=>lifecycle.assertHotUnlocked(f.id),/热更新/);
  f.refuseRelease(false);assert.equal(f.controller.release(lease).state,'released');assert.equal(f.gated,false);assert.equal(f.uiFrozen,false);lifecycle.assertHotUnlocked(f.id);
 }finally{f.clean();}
});
