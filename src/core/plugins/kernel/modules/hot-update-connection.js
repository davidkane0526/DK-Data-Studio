'use strict';
// Native-only connection handoff. The witness/receipt is never a project
// slice, plugin archive property, status event, or diagnostic message.
const pinned=new WeakMap();
const keys=Object.freeze(['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version']);
const str=v=>typeof v==='string'&&v.length>0&&v.length<=4096;
const validOwner=o=>!!o&&keys.every(k=>str(o[k]));
const sameOwner=(a,b)=>validOwner(a)&&validOwner(b)&&keys.every(k=>a[k]===b[k]);
function canonical(value){
 const seen=new Set();
 function encode(v){
  if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return JSON.stringify(v);
  if(!v||typeof v!=='object'||seen.has(v)||!Array.isArray(v)&&![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw Error('Invalid private connection witness.');
  seen.add(v);let result;
  if(Array.isArray(v)){const rows=[];for(let i=0;i<v.length;i++){if(!Object.hasOwn(v,i))throw Error('Invalid private connection witness.');rows.push(encode(v[i]));}result='['+rows.join(',')+']';}
  else result='{'+Object.keys(v).sort().map(k=>{const d=Object.getOwnPropertyDescriptor(v,k);if(!d||!Object.hasOwn(d,'value'))throw Error('Invalid private connection witness.');return JSON.stringify(k)+':'+encode(d.value);}).join(',')+'}';
  seen.delete(v);return result;
 }
 return encode(value);
}
const sync=v=>{if(v&&typeof v.then==='function')throw Error('Invalid private connection witness.');return v;};
function copy(v){return JSON.parse(canonical(v));}
function equal(a,b){try{return canonical(a)===canonical(b);}catch{return false;}}
function grantValid(grant,owner,sessionId){return !!grant&&str(grant.token)&&str(grant.sessionId)&&grant.sessionId===sessionId&&grant.claimedPluginId===owner.pluginId;}
function validPayload(row,owner){
 if(!row||row.schema!==1||!str(row.leaseId)||!row.state||typeof row.state!=='object'||!row.runtimeState||typeof row.runtimeState!=='object'||!Array.isArray(row.runtimeState.sharedSessionIds))return false;
 const connection=row.state.connection,ids=row.runtimeState.sharedSessionIds;
 if(row.nativeGrant===null)return row.state.phase==='disconnected'&&connection===null&&row.state.identity===null&&row.state.settings===null&&row.state.inventory===null&&ids.length===0;
 return !!connection&&grantValid(row.nativeGrant,owner,connection.sessionId)&&ids.length===1&&ids[0]===row.nativeGrant.sessionId;
}
function validWitness(row,owner){return sameOwner(row?.owner,owner)&&validPayload(row,owner);}
function validDescriptor(d,pluginId,version){
 return !!d&&validOwner(d.owner)&&validOwner(d.previousOwner)&&sameOwner(d.checkpoint?.owner,d.previousOwner)&&d.owner.pluginId===pluginId&&d.owner.version===version&&
 keys.slice(0,5).every(k=>d.owner[k]===d.previousOwner[k])&&d.owner.sessionId!==d.previousOwner.sessionId&&d.owner.documentGeneration!==d.previousOwner.documentGeneration&&
 str(d.ticket)&&str(d.checkpoint?.receipt)&&str(d.connectionLeaseId);
}
function validReceipt(r,d){
 return !!r&&validPayload(r,d.owner)&&sameOwner(r.owner,d.owner)&&sameOwner(r.previousOwner,d.previousOwner)&&r.ticket===d.ticket&&
 r.checkpointReceipt===d.checkpoint.receipt&&r.leaseId===d.connectionLeaseId&&(r.rollbackOfTicket??null)===(d.rollbackOfTicket??null);
}
function sourceOwner(host){
 return host?.readMainHotUpdateOwner?.()||host?.readHotUpdateOwner?.()?.owner||null;
}
function sourceNative(host,owner){
 try{
  if(!sameOwner(sourceOwner(host),owner))return null;
  const native=sync(host.readSourceHotUpdateConnectionReceipt?.({role:'source',owner:copy(owner)}));
  return native&&sameOwner(sync(native.readOldOwner?.()),owner)?native:null;
 }catch{return null;}
}
function candidateNative(host,d){
 try{
  const now=host.readHotUpdateCandidate?.();
  if(!validDescriptor(now,d.owner.pluginId,d.owner.version)||!sameOwner(now.owner,d.owner)||!sameOwner(now.previousOwner,d.previousOwner)||now.ticket!==d.ticket||
   now.checkpoint.receipt!==d.checkpoint.receipt||now.connectionLeaseId!==d.connectionLeaseId||(now.rollbackOfTicket??null)!==(d.rollbackOfTicket??null))return null;
  const native=sync(host.readCandidateHotUpdateConnectionReceipt?.({role:'candidate',owner:copy(d.owner),previousOwner:copy(d.previousOwner),ticket:d.ticket,checkpointReceipt:d.checkpoint.receipt,connectionLeaseId:d.connectionLeaseId,...(d.rollbackOfTicket?{rollbackOfTicket:d.rollbackOfTicket}:{})}));
  const receipt=sync(native?.readCandidate?.());
  if(!validReceipt(receipt,d))return null;
  const wire=copy(receipt),prior=pinned.get(host);
  if(prior&&(!sameOwner(prior.owner,d.owner)||prior.ticket!==d.ticket||!equal(prior.receipt,wire)))return null;
  if(!prior)pinned.set(host,{owner:copy(d.owner),ticket:d.ticket,receipt:wire});
  return {native,receipt:wire};
 }catch{return null;}
}
function verifySourceConnection(host,owner,witness){
 try{return validWitness(witness,owner)&&sync(sourceNative(host,owner)?.verifyOldWitness?.(copy(witness)))===true;}catch{return false;}
}
function verifyCandidateConnection(host,descriptor){
 return !!candidateNative(host,descriptor);
}
function sourceLease(lease,owner,verifyNative){
 if(lease?.connectionAdoption==null)return null;
 try{
  const witness=copy(lease.connectionAdoption);
  if(!validWitness(witness,owner)||typeof lease.verify!=='function'||typeof verifyNative!=='function')throw Error('Invalid private connection witness.');
  const verify=()=>{try{return equal(witness,lease.connectionAdoption)&&sync(lease.verify())===true&&sync(verifyNative(owner,copy(witness)))===true;}catch{return false;}};
  if(!verify())throw Error('Invalid private connection witness.');
  return Object.freeze({verify,copy:()=>copy(witness)});
 }catch{throw Error('Private connection adoption could not be verified.');}
}
// All methods re-read authenticated native scope; retaining a facade beyond
// its exact dispatch or document cannot grant authority to a stale plugin.
function runtimeFacade(host,pluginId,version,isCurrent=()=>true){
 if(!host||!str(pluginId)||!str(version)||!isCurrent())return null;
 let d=null,owner=null,source=null;
 try{owner=sourceOwner(host);if(validOwner(owner)&&owner.pluginId===pluginId&&owner.version===version)source=sourceNative(host,owner);}catch{}
 if(!source){try{d=host.readHotUpdateCandidate?.();}catch{return null;}}
 if(d!=null){
  if(!validDescriptor(d,pluginId,version)||!candidateNative(host,d))return null;
  const descriptor={owner:copy(d.owner),previousOwner:copy(d.previousOwner),ticket:d.ticket,checkpoint:{owner:copy(d.checkpoint.owner),receipt:d.checkpoint.receipt},connectionLeaseId:d.connectionLeaseId,rollbackOfTicket:d.rollbackOfTicket??null};
  const current=()=>isCurrent()?candidateNative(host,descriptor):null;
  const exact=current;
  return Object.freeze({
   get staged(){try{return !exact()||host.hotUpdateStaged?.()!==false;}catch{return true;}},
   readOldOwner:()=>null,canLease:()=>null,nonce:()=>null,canRelease:()=>false,canRetire:()=>false,
   readCandidate:()=>{const row=exact();return row?copy(row.receipt):null;},
   isPublished(receipt){try{const row=exact();return !!row&&receipt!=null&&equal(receipt,row.receipt)&&host.hotUpdateStaged?.()===false&&sync(row.native.isPublished?.(copy(row.receipt)))===true;}catch{return false;}}
  });
 }
 if(!source||!validOwner(owner)||owner.pluginId!==pluginId||owner.version!==version)return null;
 owner=copy(owner);
 const current=()=>isCurrent()?sourceNative(host,owner):null;
 const decide=(method,witness)=>{try{return validWitness(witness,owner)&&sync(current()?.[method]?.(copy(witness)))===true;}catch{return false;}};
 return Object.freeze({
  get staged(){return false;},
  readOldOwner:()=>current()?copy(owner):null,
  canLease(request,sessionId){try{if(!sameOwner(request,owner)||!str(sessionId))return null;const grant=sync(current()?.canLease?.(copy(owner),sessionId));return grantValid(grant,owner,sessionId)?copy(grant):null;}catch{return null;}},
  nonce(){try{const value=sync(current()?.nonce?.());return str(value)?value:null;}catch{return null;}},
  canRelease:witness=>decide('canRelease',witness),canRetire:witness=>decide('canRetire',witness),
  readCandidate:()=>null,isPublished:()=>false
 });
}
// Foundation connectivity has no target socket in the first production
// handoff. Native reserves zero-resource admission before dispatching prepare.
const connectivityId='builtin.connectivity-center';
const resourceKeys=Object.freeze(['tcpSessions','tcpOperations','smbOperations','mcpServers','mcpClients','mcpRequests','aiRequests','other']);
const providerValid=p=>p?.pluginId===connectivityId&&str(p.version);
const sameProvider=(a,b)=>providerValid(a)&&providerValid(b)&&a.pluginId===b.pluginId&&a.version===b.version;
function validIdle(w,owner,provider){
 return !!w&&w.schema===1&&sameOwner(w.owner,owner)&&sameProvider(w.provider,provider)&&str(w.leaseId)&&
 (str(w.resourceEpoch)||Number.isSafeInteger(w.resourceEpoch)&&w.resourceEpoch>=0)&&!!w.counts&&Object.keys(w.counts).length===resourceKeys.length&&resourceKeys.every(k=>Object.hasOwn(w.counts,k)&&w.counts[k]===0);
}
function connectivityNative(host,owner,provider){
 try{
  if(!providerValid(provider)||!sameOwner(host?.readMainHotUpdateOwner?.(),owner))return null;
  return sync(host.readMainHotUpdateConnectivityReceipt?.({role:'main-connectivity',owner:copy(owner),provider:copy(provider)}))||null;
 }catch{return null;}
}
function verifyConnectivityIdle(host,owner,provider,witness){
 try{const native=connectivityNative(host,owner,provider),fresh=sync(native?.readIdle?.());return validIdle(witness,owner,provider)&&validIdle(fresh,owner,provider)&&equal(fresh,witness)&&sync(native.verifyIdle?.(copy(witness)))===true;}catch{return false;}
}
function connectivityRuntimeFacade(host,pluginId,version,isCurrent=()=>true){
 if(pluginId!==connectivityId||!str(version)||!isCurrent())return null;
 let owner;try{owner=host?.readMainHotUpdateOwner?.();}catch{return null;}
 if(!validOwner(owner))return null;
 owner=copy(owner);const provider={pluginId,version},initial=connectivityNative(host,owner,provider);
 if(!initial)return null;
 let witness;try{const first=sync(initial.readIdle?.());if(!validIdle(first,owner,provider)||sync(initial.verifyIdle?.(copy(first)))!==true)return null;witness=copy(first);}catch{return null;}
 const current=()=>isCurrent()?connectivityNative(host,owner,provider):null;
 const exact=w=>witness&&validIdle(w,owner,provider)&&equal(w,witness);
 return Object.freeze({
  readIdle(){try{const native=current(),next=sync(native?.readIdle?.());if(!validIdle(next,owner,provider)||witness&&!exact(next)||sync(native.verifyIdle?.(copy(next)))!==true)return null;if(!witness)witness=copy(next);return copy(witness);}catch{return null;}},
  verifyIdle(w){return !!(isCurrent()&&exact(w)&&verifyConnectivityIdle(host,owner,provider,w));},
  canRelease(w){try{return !!exact(w)&&sync(current()?.canRelease?.(copy(w)))===true;}catch{return false;}},
  canRetire(w){try{return !!exact(w)&&sync(current()?.canRetire?.(copy(w)))===true;}catch{return false;}}
 });
}
module.exports=Object.freeze({sourceLease,verifySourceConnection,verifyCandidateConnection,runtimeFacade,verifyConnectivityIdle,connectivityRuntimeFacade});
