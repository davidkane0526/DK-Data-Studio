'use strict';
const {createBridge:createOwnerBridge}=require('./auxiliary-hot-owner-bridge');
const {createBridge:createCandidateBridge}=require('./hot-candidate-bridge');
// A MAIN document uses the same private controller contracts, with a distinct
// authenticated native bootstrap/Ready/decision channel and all-tab witness.
// Synthetic-only restricted preload: no general host API or physical service.
function createMainBridge(ipcRenderer){
 const owner=createOwnerBridge(ipcRenderer,{allowPreflight:true});
 let descriptor=null,candidate=null,bootstrapPromise=null,liveHandler=null,liveAck=null,connectionHandler=null,connectionAck=null,privateReceipts=null;
 const canonical=x=>JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const equal=(a,b)=>canonical(a)===canonical(b),copy=x=>JSON.parse(canonical(x)),grantSame=(a,b)=>a==null&&b==null||!!a&&!!b&&a.sessionId===b.sessionId&&a.token===b.token&&a.claimedPluginId===b.claimedPluginId;
 const same=(a,b)=>!!a&&!!b&&['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'].every(k=>typeof a[k]==='string'&&a[k]===b[k]);
 ipcRenderer.on('windows:mainHotUpdateConnectionLive',(_event,payload={})=>{
  let result=false;
  if(descriptor?.connectionLeaseId&&privateReceipts&&connectionHandler&&payload.method==='connection-live'&&payload.ticket===descriptor.ticket&&same(payload.owner,descriptor.owner)&&payload.checkpointReceipt===descriptor.checkpoint.receipt&&candidate?.currentHotUpdatePublication()===payload.publicationId){
   if(connectionAck===payload.publicationId)result=true;
   else if(connectionAck===null){connectionAck=payload.publicationId;try{result=connectionHandler()===true;}catch{}if(!result)connectionAck=null;}
  }
  ipcRenderer.send('windows:mainHotUpdateConnectionLiveReply',{...payload,result});
 });
 ipcRenderer.on('windows:mainHotUpdateLive',(_event,payload={})=>{
  let result=false;
  if(descriptor&&liveHandler&&payload.method==='live'&&payload.ticket===descriptor.ticket&&same(payload.owner,descriptor.owner)&&payload.checkpointReceipt===descriptor.checkpoint.receipt&&typeof payload.publicationId==='string'&&payload.publicationId&&candidate?.currentHotUpdatePublication()===payload.publicationId){
   if(liveAck===payload.publicationId)result=true;
   else if(liveAck===null){try{result=liveHandler()===true;if(result)liveAck=payload.publicationId;}catch{}}
  }
  ipcRenderer.send('windows:mainHotUpdateLiveReply',{...payload,result});
 });
 const channels={
  'windows:hotCandidateDecision':'windows:mainHotUpdateDecision',
  'windows:hotCandidateDecisionReply':'windows:mainHotUpdateDecisionReply',
  'windows:hotCandidatePublication':'windows:mainHotUpdatePublication',
  'windows:hotCandidatePublicationReply':'windows:mainHotUpdatePublicationReply',
  'windows:hotCandidateRevoked':'windows:mainHotUpdateRevoked',
  'windows:hotCandidateReady':'windows:mainHotUpdateReady'
 };
 async function getMainHotUpdateBootstrap(){
  if(!bootstrapPromise)bootstrapPromise=ipcRenderer.invoke('windows:mainHotUpdateBootstrap').then(async value=>{
   if(value==null)return null;
   privateReceipts=value.privateReceipts||null;const {privateReceipts:_private,...publicDescriptor}=value;descriptor=publicDescriptor;
   const mapped={
    invoke:(channel,payload)=>channel==='windows:hotCandidateBootstrap'?Promise.resolve({descriptor,bootstrap:{main:true}}):ipcRenderer.invoke(channels[channel],payload),
    on:(channel,fn)=>ipcRenderer.on(channels[channel],fn),
    send:(channel,payload)=>ipcRenderer.send(channels[channel],channel==='windows:hotCandidatePublicationReply'?{...payload,method:'affirm'}:payload)
   };
   candidate=createCandidateBridge(mapped);
   await candidate.getActivityWindowBootstrap();return descriptor;
  });
  return bootstrapPromise;
 }
 function candidateReceipt(scope,foundation){
  const d=descriptor,wire=foundation?privateReceipts?.foundation:privateReceipts?.target;
  if(!d||!wire||!same(scope?.owner,d.owner)||!same(scope?.previousOwner,d.previousOwner)||scope.ticket!==d.ticket||scope.checkpointReceipt!==d.checkpoint.receipt||
     scope.connectionLeaseId!==d.connectionLeaseId||scope.rollbackOfTicket!==d.rollbackOfTicket||foundation&&(scope.connectivityLeaseId!==d.connectivityLeaseId||scope.provider?.pluginId!==wire.provider?.pluginId||scope.provider?.version!==wire.provider?.version))return null;
  const exact=()=>candidate?.currentHotUpdateCandidate()?.ticket===d.ticket&&same(candidate.currentHotUpdateCandidate().owner,d.owner);
  return Object.freeze({readCandidate:()=>exact()?copy(wire):null,verifyCandidate:r=>exact()&&equal(r,wire),isPublished:r=>exact()&&equal(r,wire)&&!!connectionAck&&candidate.currentHotUpdatePublication()===connectionAck});
 }
 function sourceReceipt(scope){
  const first=owner.currentHotUpdateOwner(),saved=first?.witness;
  if(scope?.role!=='source'||!same(scope.owner,first?.owner)||!saved?.nativeGrant)return null;
  const current=()=>{const x=owner.currentHotUpdateOwner();return same(x?.owner,first.owner)&&x.witness?.leaseId===saved.leaseId&&grantSame(x.witness?.nativeGrant,saved.nativeGrant)?x.witness:null;};
  const valid=w=>{const x=current();return !!x&&w?.schema===1&&same(w.owner,first.owner)&&w.leaseId===saved.leaseId&&grantSame(w.nativeGrant,saved.nativeGrant)&&w.state?.connection?.sessionId===saved.nativeGrant.sessionId&&equal(w.runtimeState?.sharedSessionIds,[saved.nativeGrant.sessionId])&&(!x.verifiedTarget||equal(x.verifiedTarget,w));};
  return Object.freeze({readOldOwner:()=>current()?copy(first.owner):null,canLease:(o,id)=>current()&&same(o,first.owner)&&id===saved.nativeGrant.sessionId?copy(saved.nativeGrant):null,nonce:()=>current()?saved.leaseId:null,verifyOldWitness:valid,canRelease:w=>valid(w)&&current()?.allowRelease===true,canRetire:()=>false});
 }
 return Object.freeze({
  configureMainHotUpdateOwner:controller=>owner.configureHotUpdateOwner(controller),
  currentMainHotUpdateOwner:()=>owner.currentHotUpdateOwner()?.owner||null,
  readMainHotUpdateConnectivityReceipt:scope=>{
   if(scope?.role==='main-connectivity-candidate')return candidateReceipt(scope,true);
   const initial=owner.currentHotUpdateOwner(),saved=initial?.witness?.connectivity;
   if(scope?.role!=='main-connectivity'||!same(scope.owner,initial?.owner)||scope.provider?.pluginId!==saved?.provider?.pluginId||scope.provider?.version!==saved?.provider?.version)return null;
   const current=()=>owner.currentHotUpdateOwner(),matches=w=>{const x=current()?.witness?.connectivity;return !!x&&same(x.owner,w?.owner)&&x.leaseId===w.leaseId&&x.resourceEpoch===w.resourceEpoch&&x.schema===w.schema&&x.provider?.pluginId===w.provider?.pluginId&&x.provider?.version===w.provider?.version&&Object.keys(x.counts||{}).length===Object.keys(w.counts||{}).length&&Object.keys(x.counts||{}).every(k=>x.counts[k]===w.counts?.[k])&&grantSame(x.allowedSession,w.allowedSession);};
   return Object.freeze({readIdle:()=>matches(saved)?saved:null,verifyIdle:matches,canRelease:w=>matches(w)&&current()?.witness?.allowRelease===true,canRetire:()=>false});
  },
  readMainHotUpdateConnectionReceipt:scope=>scope?.role==='candidate'?candidateReceipt(scope,false):sourceReceipt(scope),
  configureMainHotUpdateConnectionLive:handler=>{if(connectionHandler||typeof handler!=='function')return false;connectionHandler=handler;return true;},
  getMainHotUpdateBootstrap,currentMainHotUpdateCandidate:()=>candidate?.currentHotUpdateCandidate()||null,
  configureMainHotUpdateCandidate:(controller,published)=>candidate?.configureHotUpdateCandidate(controller,published)===true,
  isMainHotUpdatePublished:()=>candidate?.isHotUpdateCandidatePublished()===true,
  configureMainHotUpdateLive:handler=>{if(liveHandler||typeof handler!=='function')return false;liveHandler=handler;return true;},
  isMainHotUpdateLive:()=>liveAck!==null&&candidate?.currentHotUpdatePublication()===liveAck,
  reportMainHotUpdateReady:receipt=>candidate?.reportHotUpdateCandidateReady(receipt)||Promise.resolve(false),
  reportMainHotUpdatePreviewReady:receipt=>ipcRenderer.invoke('windows:mainHotUpdatePreviewReady',receipt)
 });
}
module.exports=Object.freeze({createMainBridge});
