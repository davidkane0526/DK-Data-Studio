'use strict';
const {state,active,definitions,registries}=require('./context');
const {lockMainHotUpdate}=require('./lifecycle');
const {isSuperEligibleDefinition}=require('./bootstrap');
const {sourceLease,verifySourceConnection,verifyConnectivityIdle,matchingProviderConnection,validateConnectivityAdoption}=require('./hot-update-connection');
const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const providerReasons=new Set(['local-admission-held-or-staged','local-operations-in-flight','local-callbacks-pending','provider-owner-invalid','native-receipt-unavailable','native-idle-witness-invalid','local-state-unavailable','local-interactive-lease-refused','local-interactive-session-unavailable','local-post-lease-verification-refused','local-auxiliary-context','local-settings-visible','local-chat-visible','local-settings-draft','local-ai-task-active','local-mcp-active','local-ai-completion-pending','local-chat-draft-or-private-turn','local-tcp-session-or-draft','local-smb-task-or-draft','local-document-task-or-draft']);
// Only the official DKTS target's bounded refusal codes are forwarded.
// Do not forward plugin-provided text, draft/measurement contents or identifiers.
const targetReasons=new Set(['OWNER_SCOPE','RECOVERY_UNAVAILABLE','RECOVERY_FAILED','RECOVERY_LOADING','RECOVERY_PENDING_OTHER_PROJECT','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','UNARCHIVED_RUN','AI_SESSION','EDITOR_TRANSACTION','UNDO_HISTORY','INSTRUMENT_UI_BUSY','DIRTY_DRAFT','FOCUSED_EDIT','RUNTIME_BUSY']);
// Public diagnostic IDs only for the audited built-in owners and official
// target. Never reflect arbitrary extension IDs, raw values or error details.
const diagnosticOwners=new Set(['com.dkts.keithley-4200','builtin.connectivity-center','builtin.status-monitor','builtin.data-center','builtin.workspace-safeguards','builtin.shell-navigation','builtin.scientific-data-contracts','com.dkds.theme.aurora-pop','com.dkds.theme.liquid-glass','builtin.flexible-import','builtin.pulse-import','builtin.resonance-detector-robust','builtin.standard-transport-algorithms','builtin.resonance-workbench','builtin.ter-analysis','builtin.pulse-analysis','com.dkds.tools.pulse-sampler','com.dkds.transfer-vth-lab']);
const transientProviderReasons=new Set(['local-operations-in-flight','local-callbacks-pending']);
const transientTargetReasons=new Set(['RECOVERY_LOADING','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','INSTRUMENT_UI_BUSY','RUNTIME_BUSY']);
const scopeKeys=['pluginId','version','projectId','tabId','activityId'];
const validScope=o=>!!o&&scopeKeys.every(k=>typeof o[k]==='string'&&o[k]);
const sameScope=(scope,owner)=>validScope(scope)&&validScope(owner)&&scopeKeys.every(k=>scope[k]===owner[k]);
const valid=o=>!!o&&keys.every(k=>typeof o[k]==='string'&&o[k]);
const same=(a,b)=>valid(a)&&valid(b)&&keys.every(k=>a[k]===b[k]);
const sync=v=>{if(v&&typeof v.then==='function')throw Error('Main hot update requires a synchronous lease.');return v;};
// Whole main renderer is the unit being replaced. All active executables
// must cooperate; an unrelated running plugin may not be stopped to update
// the target. Unsupported runtimes defer rather than close the main window.
function create({readOwner,readScope,inspectActive,lock,freeze,capture,nonce,verifyConnection,verifyConnectivity}){
 let held=null,last=null;
 function currentScope(){try{const value=readScope?.();return validScope(value)?Object.freeze(Object.fromEntries(scopeKeys.map(k=>[k,value[k]]))):null;}catch{return null;}}
 const scopeCurrent=owner=>typeof readScope!=='function'||sameScope(currentScope(),owner);
 const matches=(owner,leaseId)=>typeof leaseId==='string'&&!!leaseId&&held&&held.phase!=='preflight'&&same(owner,held.owner)&&held.leaseId===leaseId;
 const preflightMatches=(owner,preflightId)=>typeof preflightId==='string'&&!!preflightId&&held?.phase==='preflight'&&same(owner,held.owner)&&held.preflightId===preflightId;
 const safeVerify=fn=>{try{return sync(fn())===true;}catch{return false;}};
 const requestFor=(row,runtime)=>Object.freeze({...row.owner,pluginId:runtime.id,version:runtime.version,activityId:runtime.activityId||row.owner.activityId});
 const officialTarget=(row,runtime)=>runtime.id===row.owner.pluginId&&runtime.id==='com.dkts.keithley-4200';
 const targetFor=(owner,rows)=>rows.find(item=>item.id===owner.pluginId&&item.version===owner.version);
 const supportsRollback=target=>['hotUpdateReady','commitHotUpdate','publishHotUpdate','rollbackHotUpdate'].every(key=>typeof target.instance?.[key]==='function');
 // Capability is a private pure query, not an idle/activation receipt.
 // Native authenticates the exact current document/owner before dispatch
 // and separately verifies signed package/transport eligibility. Reading
 // this result must not invoke a plugin hook or reserve a device.
 function supports(owner){
  const no=reason=>({supported:false,reason});
  try{
   if(!same(readOwner(),owner)||!sameScope(currentScope(),owner))return no('main-owner-not-current');
   const rows=inspectActive(),target=targetFor(owner,rows);
   if(!target||target.activityId!==owner.activityId||rows.filter(item=>item.id===owner.pluginId).length!==1)return no('target-not-active');
   if(!supportsRollback(target))return no('old-target-rollback-unsupported');
   const providers=rows.filter(item=>item.id==='builtin.connectivity-center'),provider=providers[0];
   if(providers.length!==1||typeof target.instance?.prepareMainHotUpdatePreflight!=='function'||typeof provider.instance?.prepareMainHotUpdatePreflight!=='function')return no('local-preflight-unsupported');
   if(new Set(rows.map(item=>item.id)).size!==rows.length||rows.some(runtime=>typeof normalHook({owner},runtime)!=='function'))return no('cooperative-lease-unsupported');
   if(!same(readOwner(),owner))return no('main-owner-not-current');
   return {supported:true};
  }catch{return no('main-support-unavailable');}
 }
 function createRow(owner,activeRows,phase){
  return {owner:Object.freeze({...owner}),phase,leaseId:phase==='preflight'?null:nonce(),preflightId:phase==='preflight'?nonce():null,activeRows,releases:[],slots:new Map(),checkpoint:null,connection:null,privateConnectionRequested:false,verifiers:[],connectivityWitness:null,connectivityAdoption:null,providerReason:null,providerId:null,targetReason:null,blockedPluginId:null,deferPhase:null};
 }
 function releaseSteps(row){
  while(row.releases.length){
   try{if(sync(row.releases.at(-1)())===false)throw Error('Main lease release refused.');row.releases.pop();}
   catch(error){return {state:'reconcile-required',error:row.privateConnectionRequested?'Private connection release requires reconciliation.':String(error)};}
  }
  last={owner:row.owner,leaseId:row.leaseId,preflightId:row.phase==='preflight'?row.preflightId:null};held=null;return {state:'released'};
 }
 function acquireGlobal(row){
  row.deferPhase='global-lock';row.blockedPluginId=null;
  const unlock=lock();if(typeof unlock!=='function')return false;
  // Put global gate last in LIFO release, even when local preflight leases
  // were acquired first. A failed provider release keeps the renderer held.
  row.releases.unshift(unlock);
  row.deferPhase='global-freeze';
  const releaseUi=sync(freeze(row.owner));if(typeof releaseUi!=='function')throw Error('Main UI cannot be frozen.');
  row.releases.splice(1,0,()=>{releaseUi();});return true;
 }
 function refused(row,runtime,lease){
  const official=officialTarget(row,runtime);
  row.blockedPluginId=diagnosticOwners.has(runtime.id)?runtime.id:null;
  if(lease?.ready===false){
   if(runtime.id==='builtin.connectivity-center'&&providerReasons.has(lease.reason)){row.providerId=runtime.id;row.providerReason=lease.reason;}
   if(runtime.id==='builtin.status-monitor'&&lease.reason==='STATUS_POLL_INFLIGHT'){row.providerId=runtime.id;row.providerReason=lease.reason;}
   if(official&&targetReasons.has(lease.reason))row.targetReason=lease.reason;
  }
  throw Error('Main plugin is busy: '+runtime.id+(row.providerReason?' ('+row.providerReason+')':''));
 }
 function callHook(row,runtime,hook,args){
  try{return sync(hook.apply(runtime.instance,args));}
  catch(error){if(officialTarget(row,runtime))throw Error('DKTS cooperative lease failed.');throw error;}
 }
 function releaseSlot(row,runtime,lease){
  const slot={lease,release:lease.release};
  row.releases.push(()=>{try{return slot.release.call(slot.lease);}catch(error){if(officialTarget(row,runtime))throw Error('DKTS cooperative lease release failed.');throw error;}});
  row.slots.set(runtime.id,slot);return slot;
 }
 function accepted(lease,request){return lease?.ready===true&&same(lease.owner,request)&&typeof lease.release==='function';}
 function normalHook(row,runtime){return runtime.instance?.prepareMainHotUpdate||(runtime.id===row.owner.pluginId?runtime.instance?.prepareHotUpdate:null);}
 function acceptNativeLease(row,runtime,request,lease){
  if(lease?.connectionAdoption!=null){row.privateConnectionRequested=true;if(runtime.id!==row.owner.pluginId||row.connection)throw Error('Private connection scope is not the target owner.');row.connection=sourceLease(lease,row.owner,verifyConnection);}
  if(!accepted(lease,request))refused(row,runtime,lease);
  if(runtime.id==='builtin.connectivity-center'){
   const provider={pluginId:runtime.id,version:runtime.version},witness=lease.connectivityWitness;
   if(!witness||typeof lease.verify!=='function'||typeof verifyConnectivity!=='function'||sync(verifyConnectivity(row.owner,provider,witness))!==true)throw Error('Main connectivity native idle receipt is unavailable.');
   const retained=JSON.parse(JSON.stringify(witness));row.connectivityWitness=retained;
   if(!validateConnectivityAdoption(retained,lease.connectivityAdoption??null,request))throw Error('Main connectivity local session proof is unavailable.');
   if(lease.connectivityAdoption!=null)row.connectivityAdoption=JSON.parse(JSON.stringify(lease.connectivityAdoption));
   row.verifiers.push(()=>sync(lease.verify())===true&&sync(verifyConnectivity(row.owner,provider,retained))===true&&validateConnectivityAdoption(retained,lease.connectivityAdoption??null,request));
  }else if(typeof lease.verify==='function'&&!lease.connectionAdoption)row.verifiers.push(()=>sync(lease.verify())===true);
 }
 function refusal(row,result,error,{nativeReserved=false}={}){
  const released=result.state==='released',noPrivateConnection=!nativeReserved&&!row.privateConnectionRequested&&!row.connectivityWitness?.counts?.tcpSessions;
  const retryTarget=noPrivateConnection&&transientTargetReasons.has(row.targetReason);
  const retryProvider=noPrivateConnection&&((row.providerId==='builtin.connectivity-center'&&transientProviderReasons.has(row.providerReason))||(row.providerId==='builtin.status-monitor'&&row.providerReason==='STATUS_POLL_INFLIGHT'));
  const fields={...(row.deferPhase?{deferPhase:row.deferPhase}:{}),...(row.blockedPluginId?{blockedPluginId:row.blockedPluginId}:{}),...(row.providerReason?{providerId:row.providerId,providerReason:row.providerReason,providerRetryable:released&&retryProvider}:{}),...(row.targetReason?{targetReason:row.targetReason,targetRetryable:released&&retryTarget}:{}),
   ...(!released&&(retryProvider||retryTarget)&&row.phase!=='preflight'?{retryAfterNativeAbort:true}:{})};
  const message=row.privateConnectionRequested?'Private connection adoption deferred.':String(error);
  return released?{ready:false,reason:'deferred-active',...fields,error:message}:{ready:false,owner:row.owner,...(row.phase==='preflight'?{preflightId:row.preflightId}:{leaseId:row.leaseId}),...fields,...result};
 }
 function currentRows(row){
  const now=inspectActive();
  return same(readOwner(),row.owner)&&scopeCurrent(row.owner)&&now.length===row.activeRows.length&&now.every((item,i)=>item.id===row.activeRows[i].id&&item.instance===row.activeRows[i].instance&&item.definition===row.activeRows[i].definition&&item.version===row.activeRows[i].version);
 }
 function preflightCurrent(row){
  row.deferPhase='scope-recheck';row.blockedPluginId=null;
  if(!currentRows(row))return false;
  row.deferPhase='local-lease-recheck';
  for(const runtime of row.activeRows){
   const slot=row.slots.get(runtime.id);
   if(!slot||slot.twoPhase&&typeof slot.lease.verify!=='function'||slot.lease.verify&&!safeVerify(()=>slot.lease.verify())){
    row.blockedPluginId=diagnosticOwners.has(runtime.id)?runtime.id:null;return false;
   }
  }
  return true;
 }
 // Local synchronous start inhibition only. The target is checked FIRST,
 // before any global project gate or provider admission is closed. An active
 // acquisition between native exchanges therefore sees neither denied TCP
 // nor denied artifact writes. No native receipt or socket operation here.
 function preflight(owner){
  if(held||!same(readOwner(),owner)||!scopeCurrent(owner))return {ready:false,reason:'main-owner-not-current'};
  const rows=inspectActive(),target=targetFor(owner,rows);
  if(!target)return {ready:false,reason:'target-not-active'};
  if(!supportsRollback(target))return {ready:false,reason:'old-target-rollback-unsupported'};
  const connectivity=rows.find(item=>item.id==='builtin.connectivity-center');
  if(!connectivity||typeof target.instance?.prepareMainHotUpdatePreflight!=='function'||typeof connectivity.instance?.prepareMainHotUpdatePreflight!=='function')return {ready:false,reason:'local-preflight-unsupported'};
  const row=held=createRow(owner,rows,'preflight');
  try{
   for(const runtime of [target,...rows.filter(item=>item!==target)]){
    const request=requestFor(row,runtime),twoPhase=runtime===target||runtime===connectivity;
    row.deferPhase=runtime===target?'target-preflight':runtime===connectivity?'connectivity-preflight':'plugin-preflight';
    row.blockedPluginId=diagnosticOwners.has(runtime.id)?runtime.id:null;
    const hook=twoPhase?runtime.instance.prepareMainHotUpdatePreflight:normalHook(row,runtime);
    if(typeof hook!=='function')throw Error('Main plugin lacks cooperative preflight: '+runtime.id);
    const lease=callHook(row,runtime,hook,twoPhase?[request,{targetOwner:row.owner}]:[request]);
    let slot;if(typeof lease?.release==='function')slot=releaseSlot(row,runtime,lease);
    if(!accepted(lease,request)||lease?.connectionAdoption!=null||lease?.connectivityWitness!=null||lease?.connectivityAdoption!=null||
       (twoPhase&&(typeof lease.preflightId!=='string'||!lease.preflightId||lease.preflightId.length>128||typeof lease.verify!=='function')))refused(row,runtime,lease);
    slot.twoPhase=twoPhase;slot.request=request;
    if(typeof lease.verify==='function'&&!safeVerify(()=>lease.verify()))refused(row,runtime,lease);
   }
   if(!preflightCurrent(row))throw Error('Main local preflight changed.');
   if(!acquireGlobal(row))throw Error('Main lifecycle is busy.');
   if(!preflightCurrent(row))throw Error('Main local preflight changed after freeze.');
   return {ready:true,owner:row.owner,preflightId:row.preflightId};
  }catch(error){return refusal(row,releaseSteps(row),error);}
 }
 function cancelPreflight({owner,preflightId}={}){
  if(!preflightMatches(owner,preflightId))return typeof preflightId==='string'&&!!preflightId&&last?.preflightId===preflightId&&same(owner,last.owner)?{state:'released'}:{state:'stale'};
  return releaseSteps(held);
 }
 function finishPrepared(row){
  row.deferPhase='source-recheck';row.blockedPluginId=null;
  if(!stillCurrent(row))throw Error('Main owner changed.');
  row.phase='prepared';
  return {ready:true,owner:row.owner,leaseId:row.leaseId,...(row.connection?{connectionAdoption:row.connection.copy()}:{}),...(row.connectivityAdoption?{connectivityAdoption:JSON.parse(JSON.stringify(row.connectivityAdoption))}:{})};
 }
 function upgrade(owner,preflightId){
  if(!preflightMatches(owner,preflightId)||!same(readOwner(),owner)||!scopeCurrent(owner))return {ready:false,reason:'main-preflight-not-current'};
  const row=held;row.phase='upgrading';row.leaseId=nonce();
  // Native reservation already exists. Do NOT release any local gate on
  // upgrade failure: native must abort first, then release this exact lease.
  try{
   if(!preflightCurrent(row))throw Error('Main local preflight proof changed.');
   for(const runtime of row.activeRows){
    const slot=row.slots.get(runtime.id),request=slot.request,original=slot.lease;
    row.deferPhase='native-upgrade';row.blockedPluginId=diagnosticOwners.has(runtime.id)?runtime.id:null;
    if(!slot.twoPhase){acceptNativeLease(row,runtime,request,original);continue;}
    const hook=normalHook(row,runtime);if(typeof hook!=='function')throw Error('Main native upgrade hook missing.');
    const lease=callHook(row,runtime,hook,[request,original.preflightId]);
    if(lease?.preflightId===original.preflightId&&typeof lease.release==='function'){
     // A matching ID means the provider consumed the preflight lease, even
     // when post-acquire validation refuses. Keep its exact abort callback.
     slot.lease=lease;slot.release=lease.release;
    }else if(lease?.ready===true){throw Error('Main native preflight upgrade did not consume the exact lease.');}
    if(!accepted(lease,request)||slot.lease!==lease)refused(row,runtime,lease);
    acceptNativeLease(row,runtime,request,lease);
   }
   return finishPrepared(row);
  }catch(error){return refusal(row,{state:'reconcile-required',error:'Main native reservation requires abort before release.'},error,{nativeReserved:true});}
 }
 function prepare(owner,options){
  if(options?.preflightId!==undefined)return upgrade(owner,options.preflightId);
  if(held||!same(readOwner(),owner)||!scopeCurrent(owner))return {ready:false,reason:'main-owner-not-current'};
  const rows=inspectActive(),target=targetFor(owner,rows);
  if(!target)return {ready:false,reason:'target-not-active'};
  if(!supportsRollback(target))return {ready:false,reason:'old-target-rollback-unsupported'};
  // Existing offline path. Native connected hosts must use preflight before
  // granting or pausing any instrument socket.
  const row=held=createRow(owner,rows,'upgrading');
  try{
   if(!acquireGlobal(row)){releaseSteps(row);return {ready:false,reason:'main-lifecycle-busy'};}
   for(const runtime of rows){
    const request=requestFor(row,runtime),hook=normalHook(row,runtime);
    row.deferPhase='native-upgrade';row.blockedPluginId=diagnosticOwners.has(runtime.id)?runtime.id:null;
    if(typeof hook!=='function')throw Error('Main plugin lacks cooperative lease: '+runtime.id);
    const lease=callHook(row,runtime,hook,[request]);
    if(typeof lease?.release==='function')releaseSlot(row,runtime,lease);
    acceptNativeLease(row,runtime,request,lease);
   }
   return finishPrepared(row);
  }catch(error){return refusal(row,releaseSteps(row),error);}
 }
 function compatibleConnection(row){const target=row.connection?.copy()??null;if(row.connectivityWitness)return matchingProviderConnection(row.connectivityWitness,target);return target?.nativeGrant==null;}
 function stillCurrent(row){
  return currentRows(row)&&(!row.connection||row.connection.verify()===true)&&compatibleConnection(row)&&row.verifiers.every(safeVerify);
 }
 function checkpoint({owner,leaseId}={}){
  if(!matches(owner,leaseId)||held.phase!=='prepared'||!stillCurrent(held))throw Error('Main owner lease is stale.');
  if(!held.checkpoint){
   const captured=capture(true);
   if(!captured?.snapshot||typeof captured.verify!=='function'||captured.verify()!==true||!stillCurrent(held))throw Error('Main all-tab checkpoint unavailable.');
   held.checkpoint={captured,receipt:nonce()};
  }
  if(!held.checkpoint.captured.verify())throw Error('Main workspace changed.');
  return {owner:held.owner,leaseId,receipt:held.checkpoint.receipt,snapshot:JSON.parse(JSON.stringify(held.checkpoint.captured.snapshot))};
 }
 function verify({owner,leaseId,receipt}={}){
  return !!(matches(owner,leaseId)&&held.phase==='prepared'&&held.checkpoint?.receipt===receipt&&stillCurrent(held)&&held.checkpoint.captured.verify()===true);
 }
 function release({owner,leaseId}={}){
  if(!matches(owner,leaseId))return typeof leaseId==='string'&&!!leaseId&&last?.leaseId===leaseId&&same(owner,last.owner)?{state:'released'}:{state:'stale'};
  return releaseSteps(held);
 }
 return Object.freeze({currentScope,supports,preflight,cancelPreflight,prepare,checkpoint,verifyCheckpoint:verify,release});
}
// The app supplies only its actual mounted tab identity. Kernel independently
// resolves the active SUPER definition/activity from live registries. This is
// private to the controller wired to a native-authenticated document query;
// it grants no IPC capability, reserves no resource and never returns data.
function readKernelScope(host){
 if(state.host!==host||host.isAuxiliaryWindow!==false||host.hotUpdateStaged?.()===true)return null;
 const tab=host.readMainHotUpdateScope?.(),pluginId=state.superPluginId,activityId=state.activeActivityId;
 if(!tab||!pluginId||!activityId)return null;
 const rows=definitions.filter(row=>row.manifest.id===pluginId),runtime=active.get(pluginId);
 if(rows.length!==1||!runtime?.instance||runtime.manifest!==rows[0].manifest||!isSuperEligibleDefinition(rows[0]))return null;
 const contracts=[...(registries.get('ui.topWorkspaces')?.values()||[])].filter(row=>row.pluginId===pluginId),activities=[...(registries.get('ui.activities')?.values()||[])].filter(row=>row.value?.id===activityId);
 const manifest=rows[0].manifest;
 if(contracts.length!==1||contracts[0].value?.activity!==activityId||activities.length!==1||activities[0].pluginId!==pluginId||
    (manifest.window?.activity||manifest.workspace?.activity)!==activityId)return null;
 const scope={pluginId,version:manifest.version,projectId:tab.projectId,tabId:tab.tabId,activityId};
 return validScope(scope)?scope:null;
}
function bind(host){
 if(host?.isAuxiliaryWindow!==false||typeof host.registerMainHotUpdateOwner!=='function'||typeof host.readMainHotUpdateOwner!=='function'||
 typeof host.freezeMainHotUpdate!=='function'||typeof host.captureMainHotUpdateTabs!=='function')return false;
 const inspectActive=()=>definitions.filter(def=>active.has(def.manifest.id)).map(def=>({definition:def,id:def.manifest.id,version:def.manifest.version,
  activityId:def.manifest.window?.activity||def.manifest.workspace?.activity,instance:active.get(def.manifest.id).instance}));
 const controller=create({readOwner:()=>state.host===host?host.readMainHotUpdateOwner():null,...(typeof host.readMainHotUpdateScope==='function'?{readScope:()=>readKernelScope(host)}:{}),inspectActive,lock:lockMainHotUpdate,
 freeze:owner=>host.freezeMainHotUpdate(owner),capture:full=>host.captureMainHotUpdateTabs(full),nonce:()=>window.crypto.randomUUID(),verifyConnection:(owner,witness)=>state.host===host&&verifySourceConnection(host,owner,witness),verifyConnectivity:(owner,provider,witness)=>state.host===host&&verifyConnectivityIdle(host,owner,provider,witness)});
 host.registerMainHotUpdateOwner(controller);return true;
}
module.exports=Object.freeze({create,bind});
