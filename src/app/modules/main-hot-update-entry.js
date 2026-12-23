'use strict';
const {state}=require('./context');
const {restoreMainHotUpdateTabs,readRestoredMainHotUpdateSnapshot,readRestoredMainHotUpdateFailure,enableNativeOwnerProjection}=require('./project-tabs-history');
const ownerKeys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const same=(a,b)=>!!a&&!!b&&ownerKeys.every(k=>typeof a[k]==='string'&&a[k]&&a[k]===b[k]);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const previewFields=new Set(['snapshot','activityId','activeTabId','tabCount','tabIdentity','projectId','title','projectPath','dirty','mainView','pluginState','host','artifactRevision','savedProject','dataModel','capture']);
function previewDiagnostic(bridge,stage,field){
 // A diagnostic is never an acknowledgement or an authority grant. Native
 // authenticates the isolated preview document and accepts only fixed enums.
 try{const result=bridge?.reportMainHotUpdateDiagnostic?.(stage,previewFields.has(field)?field:undefined);if(result&&typeof result.catch==='function')void result.catch(()=>{});}catch{}
}
async function begin(){
 const bridge=window.DKDSTauriMainHotUpdateHost||window.electronAPI;
 if(typeof bridge?.getMainHotUpdateBootstrap!=='function')return null;
 previewDiagnostic(bridge,'preview-entry');
 let authenticated;
 try{authenticated=await bridge.getMainHotUpdateBootstrap();}catch(error){previewDiagnostic(bridge,'preview-bootstrap-invalid');throw error;}
 if(authenticated==null){previewDiagnostic(bridge,'preview-bootstrap-missing');return null;}
 // The bridge recognizes preview identity natively; an ordinary main call
 // cannot manufacture a preview diagnostic simply by supplying a stage.
 let diagnosticStage='preview-bootstrap-invalid';
 try{
 const descriptor=JSON.parse(JSON.stringify(authenticated));
 const privateProtocol=descriptor.publicationProtocol==='private-ack-v1',visibilityProtocol=descriptor.visibilityProtocol==='durable-ui-v1';
 if(descriptor.publicationProtocol!==undefined&&!privateProtocol||descriptor.visibilityProtocol!==undefined&&(!visibilityProtocol||!privateProtocol))throw Error('Main hot-update publication protocol invalid.');
 if(descriptor.kind!=='main-workspace'||!['preview','restore','rollback'].includes(descriptor.phase)||typeof descriptor.ticket!=='string'||!descriptor.ticket||
 !same(descriptor.previousOwner,descriptor.checkpoint?.owner)||!digest(descriptor.checkpoint?.digest)||!digest(descriptor.pending?.packageDigest)||
 descriptor.owner?.version!==descriptor.pending.version||descriptor.owner?.documentGeneration===descriptor.previousOwner?.documentGeneration||
 (descriptor.phase==='rollback'?(descriptor.owner.version!==descriptor.previousOwner.version||typeof descriptor.rollbackOfTicket!=='string'||!descriptor.rollbackOfTicket||descriptor.rollbackOfTicket===descriptor.ticket||descriptor.checkpoint.oldPackageDigest!==descriptor.pending.packageDigest):descriptor.owner.version===descriptor.previousOwner.version))throw Error('Main hot-update authenticated bootstrap invalid.');
 const snapshot=descriptor.checkpoint.snapshot,activeTab=snapshot?.tabs?.find(row=>row.id===snapshot.activeTabId);
 if(!activeTab||activeTab.projectId!==descriptor.owner.projectId||activeTab.id!==descriptor.owner.tabId||snapshot.activityId!==descriptor.owner.activityId)throw Error('Main hot-update active tab mismatch.');
 const authorized=()=>{
  const current=bridge.currentMainHotUpdateCandidate?.();
  return current?.ticket===descriptor.ticket&&current.phase===descriptor.phase&&current.publicationProtocol===descriptor.publicationProtocol&&current.visibilityProtocol===descriptor.visibilityProtocol&&current.rollbackOfTicket===descriptor.rollbackOfTicket&&same(current.owner,descriptor.owner)&&same(current.previousOwner,descriptor.previousOwner)&&current.pending?.packageDigest===descriptor.pending.packageDigest&&current.checkpoint?.digest===descriptor.checkpoint.digest&&current.checkpoint?.oldPackageDigest===descriptor.checkpoint.oldPackageDigest&&current.checkpoint?.receipt===descriptor.checkpoint.receipt&&current.checkpoint?.leaseId===descriptor.checkpoint.leaseId&&current.connectionLeaseId===descriptor.connectionLeaseId&&current.connectivityLeaseId===descriptor.connectivityLeaseId;
 };
 if(!authorized())throw Error('Main hot-update native document not authenticated.');
 if(descriptor.phase==='preview')previewDiagnostic(bridge,'preview-bootstrap-authenticated');
 diagnosticStage='preview-tabs-refused';
 // Classify only the authenticated product route; this grants nothing on the
 // dual-query candidate. The projection itself requires the exact base URL
 // and the native one-use key after terminal delivery.
 const nativeOwnerProjectionExpected=visibilityProtocol&&bridge===window.DKDSTauriMainHotUpdateHost&&(()=>{try{const url=new URL(window.location?.href);return url.origin==='http://tauri.localhost'&&url.pathname==='/src/index.html'&&url.searchParams.getAll('dkdsNativeOwner').length===1&&url.searchParams.get('dkdsNativeOwner')==='1';}catch{return false;}})();
 document.body.inert=true;state.mainHotUpdateStaged=true;
 if(!restoreMainHotUpdateTabs(snapshot,authorized))throw Error('Main hot-update snapshot restore refused.');
 const basicReceipt={ticket:descriptor.ticket,owner:descriptor.owner,checkpointReceipt:descriptor.checkpoint.receipt,workspaceDigest:descriptor.checkpoint.digest,packageDigest:descriptor.pending.packageDigest};
 if(descriptor.phase==='preview'){
  previewDiagnostic(bridge,'preview-tabs-restored');
  diagnosticStage='preview-snapshot-mismatch';
  const restored=readRestoredMainHotUpdateSnapshot(true);
  if(!restored){previewDiagnostic(bridge,diagnosticStage,readRestoredMainHotUpdateFailure?.());diagnosticStage=null;throw Error('Main hot-update preview checkpoint not acknowledged.');}
  previewDiagnostic(bridge,'preview-snapshot-verified');
  diagnosticStage='preview-ready-refused';
  if(await bridge.reportMainHotUpdatePreviewReady?.({...basicReceipt,snapshot:restored})!==true)throw Error('Main hot-update preview checkpoint not acknowledged.');
  previewDiagnostic(bridge,'preview-ready-ack');
  return Object.freeze({preview:true});
 }
 diagnosticStage=null;
 if(typeof bridge.configureMainHotUpdateCandidate!=='function'||typeof bridge.reportMainHotUpdateReady!=='function'||typeof bridge.isMainHotUpdatePublished!=='function'||privateProtocol&&typeof bridge.isMainHotUpdatePrivateMarker!=='function'||visibilityProtocol&&['isMainHotUpdateVisibilityAuthorized','isMainHotUpdateUiFinalized','isMainHotUpdateUiRevealed','isMainHotUpdateUiDelivered'].some(key=>typeof bridge[key]!=='function'))throw Error('Main hot-update publication transport unavailable.');
 let controller=null,localApproved=false,nativeReleased=false,nativeEverPublished=false,after=null,afterFailed=false,privateCallActive=false,privatePrepared=false,visibilityCallActive=false,visibilityFinalizationCallActive=false,visibilityPrepared=false,visibilityFinalized=false,deliverySucceeded=false,authorityRevoked=false,lanProjectionEnabled=false;
 const nativePublished=()=>{try{return authorized()&&bridge.isMainHotUpdatePublished()===true;}catch{return false;}};
 const nativePrivateMarker=()=>{try{return privateProtocol&&authorized()&&!nativePublished()&&bridge.isMainHotUpdatePrivateMarker()===true;}catch{return false;}};
 const visibilityMarkersConsistent=()=>{try{if(!visibilityProtocol||!authorized())return false;const visible=bridge.isMainHotUpdateVisibilityAuthorized()===true,finalized=bridge.isMainHotUpdateUiFinalized()===true,reveal=bridge.isMainHotUpdateUiRevealed()===true,delivered=bridge.isMainHotUpdateUiDelivered()===true;return (!finalized||visible)&&(!reveal||finalized)&&(!delivered||reveal);}catch{return false;}};
 const nativeVisibility=()=>{try{return visibilityProtocol&&nativePublished()&&bridge.isMainHotUpdateVisibilityAuthorized()===true;}catch{return false;}};
 const nativeFinalization=()=>{try{return nativeVisibility()&&bridge.isMainHotUpdateUiFinalized()===true;}catch{return false;}};
 const nativeReveal=()=>{try{return nativeFinalization()&&bridge.isMainHotUpdateUiRevealed()===true;}catch{return false;}};
 const nativeDelivered=()=>{try{return nativeReveal()&&bridge.isMainHotUpdateUiDelivered()===true;}catch{return false;}};
 const nativeLive=()=>visibilityProtocol?nativeReveal():nativePublished();
 const staged=()=>{if(nativeReleased&&!nativeLive()){document.body.inert=true;nativeReleased=false;authorityRevoked=true;}const value=!controller||controller.staged()!==false||!localApproved||!nativeReleased||!nativeLive()||authorityRevoked;state.mainHotUpdateStaged=value;return value;};
 const assertWritable=()=>{if(staged())throw Error('Main candidate is not the published owner.');};
 const target=descriptor.owner.pluginId;
 const isRollback=descriptor.phase==='rollback';
 const coreDescriptor={kind:isRollback?'main-rollback':'main-workspace',...(isRollback?{rollbackOfTicket:descriptor.rollbackOfTicket}:{}),ticket:descriptor.ticket,owner:descriptor.owner,previousOwner:descriptor.previousOwner,pending:descriptor.pending,...(descriptor.connectionLeaseId!==undefined?{connectionLeaseId:descriptor.connectionLeaseId}:{}),...(descriptor.connectivityLeaseId!==undefined?{connectivityLeaseId:descriptor.connectivityLeaseId}:{}),
  checkpoint:{owner:descriptor.previousOwner,...(isRollback?{oldPackageDigest:descriptor.checkpoint.oldPackageDigest}:{}),receipt:descriptor.checkpoint.receipt,leaseId:descriptor.checkpoint.leaseId,artifactRevision:activeTab.artifactRevision,pluginState:activeTab.pluginState?.[target]??null}};
 function onNativePrivateMarker(){
  if(!nativePrivateMarker()||!controller||controller.staged()!==false||!localApproved||nativeReleased||nativeEverPublished||privateCallActive)return false;
  privateCallActive=true;
  try{
   // No generic staged/visible flag is cleared in this callback. Only the
   // exact provider metadata phase may prepare, under the native marker.
   if(controller.prepareConnectionPublication?.()!==true||!nativePrivateMarker())return false;
   privatePrepared=true;return true;
  }catch{return false;}finally{privateCallActive=false;}
 }
 function releaseNativeStartup({keepInert=false}={}){
  if(!nativeLive()||authorityRevoked){staged();return false;}
  if(afterFailed||!authorized()||!controller||controller.staged()!==false||!localApproved||privateProtocol&&!privatePrepared||visibilityProtocol&&(!visibilityPrepared||!visibilityFinalized))return false;
  nativeEverPublished=true;
  if(nativeReleased)return deliverySucceeded;
  if(visibilityProtocol&&typeof after!=='function')return false;
  if(keepInert)document.body.inert=true;
  nativeReleased=true;state.mainHotUpdateStaged=false;
  try{
   const finalized=controller.finalizeConnectionPublication?.();if(visibilityProtocol?finalized!==true:finalized===false)throw Error('Connected provider publication not acknowledged.');
   const started=after?.();if(started&&typeof started.then==='function')throw Error('Main delivery requires synchronous startup acknowledgement.');
   if(!nativeLive())throw Error('Main native delivery marker changed.');
   deliverySucceeded=true;
   document.body.inert=!!keepInert;
   return true;
  }catch(error){afterFailed=true;nativeReleased=false;state.mainHotUpdateStaged=true;document.body.inert=true;return false;}
 }
 function onNativePublished(){
  if(!nativePublished()){staged();return false;}
  if(!visibilityProtocol)return releaseNativeStartup();
  // Selected generation is durable; visibility and delivery still pending.
  if(afterFailed||authorityRevoked||!authorized()||!visibilityMarkersConsistent()||!controller||controller.staged()!==false||!localApproved||!privatePrepared)return false;
  if(deliverySucceeded)return nativeLive();
  try{if(controller.verifyPrivatePublication?.()!==true)return false;}catch{return false;}
  nativeEverPublished=true;return true;
 }
 function onNativeVisibility(){
  if(!visibilityProtocol||!visibilityMarkersConsistent()||!nativeVisibility()||authorityRevoked){staged();return false;}
  if(afterFailed||!controller||controller.staged()!==false||!localApproved||!privatePrepared||!nativeEverPublished)return false;
  if(nativeDelivered()){
   // Acknowledge only the already-successful delivery; no repeated plugin
   // hook or startup. Native has durably recorded the actual receipt.
   if(!deliverySucceeded||!nativeReleased||!nativeLive())return false;
   // Native normalized the exact owner URL before visibility. Only the final
   // authenticated delivery callback may install its read-only LAN projection.
   if(nativeOwnerProjectionExpected&&!lanProjectionEnabled){
    let enabled=false;try{enabled=enableNativeOwnerProjection()===true;}catch{}
    if(!enabled){afterFailed=true;nativeReleased=false;state.mainHotUpdateStaged=true;document.body.inert=true;return false;}
    lanProjectionEnabled=true;
   }
   document.body.inert=false;return true;
  }
  if(nativeReveal()){
   if(!visibilityPrepared||!visibilityFinalized)return false;
   return releaseNativeStartup({keepInert:true});
  }
  if(nativeFinalization()){
   if(!visibilityPrepared||visibilityFinalizationCallActive)return false;
   visibilityFinalizationCallActive=true;
   try{
    if(controller.prepareVisibilityFinalization?.()!==true||!nativeFinalization()||nativeReveal())return false;
    visibilityFinalized=true;return true;
   }catch{return false;}finally{visibilityFinalizationCallActive=false;}
  }
  if(visibilityCallActive)return false;
  visibilityCallActive=true;
  try{
   if(controller.prepareVisibilityPublication?.()!==true||!nativeVisibility()||nativeFinalization())return false;
   visibilityPrepared=true;return true;
  }catch{return false;}finally{visibilityCallActive=false;}
 }
 const host={hotUpdateStaged:staged,readHotUpdateCandidate:()=>authorized()?coreDescriptor:null,
  hotUpdatePrivatePublicationRequired:()=>privateProtocol&&authorized(),isHotUpdatePrivateMarker:()=>privateCallActive&&nativePrivateMarker(),
  hotUpdateVisibilityRequired:()=>visibilityProtocol&&authorized(),isHotUpdateVisibilityMarker:()=>visibilityCallActive&&nativeVisibility()&&!nativeFinalization(),isHotUpdateVisibilityFinalizationMarker:()=>visibilityFinalizationCallActive&&nativeFinalization()&&!nativeReveal(),
  readCandidateHotUpdateConnectionReceipt:scope=>authorized()&&scope?.role==='candidate'&&same(scope.owner,descriptor.owner)&&scope.ticket===descriptor.ticket&&scope.checkpointReceipt===descriptor.checkpoint.receipt&&scope.connectionLeaseId===descriptor.connectionLeaseId?bridge.readMainHotUpdateConnectionReceipt?.(scope):null,
  readCandidateMainHotUpdateConnectivityReceipt:scope=>authorized()&&scope?.role==='main-connectivity-candidate'&&same(scope.owner,descriptor.owner)&&scope.ticket===descriptor.ticket&&scope.checkpointReceipt===descriptor.checkpoint.receipt&&scope.connectionLeaseId===descriptor.connectionLeaseId&&scope.connectivityLeaseId===descriptor.connectivityLeaseId?bridge.readMainHotUpdateConnectivityReceipt?.(scope):null,
  canRollbackHotUpdateCandidate:()=>!nativeEverPublished,
  registerHotUpdateCandidate(next){if(controller)throw Error('Main candidate controller already registered.');controller=next;if(visibilityProtocol)bridge.configureMainHotUpdateCandidate(next,onNativePublished,onNativePrivateMarker,onNativeVisibility);else if(privateProtocol)bridge.configureMainHotUpdateCandidate(next,onNativePublished,onNativePrivateMarker);else bridge.configureMainHotUpdateCandidate(next,onNativePublished);},
  releaseHotUpdateCandidate:()=>{localApproved=true;return true;},
  verifyMainCandidateWorkspace:()=>!!readRestoredMainHotUpdateSnapshot(false),
  readMainCandidateWorkspaceFailure:()=>readRestoredMainHotUpdateFailure(),
  restoreMainCandidateCheckpoint(){const tab=state.projectTabs.find(row=>row.id===state.activeProjectTabId);return window.DKDSPlugins.project.restore(tab.pluginState,{strict:true,requireSynchronous:true})===true;}
 };
 return Object.freeze({preview:false,host,staged,assertWritable,restore:()=>controller?.restoreCheckpoint()===true,
  afterPublished:fn=>{after=fn;},async reportReady(){
   if(!controller)throw Error('Main candidate controller unavailable.');
   const receipt=controller.ready(),restored=readRestoredMainHotUpdateSnapshot(false);
   if(!restored||await bridge.reportMainHotUpdateReady({...receipt,workspaceDigest:descriptor.checkpoint.digest,snapshot:restored})!==true)throw Error('Main hot-update restored workspace not acknowledged.');
  }});
 }catch(error){if(diagnosticStage&&(!authenticated?.phase||authenticated.phase==='preview'))previewDiagnostic(bridge,diagnosticStage);throw error;}
}
module.exports=Object.freeze({begin});
