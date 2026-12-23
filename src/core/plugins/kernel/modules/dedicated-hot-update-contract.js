'use strict';
// Cooperative dedicated-workspace handoff contract. No runtime implements
// this adapter by default: a caller must supply host-owned identity, a real
// idle/start-inhibition lease and isolated candidate renderer. A plugin's
// visible status alone is never sufficient to infer it is idle.
function create(adapter){
 const running=new Map(),failedRelease=new Map();
 function releaseLease(owner,lease){
  if(typeof lease?.release!=='function'){running.delete(owner.pluginId);return true;}
  try{const result=lease.release();if(result===false||typeof result?.then==='function')throw Error('Lease release was not synchronously acknowledged.');running.delete(owner.pluginId);failedRelease.delete(owner.pluginId);return true;}
  catch(error){failedRelease.set(owner.pluginId,{owner,lease,error:String(error)});return false;}
 }
 function retryRelease(owner){const item=failedRelease.get(owner?.pluginId);return !!item&&same(item.owner,owner)&&releaseLease(item.owner,item.lease);}
 const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
 const valid=x=>!!x&&keys.every(k=>typeof x[k]==='string'&&x[k].length>0);
 const same=(a,b)=>valid(a)&&valid(b)&&keys.every(k=>a[k]===b[k]);
 const sameWorkspace=(a,b)=>valid(a)&&valid(b)&&keys.slice(0,5).every(k=>a[k]===b[k]);
 async function apply(owner,pending){
  if(!valid(owner)||typeof pending?.version!=='string'||!pending.version||pending.version===owner.version||typeof pending.packageDigest!=='string'||!/^[a-f0-9]{64}$/.test(pending.packageDigest))throw Error('hot update identity invalid');
  // Freeze identity inputs so async callbacks cannot silently change scope.
  owner=Object.freeze({...owner});pending=Object.freeze({...pending});
  if(running.has(owner.pluginId))return {state:'pending',reason:'transaction-in-flight'};
  running.set(owner.pluginId,null);
  let actual;
  try{actual=await adapter.currentOwner(owner.pluginId);}
  catch(error){running.delete(owner.pluginId);return {state:'pending',reason:'owner-unavailable'};}
  if(!same(actual,owner)){running.delete(owner.pluginId);return {state:'pending',reason:'stale-owner'};}
  // prepare must synchronously prohibit new acquisitions on this exact old
  // session without sending any device command or stopping existing work.
  let lease;
  try{lease=adapter.prepare(owner);}catch(error){running.delete(owner.pluginId);return {state:'deferred-active'};}
  if(lease?.ready!==true||typeof lease.release!=='function'||!same(lease.owner,owner)){
   // Even malformed readiness replies may have acquired a lease. Release
   // only that returned cancellation handle; never invoke plugin teardown.
   if(!releaseLease(owner,lease))return {state:'reconcile-required',error:'invalid lease release failed'};
   return {state:'deferred-active'};
  }
  running.set(owner.pluginId,lease);
  let candidate=null,commitAttempted=false,release=true;
  try{
   const checkpoint=await adapter.checkpoint(owner,lease);
   if(!checkpoint||!same(checkpoint.owner,owner)||typeof checkpoint.receipt!=='string'||!checkpoint.receipt)throw Error('checkpoint owner mismatch');
   if(!same(await adapter.currentOwner(owner.pluginId),owner))throw Error('checkpoint owner retired');
   // Candidate is isolated and unpublished; it may restore the snapshot,
   // but must not acquire devices, write measurements, or own the live tab.
   candidate=await adapter.stageCandidate({owner,pending,checkpoint,lease});
   const ready=await adapter.waitReady(candidate);
   if(!candidate||!same(ready?.owner,candidate.owner)||!sameWorkspace(candidate.owner,owner)||candidate.owner.version!==pending.version||
      candidate.owner.sessionId===owner.sessionId||candidate.owner.documentGeneration===owner.documentGeneration||
      ready.packageDigest!==pending.packageDigest||ready.checkpointReceipt!==checkpoint.receipt||
      (checkpoint.artifactRevision!==undefined&&ready.artifactRevision!==checkpoint.artifactRevision)||ready.restored!==true)throw Error('candidate Ready receipt mismatch');
   if(!same(await adapter.currentOwner(owner.pluginId),owner))throw Error('workspace selection changed');
   if(checkpoint.artifactRevision!==undefined&&(typeof adapter.verifyCheckpoint!=='function'||await adapter.verifyCheckpoint(checkpoint,lease)!==true))throw Error('workspace checkpoint changed before handoff');
   // Atomic host authority transfers ownership, then retires exact old
   // renderer. No candidate can start work before the successful CAS.
   commitAttempted=true;
   const receipt=await adapter.commit({owner,pending,candidate,checkpoint,ready,lease});
   if(!same(receipt?.owner,candidate.owner)||receipt.packageDigest!==pending.packageDigest)throw Error('candidate commit receipt mismatch');
   return {state:'applied',owner:candidate.owner};
  }catch(error){
   try{
    if(commitAttempted){
     // Lost response is not proof of failed commit. Ask authority; never
     // reopen the old runtime if it has already handed off ownership.
     const current=await adapter.currentOwner(owner.pluginId);
     if(same(current,candidate?.owner))return {state:'applied',owner:current};
     if(!same(current,owner)){release=false;return {state:'reconcile-required',error:String(error)};}
    }
    if(candidate)await adapter.discard(candidate);
    return {state:'rollback',error:String(error)};
   }catch(rollbackError){release=false;return {state:'reconcile-required',error:String(rollbackError)};}
  }finally{
   if(release&&!releaseLease(owner,lease))return {state:'reconcile-required',error:'lease release failed'};
   // Unknown ownership stays explicitly inhibited, not silently retried.
  }
 }
 return Object.freeze({apply,retryRelease});
}
module.exports=Object.freeze({create});
