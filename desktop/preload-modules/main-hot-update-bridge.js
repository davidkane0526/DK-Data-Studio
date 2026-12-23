'use strict';
const {createBridge:createOwnerBridge}=require('./auxiliary-hot-owner-bridge');
const {createBridge:createCandidateBridge}=require('./hot-candidate-bridge');
// A MAIN document uses the same private controller contracts, with a distinct
// authenticated native bootstrap/Ready/decision channel and all-tab witness.
// Synthetic-only restricted preload: no general host API or physical service.
function createMainBridge(ipcRenderer){
 const owner=createOwnerBridge(ipcRenderer);
 let descriptor=null,candidate=null,bootstrapPromise=null;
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
  getMainHotUpdateBootstrap,currentMainHotUpdateCandidate:()=>candidate?.currentHotUpdateCandidate()||null,
  configureMainHotUpdateCandidate:(controller,published)=>candidate?.configureHotUpdateCandidate(controller,published)===true,
  isMainHotUpdatePublished:()=>candidate?.isHotUpdateCandidatePublished()===true,
  reportMainHotUpdateReady:receipt=>candidate?.reportHotUpdateCandidateReady(receipt)||Promise.resolve(false),
  reportMainHotUpdatePreviewReady:receipt=>ipcRenderer.invoke('windows:mainHotUpdatePreviewReady',receipt)
 });
}
module.exports=Object.freeze({createMainBridge});
