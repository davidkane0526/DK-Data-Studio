'use strict';
// Native-only, opt-in exact-socket adoption. No generic renderer grant or
// arbitrary legacy session is accepted. Source/target grants never enter a
// project checkpoint or persistent settings.
const crypto=require('node:crypto');
const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const valid=o=>!!o&&keys.every(k=>typeof o[k]==='string'&&o[k]);
const same=(a,b)=>valid(a)&&valid(b)&&keys.every(k=>a[k]===b[k]);
const compatible=(a,b)=>valid(a)&&valid(b)&&keys.slice(0,5).every(k=>a[k]===b[k])&&a.sessionId!==b.sessionId&&a.documentGeneration!==b.documentGeneration;
const clone=v=>JSON.parse(JSON.stringify(v));
function create({inspect,nonce=crypto.randomUUID,certified=()=>false,exclusive=()=>false}){
 const claims=new Map();
 const exactGrant=(a,b)=>!!a&&!!b&&a.sessionId===b.sessionId&&a.claimedPluginId===b.claimedPluginId&&a.token===b.token;
 const grant=(sessionId,owner)=>Object.freeze({sessionId,claimedPluginId:owner.pluginId,token:nonce()});
 const idle=row=>!!row&&!row.socket.destroyed&&!row.busy&&!row.lastError&&row.socket.readableLength===0;
 function claim(sessionId,owner,origin){
  const row=inspect(sessionId);
  if(exclusive()!==true||!valid(owner)||!origin||!idle(row)||row.origin!==origin||claims.has(sessionId)||certified(owner,row)!==true)return null;
  const current=grant(sessionId,owner);claims.set(sessionId,{row,owner:clone(owner),grant:current,phase:'live',origin});
  return clone(current);
 }
 function witnessCurrent(record){
  return exclusive()===true&&record&&inspect(record.grant.sessionId)===record.row&&idle(record.row)&&!record.unsolicited&&record.row.operationEpoch===record.epoch;
 }
 function allow(sessionId,credential){
  const record=claims.get(sessionId);if(!record)return true;
  return record.phase==='live'&&inspect(sessionId)===record.row&&same(credential?.owner,record.owner)&&exactGrant(credential?.grant,record.grant);
 }
 function prepare(owner,nativeGrant){
  const record=claims.get(nativeGrant?.sessionId);
  if(exclusive()!==true||!record||record.phase!=='live'||!same(owner,record.owner)||!exactGrant(nativeGrant,record.grant)||!idle(record.row))return null;
  record.phase='held';record.epoch=record.row.operationEpoch;record.unsolicited=false;record.leaseId=nonce();
  // Do not consume, flush, reconnect, or close. Retain the exact socket;
  // unread input while reserved invalidates its claim rather than discarding it.
  record.row.socket.pause();
  record.onReadable=()=>{if(record.row.socket.readableLength>0)record.unsolicited=true;};
  record.row.socket.on('readable',record.onReadable);
  if(!witnessCurrent(record))return null;
  return clone({owner:record.owner,nativeGrant:record.grant,leaseId:record.leaseId,operationEpoch:record.epoch});
 }
 function verify(source){
  const record=claims.get(source?.nativeGrant?.sessionId);
  return !!record&&['held','reserved','armed'].includes(record.phase)&&same(source.owner,record.owner)&&exactGrant(source.nativeGrant,record.grant)&&source.leaseId===record.leaseId&&source.operationEpoch===record.epoch&&witnessCurrent(record);
 }
 function reserve(source,next){
  const record=claims.get(source?.nativeGrant?.sessionId);
  if(!verify(source)||record.phase!=='held'||!compatible(source.owner,next?.owner)||typeof next.ticket!=='string'||!next.ticket||typeof next.checkpointReceipt!=='string'||!next.checkpointReceipt||typeof next.connectionLeaseId!=='string'||!next.connectionLeaseId||typeof next.connectivityLeaseId!=='string'||!next.connectivityLeaseId)return null;
  record.phase='reserved';record.candidate=clone({...next,previousOwner:record.owner,nativeGrant:grant(record.grant.sessionId,next.owner)});
  return clone(record.candidate);
 }
 function sameCandidate(a,b){return !!a&&!!b&&same(a.owner,b.owner)&&same(a.previousOwner,b.previousOwner)&&a.ticket===b.ticket&&a.checkpointReceipt===b.checkpointReceipt&&a.connectionLeaseId===b.connectionLeaseId&&a.connectivityLeaseId===b.connectivityLeaseId&&a.rollbackOfTicket===b.rollbackOfTicket&&exactGrant(a.nativeGrant,b.nativeGrant);}
 function arm(source,candidate){
  const record=claims.get(source?.nativeGrant?.sessionId);
  if(!verify(source)||record.phase!=='reserved'||!sameCandidate(record.candidate,candidate))return false;
  record.phase='armed';return true;
 }
 function finish(record,owner,newGrant){
  record.row.socket.removeListener('readable',record.onReadable);record.onReadable=null;record.row.hotNeedsResume=true;
  record.owner=clone(owner);record.grant=Object.freeze(clone(newGrant));record.phase='live';record.candidate=null;record.leaseId=null;return true;
 }
 function publish(source,candidate,nativeAuthority){
  const record=claims.get(source?.nativeGrant?.sessionId);
  if(!verify(source)||record.phase!=='armed'||!sameCandidate(record.candidate,candidate)||typeof nativeAuthority!=='function'||nativeAuthority(candidate)!==true)return false;
  return finish(record,candidate.owner,candidate.nativeGrant);
 }
 function abort(source,nativeOldStillCurrent){
  const record=claims.get(source?.nativeGrant?.sessionId);
  if(!verify(source)||typeof nativeOldStillCurrent!=='function'||nativeOldStillCurrent(source.owner)!==true)return false;
  return finish(record,source.owner,source.nativeGrant);
 }
 function rollbackFresh(source,failed,fresh){
  const record=claims.get(source?.nativeGrant?.sessionId);
  if(!verify(source)||!['reserved','armed'].includes(record.phase)||!sameCandidate(record.candidate,failed)||!compatible(source.owner,fresh?.owner)||
     fresh.owner.version!==source.owner.version||!compatible(failed.owner,fresh.owner)||fresh.rollbackOfTicket!==failed.ticket||fresh.ticket===failed.ticket||
     fresh.checkpointReceipt!==failed.checkpointReceipt||fresh.connectionLeaseId!==failed.connectionLeaseId||fresh.connectivityLeaseId!==failed.connectivityLeaseId)return null;
  record.phase='reserved';record.candidate=clone({...fresh,previousOwner:source.owner,nativeGrant:grant(record.grant.sessionId,fresh.owner)});
  return clone(record.candidate);
 }
 function metadata(source){const record=claims.get(source?.nativeGrant?.sessionId);if(!verify(source)||!record.row.connectionInfo||!record.row.openSettings)return null;return clone({...record.row.connectionInfo,settings:record.row.openSettings,owner:source.owner.pluginId});}
 function state(sessionId){const r=claims.get(sessionId);return !r?'unclaimed':inspect(sessionId)!==r.row?'unavailable':r.phase;}
 return Object.freeze({claim,allow,prepare,verify,reserve,arm,publish,abort,rollbackFresh,metadata,state});
}
module.exports=Object.freeze({create});
