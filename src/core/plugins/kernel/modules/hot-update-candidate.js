'use strict';
const {state,active,projectSlices}=require('./context');
const {definitionById}=require('./bootstrap');
const {restorePluginProjectState}=require('./lifecycle');
const {capturePluginSlice}=require('./hot-update-owner');
const {verifyCandidateConnection,verifyConnectedMainProvider,providerAcknowledgement}=require('./hot-update-connection');
const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const valid=o=>!!o&&keys.every(k=>typeof o[k]==='string'&&o[k]);
const same=(a,b)=>valid(a)&&valid(b)&&keys.every(k=>a[k]===b[k]);
function canonical(value){
 if(value===null||typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return JSON.stringify(value);
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object'&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null))return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
 throw Error('Candidate checkpoint is not plain JSON.');
}
function create({descriptor,inspect,readProject,restore,capture,release,verifyWorkspace=()=>true,workspaceFailure=()=>null,verifyConnection=()=>false,rollbackConnection=()=>true,canRollbackPublished=()=>false,finalizeConnection=()=>true,prepareConnection=()=>true,privatePublicationRequired=false,privateMarker=()=>false,visibilityRequired=false,visibilityMarker=()=>false,prepareVisibilityConnection=()=>true,visibilityFinalizationMarker=()=>false,prepareVisibilityFinalizationConnection=()=>true,requireProviderAck=false,connectionProviderAck=()=>null}){
 const {kind,ticket,owner,previousOwner,pending,checkpoint,rollbackOfTicket,connectionLeaseId}=JSON.parse(canonical(descriptor));
 const isRollback=kind==='main-rollback';
 if(typeof ticket!=='string'||!ticket||!valid(owner)||!valid(previousOwner)||!keys.slice(0,5).every(k=>owner[k]===previousOwner[k])||
 owner.sessionId===previousOwner.sessionId||owner.documentGeneration===previousOwner.documentGeneration||
 (isRollback?(owner.version!==previousOwner.version||typeof rollbackOfTicket!=='string'||!rollbackOfTicket||rollbackOfTicket===ticket||checkpoint?.oldPackageDigest!==pending?.packageDigest):owner.version===previousOwner.version)||
 pending?.version!==owner.version||!/^[a-f0-9]{64}$/.test(pending?.packageDigest||'')||!same(checkpoint?.owner,previousOwner)||
 typeof checkpoint.receipt!=='string'||!checkpoint.receipt||!Number.isSafeInteger(checkpoint.artifactRevision)||checkpoint.artifactRevision<0)throw Error('Candidate identity/checkpoint invalid.');
 if(connectionLeaseId!=null&&(typeof connectionLeaseId!=='string'||!connectionLeaseId||connectionLeaseId.length>4096))throw Error('Candidate private connection identity invalid.');
 const connectionCurrent=()=>connectionLeaseId==null||verifyConnection()===true;
 const expected=canonical(checkpoint.pluginState),identity=Object.freeze(Object.fromEntries(keys.map(k=>[k,owner[k]])));
 const hookArgs=Object.freeze({owner:identity,checkpointReceipt:checkpoint.receipt});
 let phase='staged',readyReceipt=null,connectionFinalized=false,privatePrepared=false,visibilityPrepared=false,visibilityFinalized=false;
 const current=()=>{const t=readProject();return connectionCurrent()&&t?.projectId===identity.projectId&&t?.id===identity.tabId&&canonical(t.pluginState?.[identity.pluginId]??null)===expected;};
 const instance=()=>{const row=inspect(identity);if(!row||row.version!==identity.version)throw Error('Candidate plugin registration is not exact.');return row.instance;};
 function restoreCheckpoint(){
  if(phase!=='staged'||!current())throw Error('Candidate snapshot does not match owner checkpoint.');
  instance();
  const mismatch=field=>{throw Error('Candidate restore did not preserve exact checkpoint ('+field+').');};
  if(restore(identity,JSON.parse(expected))!==true)mismatch('restore');
  if(canonical(capture(identity))!==expected)mismatch('pluginState');
  if(verifyWorkspace()!==true){
   let field;try{field=workspaceFailure();}catch{}
   mismatch(['snapshot','capture','activityId','activeTabId','tabCount','tabIdentity','projectId','title','projectPath','dirty','mainView','pluginState','host','artifactRevision','savedProject','dataModel'].includes(field)?field:'workspace');
  }
  phase='restored';return true;
 }
 function ready(){
  if(phase==='ready'&&readyReceipt&&current()&&canonical(capture(identity))===expected&&verifyWorkspace()===true)return readyReceipt;
  if(phase!=='restored'||!current()||canonical(capture(identity))!==expected||verifyWorkspace()!==true)throw Error('Candidate checkpoint changed before Ready.');
  if(typeof instance()?.publishHotUpdate!=='function'||instance()?.hotUpdateReady?.(hookArgs)!==true||!current()||canonical(capture(identity))!==expected||verifyWorkspace()!==true)throw Error('Candidate plugin is not cooperatively ready.');
  const providerReady=requireProviderAck?connectionProviderAck():null;
  if(requireProviderAck&&!providerReady)throw Error('Connected provider Ready acknowledgement unavailable.');
  phase='ready';
  readyReceipt=Object.freeze({ticket,owner:identity,...(isRollback?{rollbackOfTicket}:{}),packageDigest:pending.packageDigest,checkpointReceipt:checkpoint.receipt,artifactRevision:checkpoint.artifactRevision,restored:true,...(providerReady?{providerReady}: {})});
  return readyReceipt;
 }
 function matches(request){return request?.ticket===ticket&&same(request.owner,identity)&&request.checkpointReceipt===checkpoint.receipt;}
 function commit(request){
  // Reserved CAS/local preparation acknowledgement is idempotent, but does
  // NOT make the renderer live or lift the staged acquisition barrier.
  if(phase==='locally-committed'||phase==='published')return matches(request)&&connectionCurrent();
  if(phase!=='ready'||!matches(request)||!current()||canonical(capture(identity))!==expected||verifyWorkspace()!==true)return false;
  phase='committing';
  try{if(instance()?.commitHotUpdate?.(hookArgs)!==true||!current()||canonical(capture(identity))!==expected||verifyWorkspace()!==true){phase='reconcile-required';return false;}}
  catch(error){phase='reconcile-required';return false;}
  phase='locally-committed';return true;
 }
 function publish(request){
  // Native has selected this exact candidate durably, but must STILL keep
  // device/data authority denied until receiving this acknowledgement.
  if(phase==='published')return matches(request)&&connectionCurrent();
  if(phase!=='locally-committed'||!matches(request)||!current()||canonical(capture(identity))!==expected||verifyWorkspace()!==true)return false;
  phase='publishing';
  try{
   if(instance()?.publishHotUpdate?.(hookArgs)!==true||!current()||canonical(capture(identity))!==expected||verifyWorkspace()!==true||release()!==true){phase='reconcile-required';return false;}
  }catch(error){phase='reconcile-required';return false;}
  phase='published';return true;
 }
 function rollback(request){
  if(!matches(request)||phase==='published'&&!((connectionLeaseId!=null||privatePublicationRequired)&&canRollbackPublished()===true))return false;
  if(phase==='rolled-back')return true;
  const hook=inspect(identity)?.instance?.rollbackHotUpdate;
  if(typeof hook==='function'&&hook.call(inspect(identity).instance,hookArgs)!==true)return false;
  if(connectionLeaseId!=null&&rollbackConnection()!==true)return false;
  phase='rolled-back';return true;
 }
 function connectionProviderAcknowledgement(){
  if(!requireProviderAck||phase!=='published'||!connectionCurrent()||!readyReceipt?.providerReady)return null;
  try{const ack=connectionProviderAck();return ack&&canonical(ack)===canonical(readyReceipt.providerReady)?readyReceipt.providerReady:null;}catch{return null;}
 }
 // Product-only private acknowledgement. This prepares provider metadata
 // but does not publish connections, enable data writes or clear staged UI.
 function prepareConnectionPublication(){
  try{
   if(!privatePublicationRequired||phase!=='published'||privateMarker()!==true||!current()||canonical(capture(identity))!==expected||verifyWorkspace()!==true||requireProviderAck&&!connectionProviderAcknowledgement())return false;
   if(privatePrepared)return true;
   if(prepareConnection()!==true||privateMarker()!==true||!current()||canonical(capture(identity))!==expected||verifyWorkspace()!==true)return false;
   privatePrepared=true;return true;
  }catch{return false;}
 }
 function verifyPrivatePublication(){
  try{return privatePublicationRequired&&privatePrepared&&phase==='published'&&current()&&canonical(capture(identity))===expected&&verifyWorkspace()===true&&(!requireProviderAck||!!connectionProviderAcknowledgement());}catch{return false;}
 }
 function prepareVisibilityPublication(){
  try{
   if(!visibilityRequired||visibilityMarker()!==true||!verifyPrivatePublication())return false;
   if(visibilityPrepared)return true;
   if(prepareVisibilityConnection()!==true||visibilityMarker()!==true||!verifyPrivatePublication())return false;
   visibilityPrepared=true;return true;
  }catch{return false;}
 }
 function prepareVisibilityFinalization(){
  try{
   if(!visibilityRequired||!visibilityPrepared||visibilityFinalizationMarker()!==true||!verifyPrivatePublication())return false;
   if(visibilityFinalized)return true;
   if(prepareVisibilityFinalizationConnection()!==true||visibilityFinalizationMarker()!==true||!verifyPrivatePublication())return false;
   visibilityFinalized=true;return true;
  }catch{return false;}
 }
 function finalizeConnectionPublication(){
  if(visibilityRequired&&(!visibilityPrepared||!visibilityFinalized))return false;
  if(privatePublicationRequired){try{if(!privatePrepared||phase!=='published'||!current()||canonical(capture(identity))!==expected||verifyWorkspace()!==true)return false;}catch{return false;}}
  if(connectionLeaseId==null)return true;
  if(phase!=='published'||!connectionCurrent()||requireProviderAck&&!connectionProviderAcknowledgement())return false;
  if(connectionFinalized)return true;
  try{if(finalizeConnection()!==true)return false;}catch{return false;}
  connectionFinalized=true;return true;
 }
 return Object.freeze({staged:()=>phase!=='published',restoreCheckpoint,ready,commit,publish,rollback,connectionProviderAcknowledgement,prepareConnectionPublication,verifyPrivatePublication,prepareVisibilityPublication,prepareVisibilityFinalization,finalizeConnectionPublication});
}
function bind(host){
 const descriptor=host?.readHotUpdateCandidate?.();
 if(descriptor==null)return false;
 if((!host.isAuxiliaryWindow&&!(['main-workspace','main-rollback'].includes(descriptor.kind)&&typeof host.restoreMainCandidateCheckpoint==='function'))||typeof host.registerHotUpdateCandidate!=='function'||typeof host.releaseHotUpdateCandidate!=='function')throw Error('Candidate transport unavailable.');
 const inspect=owner=>{
  if(state.host!==host)return null;
  const definition=definitionById(owner.pluginId),row=active.get(owner.pluginId);
  const activity=definition?.manifest?.window?.activity||(['main-workspace','main-rollback'].includes(descriptor.kind)?definition?.manifest?.workspace?.activity:null);
  if(!definition||row?.manifest!==definition.manifest||activity!==owner.activityId)return null;
  return {instance:row.instance,version:definition.manifest.version};
 };
 const mainConnected=descriptor.connectionLeaseId!=null&&['main-workspace','main-rollback'].includes(descriptor.kind);
 const provider=()=>{const definition=definitionById('builtin.connectivity-center'),row=active.get('builtin.connectivity-center');return definition&&row?.manifest===definition.manifest?{version:definition.manifest.version,instance:row.instance}:null;};
 const verifyConnection=()=>{
  if(state.host!==host||!verifyCandidateConnection(host,descriptor))return false;
  if(!mainConnected)return true;
  const row=provider();
  return !!row&&verifyConnectedMainProvider(host,descriptor,row.version)&&row.instance?.verifyMainHotUpdateConnectionCandidate?.()===true;
 };
 const controller=create({descriptor,inspect,readProject:()=>host.getActiveProjectTab?.(),
  restore:(owner,value)=>['main-workspace','main-rollback'].includes(descriptor.kind)?host.restoreMainCandidateCheckpoint(owner,value):(projectSlices.get(owner.pluginId)?.size?restorePluginProjectState(owner.pluginId,{[owner.pluginId]:value},{strict:true,requireSynchronous:true}):value===null),
  capture:owner=>capturePluginSlice(owner,host),release:()=>host.releaseHotUpdateCandidate(),verifyConnection,rollbackConnection:()=>{if(!mainConnected)return true;const row=provider();return !row||row.instance?.rollbackMainHotUpdateConnectionCandidate?.()===true;},canRollbackPublished:()=>state.host===host&&host.canRollbackHotUpdateCandidate?.()===true,finalizeConnection:()=>!mainConnected||provider()?.instance?.publishMainHotUpdateConnectionCandidate?.()===true,
  prepareConnection:()=>!mainConnected||provider()?.instance?.prepareMainHotUpdateConnectionPublication?.()===true,privatePublicationRequired:host.hotUpdatePrivatePublicationRequired?.()===true,privateMarker:()=>state.host===host&&host.isHotUpdatePrivateMarker?.()===true,visibilityRequired:host.hotUpdateVisibilityRequired?.()===true,visibilityMarker:()=>state.host===host&&host.isHotUpdateVisibilityMarker?.()===true,prepareVisibilityConnection:()=>!mainConnected||provider()?.instance?.prepareMainHotUpdateConnectionVisibility?.()===true,visibilityFinalizationMarker:()=>state.host===host&&host.isHotUpdateVisibilityFinalizationMarker?.()===true,prepareVisibilityFinalizationConnection:()=>!mainConnected||provider()?.instance?.prepareMainHotUpdateConnectionVisibilityFinalization?.()===true,requireProviderAck:mainConnected,connectionProviderAck:()=>{const row=provider();return row&&row.instance?.verifyMainHotUpdateConnectionCandidate?.()===true?providerAcknowledgement(host,descriptor,row.version):null;},
  verifyWorkspace:()=>['main-workspace','main-rollback'].includes(descriptor.kind)?host.verifyMainCandidateWorkspace?.()===true:true,
  workspaceFailure:()=>host.readMainCandidateWorkspaceFailure?.()});
 host.registerHotUpdateCandidate(controller);
 return true;
}
module.exports=Object.freeze({create,bind});
