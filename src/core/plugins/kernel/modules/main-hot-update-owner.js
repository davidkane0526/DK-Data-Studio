'use strict';
const {state,active,definitions}=require('./context');
const {lockMainHotUpdate}=require('./lifecycle');
const {sourceLease,verifySourceConnection,verifyConnectivityIdle,matchingProviderConnection,validateConnectivityAdoption}=require('./hot-update-connection');
const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const providerReasons=new Set(['local-admission-held-or-staged','local-operations-in-flight','local-callbacks-pending','provider-owner-invalid','native-receipt-unavailable','native-idle-witness-invalid','local-state-unavailable','local-interactive-lease-refused','local-interactive-session-unavailable','local-post-lease-verification-refused','local-auxiliary-context','local-settings-visible','local-chat-visible','local-settings-draft','local-ai-task-active','local-mcp-active','local-ai-completion-pending','local-chat-draft-or-private-turn','local-tcp-session-or-draft','local-smb-task-or-draft','local-document-task-or-draft']);
// Only the official DKTS target's bounded refusal codes are forwarded.
// Do not forward plugin-provided text, draft/measurement contents or identifiers.
const targetReasons=new Set(['OWNER_SCOPE','RECOVERY_UNAVAILABLE','RECOVERY_FAILED','RECOVERY_LOADING','RECOVERY_PENDING_OTHER_PROJECT','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','UNARCHIVED_RUN','AI_SESSION','EDITOR_TRANSACTION','UNDO_HISTORY','INSTRUMENT_UI_BUSY','DIRTY_DRAFT','FOCUSED_EDIT','RUNTIME_BUSY']);
const transientProviderReasons=new Set(['local-operations-in-flight','local-callbacks-pending']);
const transientTargetReasons=new Set(['RECOVERY_LOADING','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','INSTRUMENT_UI_BUSY','RUNTIME_BUSY']);
const valid=o=>!!o&&keys.every(k=>typeof o[k]==='string'&&o[k]);
const same=(a,b)=>valid(a)&&valid(b)&&keys.every(k=>a[k]===b[k]);
const sync=v=>{if(v&&typeof v.then==='function')throw Error('Main hot update requires a synchronous lease.');return v;};
// Whole main renderer is the unit being replaced. All active executables
// must cooperate; an unrelated running plugin may not be stopped to update
// the target. Unsupported runtimes defer rather than close the main window.
function create({readOwner,inspectActive,lock,freeze,capture,nonce,verifyConnection,verifyConnectivity}){
 let held=null,last=null;
 const matches=(owner,leaseId)=>held&&same(owner,held.owner)&&held.leaseId===leaseId;
 function releaseSteps(row){
  while(row.releases.length){
   try{if(sync(row.releases.at(-1)())===false)throw Error('Main lease release refused.');row.releases.pop();}
   catch(error){return {state:'reconcile-required',error:row.privateConnectionRequested?'Private connection release requires reconciliation.':String(error)};}
  }
  last={owner:row.owner,leaseId:row.leaseId};held=null;return {state:'released'};
 }
 function prepare(owner){
  if(held||!same(readOwner(),owner))return {ready:false,reason:'main-owner-not-current'};
  const activeRows=inspectActive();
  const target=activeRows.find(row=>row.id===owner.pluginId&&row.version===owner.version);
  if(!target)return {ready:false,reason:'target-not-active'};
  // The old document may be retired only if the exact old package can be
  // restored into a fresh staged document on failure. A legacy plugin without
  // this contract requires installation of a compatible baseline first.
  if(!['hotUpdateReady','commitHotUpdate','publishHotUpdate','rollbackHotUpdate'].every(key=>typeof target.instance?.[key]==='function'))return {ready:false,reason:'old-target-rollback-unsupported'};
  const leaseId=nonce();const unlock=lock();if(typeof unlock!=='function')return {ready:false,reason:'main-lifecycle-busy'};
  const row=held={owner:Object.freeze({...owner}),leaseId,activeRows,releases:[unlock],checkpoint:null,connection:null,privateConnectionRequested:false,verifiers:[],connectivityWitness:null,connectivityAdoption:null,providerReason:null,providerId:null,targetReason:null,blockedPluginId:null};
  try{
   const releaseUi=sync(freeze(owner));if(typeof releaseUi!=='function')throw Error('Main UI cannot be frozen.');
   // UI callback returns void; explicit false from actual plugin/lifecycle
   // leases is a failed release and keeps the whole renderer inhibited.
   row.releases.push(()=>{releaseUi();});
   for(const runtime of activeRows){
    const request=Object.freeze({...owner,pluginId:runtime.id,version:runtime.version,activityId:runtime.activityId||owner.activityId});
    const prepareHook=runtime.instance?.prepareMainHotUpdate||(runtime.id===owner.pluginId?runtime.instance?.prepareHotUpdate:null);
    if(typeof prepareHook!=='function')throw Error('Main plugin lacks cooperative lease: '+runtime.id);
    const officialTarget=runtime.id===owner.pluginId&&runtime.id==='com.dkts.keithley-4200';
    let lease;
    try{lease=sync(prepareHook.call(runtime.instance,request));}
    catch(error){if(officialTarget)throw Error('DKTS cooperative lease failed.');throw error;}
    if(typeof lease?.release==='function')row.releases.push(()=>{try{return lease.release();}catch(error){if(officialTarget)throw Error('DKTS cooperative lease release failed.');throw error;}});
    if(lease?.connectionAdoption!=null){row.privateConnectionRequested=true;if(runtime.id!==owner.pluginId||row.connection)throw Error('Private connection scope is not the target owner.');row.connection=sourceLease(lease,owner,verifyConnection);}
    if(lease?.ready!==true||!same(lease.owner,request)||typeof lease.release!=='function'){
     if(officialTarget||runtime.id==='builtin.connectivity-center'||runtime.id==='builtin.status-monitor')row.blockedPluginId=runtime.id;
     if(lease?.ready===false){
      if(runtime.id==='builtin.connectivity-center'&&providerReasons.has(lease.reason)){row.providerId=runtime.id;row.providerReason=lease.reason;}
      if(runtime.id==='builtin.status-monitor'&&lease.reason==='STATUS_POLL_INFLIGHT'){row.providerId=runtime.id;row.providerReason=lease.reason;}
      if(officialTarget&&targetReasons.has(lease.reason))row.targetReason=lease.reason;
     }
     throw Error('Main plugin is busy: '+runtime.id+(row.providerReason?' ('+row.providerReason+')':''));
    }
    if(runtime.id==='builtin.connectivity-center'){
     const provider={pluginId:runtime.id,version:runtime.version},witness=lease.connectivityWitness;
     if(!witness||typeof lease.verify!=='function'||typeof verifyConnectivity!=='function'||sync(verifyConnectivity(owner,provider,witness))!==true)throw Error('Main connectivity native idle receipt is unavailable.');
     const retained=JSON.parse(JSON.stringify(witness));row.connectivityWitness=retained;
     if(!validateConnectivityAdoption(retained,lease.connectivityAdoption??null,request))throw Error('Main connectivity local session proof is unavailable.');
     if(lease.connectivityAdoption!=null)row.connectivityAdoption=JSON.parse(JSON.stringify(lease.connectivityAdoption));
     row.verifiers.push(()=>sync(lease.verify())===true&&sync(verifyConnectivity(owner,provider,retained))===true&&validateConnectivityAdoption(retained,lease.connectivityAdoption??null,request));
    }else if(typeof lease.verify==='function'&&!lease.connectionAdoption)row.verifiers.push(()=>sync(lease.verify())===true);
   }
   if(!stillCurrent(row))throw Error('Main owner changed.');
   return {ready:true,owner:row.owner,leaseId:row.leaseId,...(row.connection?{connectionAdoption:row.connection.copy()}:{}),...(row.connectivityAdoption?{connectivityAdoption:JSON.parse(JSON.stringify(row.connectivityAdoption))}:{})};
  }catch(error){
   const result=releaseSteps(row),released=result.state==='released';
   const noPrivateConnection=!row.privateConnectionRequested&&!row.connectivityWitness?.counts?.tcpSessions;
   const retryTarget=noPrivateConnection&&transientTargetReasons.has(row.targetReason);
   const retryProvider=noPrivateConnection&&((row.providerId==='builtin.connectivity-center'&&transientProviderReasons.has(row.providerReason))||(row.providerId==='builtin.status-monitor'&&row.providerReason==='STATUS_POLL_INFLIGHT'));
   const refusal={...(row.blockedPluginId?{blockedPluginId:row.blockedPluginId}:{}),...(row.providerReason?{providerId:row.providerId,providerReason:row.providerReason,providerRetryable:released&&retryProvider}:{}),...(row.targetReason?{targetReason:row.targetReason,targetRetryable:released&&retryTarget}:{}),
    // Native must abort its exact held lease, then call release(owner,leaseId)
    // and observe released before acquiring a fresh native reservation. The
    // marker is not a release receipt and never authorizes a retry by itself.
    ...(!released&&(retryProvider||retryTarget)?{retryAfterNativeAbort:true}:{})};
   return released?{ready:false,reason:'deferred-active',...refusal,error:row.privateConnectionRequested?'Private connection adoption deferred.':String(error)}:{ready:false,owner:row.owner,leaseId:row.leaseId,...refusal,...result};
  }
 }
 function compatibleConnection(row){const target=row.connection?.copy()??null;if(row.connectivityWitness)return matchingProviderConnection(row.connectivityWitness,target);return target?.nativeGrant==null;}
 function stillCurrent(row){
  const now=inspectActive();
  return same(readOwner(),row.owner)&&now.length===row.activeRows.length&&now.every((item,i)=>item.id===row.activeRows[i].id&&item.instance===row.activeRows[i].instance&&item.definition===row.activeRows[i].definition&&item.version===row.activeRows[i].version)&&(!row.connection||row.connection.verify()===true)&&compatibleConnection(row)&&row.verifiers.every(fn=>{try{return fn()===true;}catch{return false;}});
 }
 function checkpoint({owner,leaseId}={}){
  if(!matches(owner,leaseId)||!stillCurrent(held))throw Error('Main owner lease is stale.');
  if(!held.checkpoint){
   const captured=capture(true);
   if(!captured?.snapshot||typeof captured.verify!=='function'||captured.verify()!==true||!stillCurrent(held))throw Error('Main all-tab checkpoint unavailable.');
   held.checkpoint={captured,receipt:nonce()};
  }
  if(!held.checkpoint.captured.verify())throw Error('Main workspace changed.');
  return {owner:held.owner,leaseId,receipt:held.checkpoint.receipt,snapshot:JSON.parse(JSON.stringify(held.checkpoint.captured.snapshot))};
 }
 function verify({owner,leaseId,receipt}={}){
  return !!(matches(owner,leaseId)&&held.checkpoint?.receipt===receipt&&stillCurrent(held)&&held.checkpoint.captured.verify()===true);
 }
 function release({owner,leaseId}={}){
  if(!matches(owner,leaseId))return last?.leaseId===leaseId&&same(owner,last.owner)?{state:'released'}:{state:'stale'};
  return releaseSteps(held);
 }
 return Object.freeze({prepare,checkpoint,verifyCheckpoint:verify,release});
}
function bind(host){
 if(host?.isAuxiliaryWindow!==false||typeof host.registerMainHotUpdateOwner!=='function'||typeof host.readMainHotUpdateOwner!=='function'||
 typeof host.freezeMainHotUpdate!=='function'||typeof host.captureMainHotUpdateTabs!=='function')return false;
 const inspectActive=()=>definitions.filter(def=>active.has(def.manifest.id)).map(def=>({definition:def,id:def.manifest.id,version:def.manifest.version,
  activityId:def.manifest.window?.activity||def.manifest.workspace?.activity,instance:active.get(def.manifest.id).instance}));
 const controller=create({readOwner:()=>state.host===host?host.readMainHotUpdateOwner():null,inspectActive,lock:lockMainHotUpdate,
 freeze:owner=>host.freezeMainHotUpdate(owner),capture:full=>host.captureMainHotUpdateTabs(full),nonce:()=>window.crypto.randomUUID(),verifyConnection:(owner,witness)=>state.host===host&&verifySourceConnection(host,owner,witness),verifyConnectivity:(owner,provider,witness)=>state.host===host&&verifyConnectivityIdle(host,owner,provider,witness)});
 host.registerMainHotUpdateOwner(controller);return true;
}
module.exports=Object.freeze({create,bind});
