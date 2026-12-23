'use strict';
const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const same=(a,b)=>!!a&&!!b&&keys.every(k=>typeof a[k]==='string'&&a[k]&&a[k]===b[k]);
function createBridge(ipcRenderer){
 let descriptor=null,controller=null,bootstrapPromise=null,committed=false,onNativePublished=null,publicationId=null,nativePublished=false;
 const revokedPublications=new Set();
 const results=new Map();
 function getActivityWindowBootstrap(){
  if(!bootstrapPromise)bootstrapPromise=ipcRenderer.invoke('windows:hotCandidateBootstrap').then(result=>{
   if(!result?.descriptor||!result.bootstrap)throw Error('Native candidate bootstrap rejected.');
   descriptor=result.descriptor;return result.bootstrap;
  });
  return bootstrapPromise;
 }
 function configureHotUpdateCandidate(next,publishedCallback){
  if(!descriptor||controller||!next||typeof publishedCallback!=='function'||typeof next.commit!=='function'||typeof next.publish!=='function'||typeof next.rollback!=='function')return false;
  controller=next;onNativePublished=publishedCallback;
  ipcRenderer.on('windows:hotCandidateDecision',(_event,payload={})=>{
   const {method,requestId,ticket,owner,checkpointReceipt}=payload;
   if(typeof requestId!=='string'||!requestId||!['commit','publish','rollback'].includes(method)||ticket!==descriptor.ticket||
      !same(owner,descriptor.owner)||checkpointReceipt!==descriptor.checkpoint?.receipt)return;
   const key=method+':'+ticket+':'+checkpointReceipt;
   let result=results.get(key);
   if(!results.has(key)){
    result=false;
    if(!(committed&&method==='rollback')){
     try{result=controller[method]({ticket,owner,checkpointReceipt})===true;}catch{}
     if(result&&method==='publish')committed=true;
    }
    results.set(key,result); // exact decision replay never re-invokes plugin hooks
   }
   const providerReady=method==='publish'&&result?controller.connectionProviderAcknowledgement?.():null;
   ipcRenderer.send('windows:hotCandidateDecisionReply',{method,requestId,ticket,owner,checkpointReceipt,result,...(providerReady?{providerReady}:{})});
  });
  ipcRenderer.on('windows:hotCandidatePublication',(_event,payload={})=>{
   const {requestId,ticket,owner,checkpointReceipt,publicationId:id}=payload;
   if(!committed||typeof requestId!=='string'||!requestId||typeof id!=='string'||!id||
      ticket!==descriptor.ticket||!same(owner,descriptor.owner)||checkpointReceipt!==descriptor.checkpoint?.receipt||
      revokedPublications.has(id)||(publicationId&&publicationId!==id))return;
   publicationId=id;nativePublished=true;
   let result=false;try{result=onNativePublished()===true;}catch{}
   if(!result){nativePublished=false;try{onNativePublished();}catch{}}
   ipcRenderer.send('windows:hotCandidatePublicationReply',{requestId,publicationId:id,ticket,owner,checkpointReceipt,result});
  });
  ipcRenderer.on('windows:hotCandidateRevoked',(_event,payload={})=>{
   const {ticket,owner,checkpointReceipt,publicationId:id}=payload;
   if(typeof id!=='string'||!id||ticket!==descriptor.ticket||!same(owner,descriptor.owner)||checkpointReceipt!==descriptor.checkpoint?.receipt||
      (publicationId&&publicationId!==id))return;
   revokedPublications.add(id);nativePublished=false;
   try{onNativePublished();}catch{}
  });
  return true;
 }
 function reportHotUpdateCandidateReady(receipt){
  if(!descriptor||!controller||receipt?.ticket!==descriptor.ticket||!same(receipt.owner,descriptor.owner))return Promise.resolve(false);
  return ipcRenderer.invoke('windows:hotCandidateReady',receipt);
 }
 return Object.freeze({getActivityWindowBootstrap,currentHotUpdateCandidate:()=>descriptor,isHotUpdateCandidatePublished:()=>nativePublished,currentHotUpdatePublication:()=>nativePublished?publicationId:null,configureHotUpdateCandidate,reportHotUpdateCandidateReady});
}
module.exports=Object.freeze({createBridge});
