'use strict';
// Private native receipt broker for one explicitly certified target socket.
// Nothing here is persisted, broadcast in status, or exposed to generic IPC.
const crypto=require('node:crypto');
const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const providerId='builtin.connectivity-center',providerVersion='1.2.12';
const same=(a,b)=>!!a&&!!b&&keys.every(k=>typeof a[k]==='string'&&a[k]&&a[k]===b[k]);
const canon=x=>JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const equal=(a,b)=>canon(a)===canon(b);
const copy=v=>JSON.parse(canon(v));
const exactGrant=(a,b)=>!!a&&!!b&&a.sessionId===b.sessionId&&a.claimedPluginId===b.claimedPluginId&&a.token===b.token;
const provider={pluginId:providerId,version:providerVersion};
function create({authority,owner,nativeGrant,resourceSnapshot,requireAbortFirst=false}){
 let source=null,targetWitness=null,providerWitness=null,candidate=null,providerReady=null,resourceEpoch=null,providerLeaseId=null,heldCounts=null,phase='unprepared';
 const idleResources=()=>{const x=resourceSnapshot(),counts=x?.counts;return !!counts&&counts.tcpSessions===1&&['tcpOperations','smbOperations','mcpServers','mcpClients','mcpRequests','aiRequests','other'].every(k=>counts[k]===0)&&Object.keys(counts).length===8;};
 function prepare(){
  if(source)return verifySource()===true?copy(source):null;
  if(!idleResources())return null;
  source=authority.prepare(owner,nativeGrant);if(!source)return null;const observed=resourceSnapshot();resourceEpoch=observed.resourceEpoch;heldCounts=copy(observed.counts);providerLeaseId=crypto.randomUUID();
  phase='held';return copy(source);
 }
 function verifySource(){return !!source&&idleResources()&&resourceSnapshot().resourceEpoch===resourceEpoch&&authority.verify(source)===true;}
 function exactTarget(value){
  if(!verifySource()||value?.schema!==1||!same(value.owner,owner)||value.leaseId!==source.leaseId||!exactGrant(value.nativeGrant,nativeGrant)||
     value.state?.connection?.sessionId!==nativeGrant.sessionId||!equal(value.runtimeState?.sharedSessionIds,[nativeGrant.sessionId]))return false;
  return !targetWitness||equal(value,targetWitness);
 }
 function exactProvider(value){
  if(!verifySource()||!value||!same(value.targetOwner,owner)||value.providerOwner?.pluginId!==providerId||value.providerOwner?.version!==providerVersion||
     !keys.filter(k=>!['pluginId','version','activityId'].includes(k)).every(k=>value.providerOwner[k]===owner[k])||
     value.leaseId!==providerLeaseId||!equal(value.session,authority.metadata(source)))return false;
  return !providerWitness||equal(value,providerWitness);
 }
 function bindPreparation(target,foundation){
  if(phase!=='held'||!exactTarget(target)||!exactProvider(foundation))return false;
  targetWitness=copy(target);providerWitness=copy(foundation);return true;
 }
 function sourceDispatch(method){
  const released=method==='release'&&phase==='aborted'&&requireAbortFirst&&source&&authority.allow(nativeGrant.sessionId,{owner,grant:nativeGrant})===true;
  const s=released?source:method==='prepare'?prepare():verifySource()?source:null;if(!s)return null;
  return Object.freeze({
   owner:copy(owner),nativeGrant:copy(nativeGrant),leaseId:s.leaseId,...(targetWitness?{verifiedTarget:copy(targetWitness)}:{}),
   connectivity:{schema:1,owner:copy(owner),provider,leaseId:providerLeaseId,resourceEpoch,counts:released?copy(heldCounts):resourceSnapshot().counts,allowedSession:copy(nativeGrant)},
   allowRelease:requireAbortFirst?!!released:['prepare','release'].includes(method)
  });
 }
 function reserve(descriptor){
  if(!targetWitness||!providerWitness||!verifySource()||!same(descriptor.previousOwner,owner)||descriptor.checkpoint?.owner&&!same(descriptor.checkpoint.owner,owner)||
     descriptor.connectionLeaseId!==targetWitness.leaseId||descriptor.connectivityLeaseId!==providerWitness.leaseId)return null;
  const d={owner:descriptor.owner,ticket:descriptor.ticket,checkpointReceipt:descriptor.checkpoint.receipt,connectionLeaseId:descriptor.connectionLeaseId,connectivityLeaseId:descriptor.connectivityLeaseId,...(descriptor.rollbackOfTicket?{rollbackOfTicket:descriptor.rollbackOfTicket}:{})};
  const next=descriptor.rollbackOfTicket?authority.rollbackFresh(source,candidate,d):authority.reserve(source,d);
  if(!next)return null;candidate=copy(next);providerReady=null;phase='reserved';return copy(next);
 }
 function exactCandidate(descriptor){
  return candidate&&same(descriptor.owner,candidate.owner)&&same(descriptor.previousOwner,candidate.previousOwner)&&descriptor.ticket===candidate.ticket&&descriptor.checkpointReceipt===candidate.checkpointReceipt&&descriptor.connectionLeaseId===candidate.connectionLeaseId&&descriptor.connectivityLeaseId===candidate.connectivityLeaseId&&descriptor.rollbackOfTicket===candidate.rollbackOfTicket;
 }
 function candidateReceipts(descriptor){
  if(!exactCandidate(descriptor)||!(verifySource()||phase==='published'&&authority.allow(candidate.nativeGrant.sessionId,{owner:candidate.owner,grant:candidate.nativeGrant})))return null;
  const d=candidate;
  return Object.freeze({target:copy({...targetWitness,owner:d.owner,previousOwner:d.previousOwner,ticket:d.ticket,checkpointReceipt:d.checkpointReceipt,nativeGrant:d.nativeGrant,leaseId:d.connectionLeaseId,...(d.rollbackOfTicket?{rollbackOfTicket:d.rollbackOfTicket}:{})}),
   foundation:copy({schema:1,provider,owner:d.owner,previousOwner:d.previousOwner,ticket:d.ticket,checkpointReceipt:d.checkpointReceipt,leaseId:d.connectivityLeaseId,connectionLeaseId:d.connectionLeaseId,nativeGrant:d.nativeGrant,session:providerWitness.session,...(d.rollbackOfTicket?{rollbackOfTicket:d.rollbackOfTicket}:{})})});
 }
 function expectedReady(){const d=candidate;return d&&copy({provider,leaseId:d.connectivityLeaseId,connectionLeaseId:d.connectionLeaseId,sessionId:d.nativeGrant.sessionId,ticket:d.ticket,checkpointReceipt:d.checkpointReceipt,owner:d.owner});}
 function acknowledgeProvider(receipt){if(!verifySource()||!equal(receipt,expectedReady()))return false;if(phase==='armed'&&equal(receipt,providerReady))return true;if(phase!=='reserved'||!authority.arm(source,candidate))return false;providerReady=copy(receipt);phase='armed';return true;}
 function publish(receipt,nativeAuthority){
  if(phase!=='armed'||!providerReady||!equal(receipt,providerReady)||!verifySource())return false;
  if(authority.publish(source,candidate,exact=>same(exact.owner,candidate.owner)&&nativeAuthority(exact)===true)!==true)return false;
  phase='published';return true;
 }
 function abort(nativeOldStillCurrent){if(!source)return phase==='unprepared'&&typeof nativeOldStillCurrent==='function'&&nativeOldStillCurrent(owner)===true&&authority.allow(nativeGrant.sessionId,{owner,grant:nativeGrant})===true;if(!authority.abort(source,nativeOldStillCurrent))return false;phase='aborted';return true;}
 return Object.freeze({prepare,sourceDispatch,verifySource,exactTarget,exactProvider,bindPreparation,reserve,candidateReceipts,expectedReady,verifyProviderReady:r=>equal(r,expectedReady()),acknowledgeProvider,publish,abort,credentialFor:requested=>phase==='published'&&same(requested,candidate.owner)?{owner:copy(candidate.owner),grant:copy(candidate.nativeGrant)}:['aborted','unprepared'].includes(phase)&&same(requested,owner)&&authority.allow(nativeGrant.sessionId,{owner,grant:nativeGrant})?{owner:copy(owner),grant:copy(nativeGrant)}:null});
}
module.exports=Object.freeze({create});
