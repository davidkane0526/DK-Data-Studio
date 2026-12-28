(()=>{'use strict';
// Actual signed Windows product bridge, included only by opt-in product
// build. No simulator, test path, arbitrary network endpoint or device probe.
const T=window.__TAURI__,invoke=T?.core?.invoke;
if(!invoke)return;
const rpc=(operation,request={})=>invoke('official_main_hot_rpc',{operation,request});
const clone=v=>JSON.parse(JSON.stringify(v)),canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
const equal=(a,b)=>{try{return canonical(a)===canonical(b);}catch{return false;}};
const same=(a,b)=>!!a&&!!b&&['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'].every(key=>a[key]===b[key]);
let ownerController=null,candidateController=null,uiCallback=null,privateMarkerCallback=null,visibilityCallback=null,currentOwner=null,bootstrap=null,published=false,privateMarker=false,visibilityAuthorized=false,uiFinalized=false,uiRevealed=false,uiDelivered=false;
let sourceConnection=null,sourceAccepted=null,sourceLeaseId=null,sourceOutcome=null,connectivityWitness=null,connectivityOutcome=null;
let connectionReceipt=null,providerReceipt=null,applyRunning=false,statusQueued=null;
function dispatch(owner,callback){if(currentOwner)throw Error('Native official owner dispatch already active');currentOwner=owner;try{return callback();}finally{currentOwner=null;}}
async function getBootstrap(){
 let result;try{result=await rpc('bootstrap');}catch(error){if(String(error?.message??error)==='Official native hot update disabled')return null;throw error;}
 if(result?.privateConnectionReceipt){const {privateConnectionReceipt,privateConnectivityReceipt,...descriptor}=result;connectionReceipt=clone(privateConnectionReceipt);providerReceipt=privateConnectivityReceipt?clone(privateConnectivityReceipt):null;bootstrap=descriptor;}
 else bootstrap=result;
 if(bootstrap&&(bootstrap.publicationProtocol!=='private-ack-v1'||bootstrap.visibilityProtocol!=='durable-ui-v1')){bootstrap=null;connectionReceipt=null;providerReceipt=null;throw Error('Native main private publication protocol unavailable.');}
 return bootstrap;
}
async function supports(){
 if(!ownerController||bootstrap&&!uiDelivered||applyRunning)return false;
 try{
   const scope=ownerController.currentScope?.();if(!scope)return false;
   const q=await rpc('query');if(!q||typeof q.token!=='string'||q.version!==scope.version)return false;
   const owner=await rpc('query-bind',{token:q.token,scope});
   if(!owner||owner.projectId!==scope.projectId||owner.tabId!==scope.tabId||owner.activityId!==scope.activityId||owner.version!==scope.version||owner.pluginId!==scope.pluginId)return false;
   const result=dispatch(owner,()=>ownerController.supports(owner));
   return await rpc('query-confirm',{token:q.token,owner,support:result})===true;
 }catch{return false;}
}
const previewDiagnosticStages=new Set(['preview-entry','preview-bootstrap-invalid','preview-bootstrap-missing','preview-bootstrap-authenticated','preview-tabs-refused','preview-tabs-restored','preview-snapshot-mismatch','preview-snapshot-verified','preview-ready-refused','preview-ready-ack']);
const previewDiagnosticFields=new Set(['snapshot','activityId','activeTabId','tabCount','tabIdentity','projectId','title','projectPath','dirty','mainView','pluginState','host','artifactRevision','savedProject','dataModel','capture']);
function reportPreviewDiagnostic(stage,field){
 const label=T.window?.getCurrentWindow?.()?.label;
 if(typeof label!=='string'||!/^dkds-main-hot-preview-[a-f0-9]{48}$/.test(label)||!previewDiagnosticStages.has(stage)||
    field!==undefined&&(stage!=='preview-snapshot-mismatch'||!previewDiagnosticFields.has(field)))return false;
 return rpc('preview-diagnostic',{stage,...(field!==undefined?{field}:{})}).catch(()=>false);
}
async function reportPreview(receipt){
 if(!bootstrap||bootstrap.phase!=='preview'||!same(receipt.owner,bootstrap.owner))return false;
 return await rpc('preview-ready',{receipt})===true;
}
async function reportReady(receipt){
 if(!bootstrap||!['restore','rollback'].includes(bootstrap.phase)||!same(receipt.owner,bootstrap.owner)||!candidateController||typeof uiCallback!=='function'||typeof privateMarkerCallback!=='function'||typeof visibilityCallback!=='function')return false;
 if(await rpc('ready',{receipt})!==true)return false;
 const request={owner:bootstrap.owner,ticket:bootstrap.ticket,checkpointReceipt:bootstrap.checkpoint.receipt,...(bootstrap.phase==='rollback'?{rollbackOfTicket:bootstrap.rollbackOfTicket}:{})};
 const rollback=async()=>{
   if(bootstrap.phase==='rollback'||candidateController.rollback(request)!==true)return false;
   return await rpc('rollback',{...request,ack:true})===true;
 };
 if(candidateController.commit(request)!==true)return rollback();
 if(await rpc('commit-ack',{...request,ack:true})!==true)return false;
 if(candidateController.publish(request)!==true)return rollback();
 const providerReady=providerReceipt?candidateController.connectionProviderAcknowledgement?.():undefined;
 if(providerReceipt&&!providerReady)return false;
 if(await rpc('publish-ack',{...request,ack:true,...(providerReady?{providerReady}:{})})!==true)return false;
 // Native staged selector and provider handoff exists, but ordinary native
 // data/device admission remains denied and journal authority marker false.
 privateMarker=true;let local=false;try{local=privateMarkerCallback()===true;}catch{}finally{privateMarker=false;}
 if(!local){published=false;await rpc('ui-release-failure',request).catch(()=>{});return false;}
 let acknowledged=false;for(let attempt=0;attempt<3&&!acknowledged;attempt++){try{acknowledged=await rpc('ui-release-ack',{...request,ack:true})===true;}catch{}if(!acknowledged)await new Promise(resolve=>setTimeout(resolve,100));}
 if(!acknowledged){published=false;await rpc('ui-release-failure',request).catch(()=>{});return false;}
  published=true;
 // Keep the fixed native bundled document URL, not one-use staging nonce.
 const navigation=new URLSearchParams(location.search);if(navigation.has('dkdsMainHot'))history.replaceState(history.state,'',location.pathname+(navigation.get('dkdsNativeOwner')==='1'?'?dkdsNativeOwner=1':''));
 let previsible=false;try{previsible=uiCallback()===true;}catch{}
 if(!previsible){published=false;await rpc('ui-visible-failure',request).catch(()=>{});return false;}
 const replay=async op=>{for(let attempt=0;attempt<3;attempt++){try{if(await rpc(op,{...request,ack:true})===true)return true;}catch{}await new Promise(resolve=>setTimeout(resolve,100));}return false;};
 if(!await replay('ui-visibility-authorize')){published=false;await rpc('ui-visible-failure',request).catch(()=>{});return false;}
 visibilityAuthorized=true;
 let localVisible=false;try{localVisible=visibilityCallback()===true;}catch{}
 if(!localVisible){published=false;visibilityAuthorized=false;await rpc('ui-visible-failure',request).catch(()=>{});return false;}
 if(!await replay('ui-finalized-authorize')){published=false;visibilityAuthorized=false;return false;}
 uiFinalized=true;
 // The second exact callback finalizes the provider and ordinary startup,
 // while the main body remains inert. Native status/journal still pending.
 let finalized=false;try{finalized=visibilityCallback()===true;}catch{}
 if(!finalized){published=false;visibilityAuthorized=false;uiFinalized=false;await rpc('ui-visible-failure',request).catch(()=>{});return false;}
 if(!await replay('ui-reveal-authorize')){published=false;visibilityAuthorized=false;uiFinalized=false;return false;}
 uiRevealed=true;
 // Third exact callback now activates the provider and normal startup.
 // Native final authorization is durable, but delivery remains interrupted
 // until this success. Core body is still inert until terminal ACK.
 let delivered=false;try{delivered=visibilityCallback()===true;}catch{}
 if(!delivered){published=false;visibilityAuthorized=false;uiFinalized=false;uiRevealed=false;await rpc('ui-visible-failure',request).catch(()=>{});return false;}
 if(!await replay('ui-delivery-ack')){published=false;visibilityAuthorized=false;uiFinalized=false;uiRevealed=false;return false;}
 uiDelivered=true;
 // Fourth exact callback is pure body reveal only; no local hook replay.
 let revealed=false;try{revealed=visibilityCallback()===true;}catch{}
 if(!revealed){published=false;visibilityAuthorized=false;uiFinalized=false;uiRevealed=false;uiDelivered=false;await rpc('ui-reveal-failure',request).catch(()=>{});return false;}
 // The native publication and final UI delivery are now both complete.
 // Local-only readiness notification: no scope, device rights or MCP grant.
 window.dispatchEvent(new Event('dkds:paired-routine-mount-ready'));
 flushStatus();return true;
}
function resetSource(){sourceConnection=null;sourceAccepted=null;sourceLeaseId=null;sourceOutcome=null;connectivityWitness=null;connectivityOutcome=null;}
async function apply(token){
 if(applyRunning||typeof token!=='string'||!token)return;
 // Exact native token, no owner/session/lease yet. Clearing this finite
 // queued delivery cannot cancel an active or previously started apply.
 const cancelQueued=reason=>rpc('cancel-queued',{token,reason}).catch(()=>false);
 if(!ownerController||bootstrap&&!uiDelivered){await cancelQueued('owner-changed');return;}
 applyRunning=true;resetSource();
 let owner=null,preflight=null,lease=null,navRequested=false,phase='source',detail=null;
 const diagnostic=(p,row)=>({phase:p,...(row?.deferPhase?{deferPhase:row.deferPhase}:{}),...(row?.blockedPluginId?{blockedPluginId:row.blockedPluginId}:{}),...(row?.targetReason?{targetReason:row.targetReason}:{}),...(row?.providerReason?{providerReason:row.providerReason}:{})});
 const abort=async(reason,retry,details)=>{
   if(!owner)return;
   const result=await rpc('abort-source',{token,owner,reason,...(retry?{retry}:{}),...(details?{diagnostic:details}:{})});
   if(result!==true&&result?.released!==true)throw Error('Exact native old owner release failed.');
   sourceOutcome='abort';connectivityOutcome='abort';
   const released=dispatch(owner,()=>lease?.leaseId?ownerController.release({owner,leaseId:lease.leaseId}):preflight?.preflightId?ownerController.cancelPreflight({owner,preflightId:preflight.preflightId}):{state:'released'});
   if(released?.state!=='released')throw Error('Exact local old owner release failed.');
   if(typeof result?.retryToken==='string'&&result.retryToken)setTimeout(()=>void apply(result.retryToken),750);
 };
 try{
   const scope=ownerController.currentScope?.();if(!scope){await cancelQueued('owner-changed');return;}
   const source=await rpc('source',{token,scope});if(!source){await cancelQueued('owner-changed');return;}
   owner=source.owner;
   if(!owner||owner.projectId!==scope.projectId||owner.tabId!==scope.tabId||owner.activityId!==scope.activityId||owner.pluginId!==scope.pluginId||owner.version!==scope.version)throw Error('Native official exact source differs.');
   const session=await window.DKDSCapabilities.invoke('network.tcp.interactive','current',{});
   // Local authenticated preflight MUST happen before any native provider
   // reservation; active work between exchanges remains entirely admitted.
   phase='preflight';preflight=dispatch(owner,()=>ownerController.preflight(owner));detail=diagnostic(phase,preflight);
   if(preflight?.ready!==true||!same(preflight.owner,owner)||typeof preflight.preflightId!=='string'||!preflight.preflightId){
      const unsupported=['local-preflight-unsupported','old-target-rollback-unsupported','cooperative-lease-unsupported','target-not-active'].includes(preflight?.reason);
      const retry=!session&&!unsupported&&preflight?.state!=='reconcile-required'?{targetReason:preflight?.targetReason,targetRetryable:preflight?.targetRetryable,providerId:preflight?.providerId,providerReason:preflight?.providerReason,providerRetryable:preflight?.providerRetryable}:null;
      await abort(unsupported?'local-unsupported':'local-active',retry,detail);return;
   }
   phase='reserve';detail=null;let native;
   try{native=await rpc('reserve',{token,owner,preflightId:preflight.preflightId,...(session?{session}:{})});}
   catch{await abort('native-resources-busy');return;}
   if(native?.deferred===true){await abort('native-resources-busy');return;}
   if(!same(native?.owner,owner)||!native.connectivityWitness){await abort('native-resources-busy');return;}
   connectivityWitness=clone(native.connectivityWitness);
   if(native.connectionProof){sourceConnection=clone(native.connectionProof);sourceLeaseId=sourceConnection.leaseId;if(!sourceLeaseId)throw Error('Native exact source socket lease missing.');}
   phase='prepare';lease=dispatch(owner,()=>ownerController.prepare(owner,{preflightId:preflight.preflightId}));detail=diagnostic(phase,lease);
   if(!lease?.ready||!same(lease.owner,owner)){await abort('local-active',null,detail);return;}
   if(sourceConnection){
     if(!lease.connectionAdoption||!lease.connectivityAdoption||await rpc('source-witnesses',{token,target:lease.connectionAdoption,provider:lease.connectivityAdoption})!==true)throw Error('Native paired source witness refused.');
     sourceAccepted=clone(lease.connectionAdoption);
   }else if(lease.connectionAdoption||lease.connectivityAdoption)throw Error('Unexpected native source connection witness.');
   phase='checkpoint';detail=diagnostic(phase,null);const args={owner,leaseId:lease.leaseId},checkpoint=dispatch(owner,()=>ownerController.checkpoint(args));
   // Existing bounded transaction format; oversized actual workspace defers
   // rather than truncating raw data (streamed native checkpoint follows).
   if(new TextEncoder().encode(JSON.stringify(checkpoint.snapshot)).length>16*1024*1024){await abort('local-unsupported');return;}
   await rpc('checkpoint',{...checkpoint,token});const deadline=Date.now()+30000;
   for(;;){if(Date.now()>deadline)throw Error('Native isolated preview did not become ready.');
      if((await rpc('status',{token})).phase==='preview-ready')break;await new Promise(resolve=>setTimeout(resolve,100));}
   const proof={...args,receipt:checkpoint.receipt};
   if(dispatch(owner,()=>ownerController.verifyCheckpoint(proof))!==true)throw Error('Exact source checkpoint changed.');
   // Native one-use main document owner navigation. The old runtime is
   // never asked to stop or disconnect an instrument to admit the update.
   navRequested=true;await rpc('reload',{...proof,token,verified:true});
 }catch{
   if(owner){try{await abort(navRequested?'reconciliation':'local-active',null,detail||diagnostic(phase,null));}catch{}}
   else await cancelQueued('unknown-resource-scope');
 }finally{applyRunning=false;}
}
function sourceCurrent(scope){return sourceConnection&&currentOwner&&scope?.role==='source'&&same(scope.owner,currentOwner);}
function verifySource(scope,witness){
 if(!sourceCurrent(scope)||!witness||witness.schema!==1||!same(witness.owner,currentOwner)||witness.leaseId!==sourceLeaseId)return false;
 const g=sourceConnection.nativeGrant;
 return equal(witness.nativeGrant,g)&&witness.state?.phase==='connected'&&equal(witness.state.connection,sourceConnection.connection)&&
 equal(witness.runtimeState?.sharedSessionIds,[g.sessionId])&&(!sourceAccepted||equal(sourceAccepted,witness));
}
function targetCandidate(scope){
 const r=connectionReceipt;return !!r&&scope?.role==='candidate'&&bootstrap&&same(scope.owner,r.owner)&&same(scope.previousOwner,r.previousOwner)&&scope.ticket===r.ticket&&scope.checkpointReceipt===r.checkpointReceipt&&scope.connectionLeaseId===r.leaseId&&(scope.rollbackOfTicket??null)===(r.rollbackOfTicket??null);
}
function readConnection(scope){
 if(sourceCurrent(scope))return Object.freeze({readOldOwner:()=>sourceCurrent(scope)?clone(currentOwner):null,
   canLease:(owner,id)=>sourceCurrent(scope)&&same(owner,currentOwner)&&id===sourceConnection.nativeGrant.sessionId?clone(sourceConnection.nativeGrant):null,
   nonce:()=>sourceCurrent(scope)?sourceLeaseId:null,verifyOldWitness:w=>verifySource(scope,w),canRelease:w=>sourceOutcome==='abort'&&verifySource(scope,w),canRetire:()=>false});
 if(targetCandidate(scope))return Object.freeze({readCandidate:()=>targetCandidate(scope)?clone(connectionReceipt):null,
   isPublished:r=>targetCandidate(scope)&&published&&equal(connectionReceipt,r)});
 return null;
}
function readConnectivity(scope){
 const candidate=providerReceipt,match=()=>candidate&&scope?.role==='main-connectivity-candidate'&&bootstrap&&same(scope.owner,candidate.owner)&&same(scope.previousOwner,candidate.previousOwner)&&equal(scope.provider,candidate.provider)&&scope.ticket===candidate.ticket&&scope.checkpointReceipt===candidate.checkpointReceipt&&scope.connectionLeaseId===candidate.connectionLeaseId&&scope.connectivityLeaseId===candidate.leaseId&&(scope.rollbackOfTicket??null)===(candidate.rollbackOfTicket??null);
 if(match())return Object.freeze({readCandidate:()=>match()?clone(candidate):null,verifyCandidate:r=>!!match()&&equal(candidate,r),isPrivatePublicationAuthorized:r=>!!match()&&privateMarker&&equal(candidate,r),isVisibilityAuthorized:r=>!!match()&&visibilityAuthorized&&equal(candidate,r),isFinalizationAuthorized:r=>!!match()&&visibilityAuthorized&&uiFinalized&&equal(candidate,r),isPublished:r=>!!match()&&published&&uiRevealed&&equal(candidate,r)});
 const w=connectivityWitness,current=()=>w&&currentOwner&&scope?.role==='main-connectivity'&&same(scope.owner,currentOwner)&&same(w.owner,currentOwner)&&equal(scope.provider,w.provider);
 if(!current())return null;
 return Object.freeze({readIdle:()=>current()?clone(w):null,verifyIdle:r=>!!current()&&equal(w,r),canRelease:r=>connectivityOutcome==='abort'&&!!current()&&equal(w,r),canRetire:()=>false});
}
function flushStatus(){
 if(!statusQueued||bootstrap&&!uiDelivered)return;
 const payload=statusQueued;statusQueued=null;
 queueMicrotask(()=>window.DKDSPlugins?.events?.emit?.('plugin:official-hot-status',payload));
}
const host=Object.freeze({
 officialProduct:true,acceptNativeStatus(p){if(!p||typeof p.version!=='string'||typeof p.state!=='string'||T.window?.getCurrentWindow?.()?.label!=='main')return;statusQueued={version:p.version,state:p.state};flushStatus();},acceptNativeApply:token=>{setTimeout(()=>void apply(token),0);},getMainHotUpdateBootstrap:getBootstrap,currentMainHotUpdateCandidate:()=>bootstrap,currentMainHotUpdateOwner:()=>currentOwner,
 configureMainHotUpdateOwner(c){if(ownerController)throw Error('Native main owner already configured.');ownerController=c;},
 configureMainHotUpdateCandidate(c,onPublished,onPrivateMarker,onVisibility){if(candidateController||!bootstrap)throw Error('Native main candidate scope unavailable.');candidateController=c;uiCallback=onPublished;privateMarkerCallback=onPrivateMarker;visibilityCallback=onVisibility;},
 isMainHotUpdatePrivateMarker:()=>privateMarker,isMainHotUpdatePublished:()=>published,isMainHotUpdateVisibilityAuthorized:()=>visibilityAuthorized,isMainHotUpdateUiFinalized:()=>uiFinalized,isMainHotUpdateUiRevealed:()=>uiRevealed,isMainHotUpdateUiDelivered:()=>uiDelivered,reportMainHotUpdateDiagnostic:reportPreviewDiagnostic,reportMainHotUpdatePreviewReady:reportPreview,reportMainHotUpdateReady:reportReady,
 readMainHotUpdateConnectionReceipt:readConnection,readMainHotUpdateConnectivityReceipt:readConnectivity,
 signedCapability:supports,
 readStagedOfficialCatalog(){if(!bootstrap||!['restore','rollback'].includes(bootstrap.phase)||published)throw Error('Native staged official catalog unavailable.');return rpc('catalog',{owner:bootstrap.owner});},
 readStagedExternalCatalog(){if(!bootstrap||!['restore','rollback'].includes(bootstrap.phase)||published)throw Error('Native staged external catalog unavailable.');return rpc('external-catalog',{owner:bootstrap.owner});}
});
window.DKDSTauriMainHotUpdateHost=host;
})(); 
