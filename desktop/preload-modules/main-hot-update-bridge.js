'use strict';
const {createBridge:createOwnerBridge}=require('./auxiliary-hot-owner-bridge');
const {createBridge:createCandidateBridge}=require('./hot-candidate-bridge');
// A MAIN document uses the same private controller contracts, with a distinct
// authenticated native bootstrap/Ready/decision channel and all-tab witness.
// Synthetic-only restricted preload: no general host API or physical service.
function createMainBridge(ipcRenderer){
 const owner=createOwnerBridge(ipcRenderer);
 let descriptor=null,candidate=null,bootstrapPromise=null,liveHandler=null,liveAck=null;
 const same=(a,b)=>!!a&&!!b&&['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'].every(k=>typeof a[k]==='string'&&a[k]===b[k]);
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
   descriptor=value;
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
 return Object.freeze({
  configureMainHotUpdateOwner:controller=>owner.configureHotUpdateOwner(controller),
  currentMainHotUpdateOwner:()=>owner.currentHotUpdateOwner()?.owner||null,
  readMainHotUpdateConnectivityReceipt:scope=>{
   const initial=owner.currentHotUpdateOwner(),saved=initial?.witness?.connectivity;
   if(scope?.role!=='main-connectivity'||!same(scope.owner,initial?.owner)||scope.provider?.pluginId!==saved?.provider?.pluginId||scope.provider?.version!==saved?.provider?.version)return null;
   const current=()=>owner.currentHotUpdateOwner(),matches=w=>{const x=current()?.witness?.connectivity;return !!x&&same(x.owner,w?.owner)&&x.leaseId===w.leaseId&&x.resourceEpoch===w.resourceEpoch&&x.schema===w.schema&&x.provider?.pluginId===w.provider?.pluginId&&x.provider?.version===w.provider?.version&&Object.keys(x.counts||{}).length===Object.keys(w.counts||{}).length&&Object.keys(x.counts||{}).every(k=>x.counts[k]===w.counts?.[k]);};
   return Object.freeze({readIdle:()=>matches(saved)?saved:null,verifyIdle:matches,canRelease:w=>matches(w)&&current()?.witness?.allowRelease===true,canRetire:()=>false});
  },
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
