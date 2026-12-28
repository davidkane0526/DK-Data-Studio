'use strict';
// Only the feature-enabled native main initialization supplies this static
// flag. It is NOT a security credential. Native validates actual signed
// package digest, owner/document and session on every fixed mailbox request.
const hosts=new WeakMap(),acceptKey='__DKDSPairedRoutineScopeAccept';
const exact=(v,fields)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));
const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&!/^0+$/.test(v);
const text=v=>typeof v==='string'&&v.length>0&&v.length<=4096;
function create(win){
 const T=win?.__TAURI__,invoke=T?.core?.invoke;
 if(win?.__DKDSPairedRoutineMountEnabled!==true||typeof invoke!=='function')return null;
 const localMain=()=>{try{
  const loc=new URL(win.location.href),label=T.window?.getCurrentWindow?.()?.label;
  return label==='main'&&loc.pathname==='/src/index.html'&&(
    loc.protocol==='tauri:'&&loc.hostname==='localhost'||['http:','https:'].includes(loc.protocol)&&loc.hostname==='tauri.localhost');
 }catch{return false;}};
 const canBind=request=>localMain()&&request?.pluginId==='com.dkts.keithley-4200'&&
  typeof request.version==='string'&&/^\d+\.\d+\.\d+$/.test(request.version)&&
  typeof request.sourceIdentity==='string'&&request.sourceIdentity.length>0&&request.sourceIdentity.length<=4096;
 if(!localMain())return null;
 const existing=hosts.get(win);if(existing)return existing;
 // No generic Tauri event listener/ACL and no IPC on startup: Rust's exact
 // native owner dispatches only this fixed callback. All subscribers remain
 // private. A same-origin caller can invoke the JS function, but it cannot
 // establish native ownership, grant a scope, or launch an authorized run.
 if(Object.hasOwn(win,acceptKey))return null;
 const subscribers=new Map(),archiveSubscribers=new Map();
 const validMount=i=>exact(i,['pluginId','version','digest','documentToken','ownerToken'])&&i.pluginId==='com.dkts.keithley-4200'&&
  typeof i.version==='string'&&/^\d+\.\d+\.\d+$/.test(i.version)&&
  typeof i.digest==='string'&&/^[a-f0-9]{64}$/.test(i.digest)&&!/^0+$/.test(i.digest)&&text(i.documentToken)&&text(i.ownerToken);
 const runId=v=>typeof v==='string'&&/^dkts-routine-paired-[a-f0-9]{32}$/.test(v)&&!v.endsWith('0'.repeat(32));
 // Diagnostic of the real private registered host, compiled into this
 // isolated hosted proof only. No session, digest, project, grant or packet.
 // Native never uses it as authorization; only the fixture reads it.
 if(win.__DKDSPairedBrandProofDiagnostic===true){
  Object.defineProperty(win,'__DKDSPairedBrandBindingWitness',{value:()=>Object.freeze({
   subscribed:subscribers.size,
   matching:[...subscribers.values()].filter(row=>row.request.version==='0.8.9003').length,
   recoveryMatching:[...archiveSubscribers.values()].filter(row=>row.request.version==='0.8.9003').length
  })});
 }
 const accept=payload=>{
  if(!localMain())return false;
  if(['verify-original-archive','cancel-original-archive'].includes(payload?.kind)){
   if(!exact(payload,['kind','identity','challenge','runId'])||!validMount(payload.identity)||!token(payload.challenge)||!runId(payload.runId))return false;
   const event=Object.freeze({kind:payload.kind,identity:Object.freeze({...payload.identity}),challenge:payload.challenge,runId:payload.runId});
   let delivered=false;
   // Separate private subscribers. A recovery event can NEVER enter a live
   // measurement mailbox or create an execution bridge.
   for(const {request,handler} of archiveSubscribers.values()){
    if(!canBind(request)||request.version!==event.identity.version)continue;
    try{handler(event);delivered=true;}catch{/* Native owns challenge/refusal. */}
   }
   return delivered;
  }
  if(!exact(payload,['kind','identity','session'])||!['open','closed'].includes(payload.kind)||!token(payload.session))return false;
  const i=payload.identity;
  if(!validMount(i))return false;
  const event=Object.freeze({kind:payload.kind,identity:Object.freeze({...i}),session:payload.session});
  let delivered=false;
  for(const {request,handler} of subscribers.values()){
   if(!canBind(request)||request.version!==event.identity.version)continue;
   try{handler(event);delivered=true;}catch{/* Native still owns pending-open rejection/timeout. */}
  }
  return delivered;
 };
 try{Object.defineProperty(win,acceptKey,{value:accept,writable:false,configurable:false,enumerable:false});}catch{return null;}
 const host=Object.freeze({
  canBind,
  // Feature discovery only. An absent marker on an older native host is
  // false, including when newer UI files have been hot-staged.
  supportsSmuTimeSystem:win.__DKDSPairedRoutineSmuTimeSystemEnabled===true,
  subscribeScope(request,handler){
   if(!canBind(request)||typeof handler!=='function')throw Error('Paired scope subscription unavailable.');
   const key=Symbol('paired-routine-subscriber');
   subscribers.set(key,{request:Object.freeze({...request}),handler});
   return()=>{subscribers.delete(key);};
  },
  subscribeArchiveRecovery(request,handler){
   if(!canBind(request)||typeof handler!=='function')throw Error('Original archive recovery unavailable.');
   const key=Symbol('paired-archive-subscriber');
   const invalidate=()=>{try{handler(Object.freeze({kind:'owner-invalidated'}));}catch{}};
   archiveSubscribers.set(key,{request:Object.freeze({...request}),handler});
   win.addEventListener?.('dkds:project-changed',invalidate);
   return()=>{archiveSubscribers.delete(key);win.removeEventListener?.('dkds:project-changed',invalidate);};
  },
  archiveRecoveryMailbox(identity,request){
   if(!localMain()||!validMount(identity)||!request||!token(request.challenge)||
      !(request.action==='begin'&&exact(request,['action','challenge'])||request.action==='complete'&&exact(request,['action','challenge','proof'])))
    return Promise.reject(Error('Original archive recovery mailbox unavailable.'));
   // Fixed private local IPC only. No path, remote target, tool or command.
   return invoke('paired_archive_recovery_mailbox',{request:{identity,...request}});
  },
  mailbox(identity,request){
   if(!localMain()||!identity||!request||!['next','approve','claimStart','claimStop','record','complete','retire','delivered'].includes(request.action))
    return Promise.reject(Error('Paired scope mailbox unavailable.'));
   return invoke('paired_routine_mailbox',{request:{identity,session:request.session,action:request.action,payload:request.payload}});
  }
 });
 hosts.set(win,host);return host;
}
module.exports=Object.freeze({create});
