'use strict';
const {state}=require('./context');
const {restoreMainHotUpdateTabs,readRestoredMainHotUpdateSnapshot,readRestoredMainHotUpdateFailure}=require('./project-tabs-history');
const ownerKeys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const same=(a,b)=>!!a&&!!b&&ownerKeys.every(k=>typeof a[k]==='string'&&a[k]&&a[k]===b[k]);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
async function begin(){
 const bridge=window.DKDSTauriMainHotUpdateHost||window.electronAPI;
 if(typeof bridge?.getMainHotUpdateBootstrap!=='function')return null;
 const authenticated=await bridge.getMainHotUpdateBootstrap();
 if(authenticated==null)return null;
 const descriptor=JSON.parse(JSON.stringify(authenticated));
 const privateProtocol=descriptor.publicationProtocol==='private-ack-v1';
 if(descriptor.publicationProtocol!==undefined&&!privateProtocol)throw Error('Main hot-update publication protocol invalid.');
 if(descriptor.kind!=='main-workspace'||!['preview','restore','rollback'].includes(descriptor.phase)||typeof descriptor.ticket!=='string'||!descriptor.ticket||
 !same(descriptor.previousOwner,descriptor.checkpoint?.owner)||!digest(descriptor.checkpoint?.digest)||!digest(descriptor.pending?.packageDigest)||
 descriptor.owner?.version!==descriptor.pending.version||descriptor.owner?.documentGeneration===descriptor.previousOwner?.documentGeneration||
 (descriptor.phase==='rollback'?(descriptor.owner.version!==descriptor.previousOwner.version||typeof descriptor.rollbackOfTicket!=='string'||!descriptor.rollbackOfTicket||descriptor.rollbackOfTicket===descriptor.ticket||descriptor.checkpoint.oldPackageDigest!==descriptor.pending.packageDigest):descriptor.owner.version===descriptor.previousOwner.version))throw Error('Main hot-update authenticated bootstrap invalid.');
 const snapshot=descriptor.checkpoint.snapshot,activeTab=snapshot?.tabs?.find(row=>row.id===snapshot.activeTabId);
 if(!activeTab||activeTab.projectId!==descriptor.owner.projectId||activeTab.id!==descriptor.owner.tabId||snapshot.activityId!==descriptor.owner.activityId)throw Error('Main hot-update active tab mismatch.');
 const authorized=()=>{
  const current=bridge.currentMainHotUpdateCandidate?.();
  return current?.ticket===descriptor.ticket&&current.phase===descriptor.phase&&current.publicationProtocol===descriptor.publicationProtocol&&current.rollbackOfTicket===descriptor.rollbackOfTicket&&same(current.owner,descriptor.owner)&&same(current.previousOwner,descriptor.previousOwner)&&current.pending?.packageDigest===descriptor.pending.packageDigest&&current.checkpoint?.digest===descriptor.checkpoint.digest&&current.checkpoint?.oldPackageDigest===descriptor.checkpoint.oldPackageDigest&&current.checkpoint?.receipt===descriptor.checkpoint.receipt&&current.checkpoint?.leaseId===descriptor.checkpoint.leaseId&&current.connectionLeaseId===descriptor.connectionLeaseId&&current.connectivityLeaseId===descriptor.connectivityLeaseId;
 };
 if(!authorized())throw Error('Main hot-update native document not authenticated.');
 document.body.inert=true;state.mainHotUpdateStaged=true;
 if(!restoreMainHotUpdateTabs(snapshot,authorized))throw Error('Main hot-update snapshot restore refused.');
 const basicReceipt={ticket:descriptor.ticket,owner:descriptor.owner,checkpointReceipt:descriptor.checkpoint.receipt,workspaceDigest:descriptor.checkpoint.digest,packageDigest:descriptor.pending.packageDigest};
 if(descriptor.phase==='preview'){
  const restored=readRestoredMainHotUpdateSnapshot(true);
  if(!restored||await bridge.reportMainHotUpdatePreviewReady?.({...basicReceipt,snapshot:restored})!==true)throw Error('Main hot-update preview checkpoint not acknowledged.');
  return Object.freeze({preview:true});
 }
 if(typeof bridge.configureMainHotUpdateCandidate!=='function'||typeof bridge.reportMainHotUpdateReady!=='function'||typeof bridge.isMainHotUpdatePublished!=='function'||privateProtocol&&typeof bridge.isMainHotUpdatePrivateMarker!=='function')throw Error('Main hot-update publication transport unavailable.');
 let controller=null,localApproved=false,nativeReleased=false,nativeEverPublished=false,after=null,afterFailed=false,privateCallActive=false,privatePrepared=false;
 const nativePublished=()=>{try{return authorized()&&bridge.isMainHotUpdatePublished()===true;}catch{return false;}};
 const nativePrivateMarker=()=>{try{return privateProtocol&&authorized()&&!nativePublished()&&bridge.isMainHotUpdatePrivateMarker()===true;}catch{return false;}};
 const staged=()=>{if(nativeReleased&&!nativePublished()){document.body.inert=true;nativeReleased=false;}const value=!controller||controller.staged()!==false||!localApproved||!nativeReleased||!nativePublished();state.mainHotUpdateStaged=value;return value;};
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
 function onNativePublished(){
  if(!nativePublished()){staged();return false;}
  if(afterFailed||!authorized()||!controller||controller.staged()!==false||!localApproved||privateProtocol&&!privatePrepared)return false;
  nativeEverPublished=true;if(!nativeReleased){nativeReleased=true;state.mainHotUpdateStaged=false;try{if(controller.finalizeConnectionPublication?.()===false)throw Error('Connected provider publication not acknowledged.');after?.();document.body.inert=false;}catch(error){afterFailed=true;nativeReleased=false;state.mainHotUpdateStaged=true;document.body.inert=true;return false;}}
  return true;
 }
 const host={hotUpdateStaged:staged,readHotUpdateCandidate:()=>authorized()?coreDescriptor:null,
  hotUpdatePrivatePublicationRequired:()=>privateProtocol&&authorized(),isHotUpdatePrivateMarker:()=>privateCallActive&&nativePrivateMarker(),
  readCandidateHotUpdateConnectionReceipt:scope=>authorized()&&scope?.role==='candidate'&&same(scope.owner,descriptor.owner)&&scope.ticket===descriptor.ticket&&scope.checkpointReceipt===descriptor.checkpoint.receipt&&scope.connectionLeaseId===descriptor.connectionLeaseId?bridge.readMainHotUpdateConnectionReceipt?.(scope):null,
  readCandidateMainHotUpdateConnectivityReceipt:scope=>authorized()&&scope?.role==='main-connectivity-candidate'&&same(scope.owner,descriptor.owner)&&scope.ticket===descriptor.ticket&&scope.checkpointReceipt===descriptor.checkpoint.receipt&&scope.connectionLeaseId===descriptor.connectionLeaseId&&scope.connectivityLeaseId===descriptor.connectivityLeaseId?bridge.readMainHotUpdateConnectivityReceipt?.(scope):null,
  canRollbackHotUpdateCandidate:()=>!nativeEverPublished,
  registerHotUpdateCandidate(next){if(controller)throw Error('Main candidate controller already registered.');controller=next;if(privateProtocol)bridge.configureMainHotUpdateCandidate(next,onNativePublished,onNativePrivateMarker);else bridge.configureMainHotUpdateCandidate(next,onNativePublished);},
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
}
module.exports=Object.freeze({begin});
