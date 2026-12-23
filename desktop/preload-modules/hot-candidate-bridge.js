'use strict';
const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const same=(a,b)=>!!a&&!!b&&keys.every(k=>typeof a[k]==='string'&&a[k]&&a[k]===b[k]);
function createBridge(ipcRenderer){
 let descriptor=null,controller=null,bootstrapPromise=null,committed=false;
 const results=new Map();
 function getActivityWindowBootstrap(){
  if(!bootstrapPromise)bootstrapPromise=ipcRenderer.invoke('windows:hotCandidateBootstrap').then(result=>{
   if(!result?.descriptor||!result.bootstrap)throw Error('Native candidate bootstrap rejected.');
   descriptor=result.descriptor;return result.bootstrap;
  });
  return bootstrapPromise;
 }
 function configureHotUpdateCandidate(next){
  if(!descriptor||controller||!next||typeof next.commit!=='function'||typeof next.publish!=='function'||typeof next.rollback!=='function')return false;
  controller=next;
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
   ipcRenderer.send('windows:hotCandidateDecisionReply',{method,requestId,ticket,owner,checkpointReceipt,result});
  });
  return true;
 }
 function reportHotUpdateCandidateReady(receipt){
  if(!descriptor||!controller||receipt?.ticket!==descriptor.ticket||!same(receipt.owner,descriptor.owner))return Promise.resolve(false);
  return ipcRenderer.invoke('windows:hotCandidateReady',receipt);
 }
 return Object.freeze({getActivityWindowBootstrap,currentHotUpdateCandidate:()=>descriptor,configureHotUpdateCandidate,reportHotUpdateCandidateReady});
}
module.exports=Object.freeze({createBridge});
