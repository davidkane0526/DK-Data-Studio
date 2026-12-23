'use strict';
// The native request is the only dispatch authority. A plugin cannot supply
// its own owner scope or call the controller through this preload facade.
const OWNER_FIELDS=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
function createBridge(ipcRenderer,{allowPreflight=false}={}){
 let controller=null,current=null;
 function configureHotUpdateOwner(next){
  if(controller||!next||!['prepare','checkpoint','verifyCheckpoint','release'].every(k=>typeof next[k]==='function'))return false;
  controller=next;
  ipcRenderer.on('windows:activityHotOwnerRequest',(_event,payload={})=>{
   const {requestId,method,owner,args,checkpointIdle,witness,supportOnly}=payload;
   const support=allowPreflight&&['supports','currentScope'].includes(method);
   if(current||(support?!(supportOnly===true&&checkpointIdle===false&&witness==null):checkpointIdle!==true)||typeof requestId!=='string'||!requestId||
      !(['prepare','checkpoint','verifyCheckpoint','release',...(allowPreflight?['preflight','cancelPreflight','supports','currentScope']:[])].includes(method))||
      !owner||!OWNER_FIELDS.every(k=>typeof owner[k]==='string'&&owner[k]))return;
   const scope=Object.freeze(Object.fromEntries(OWNER_FIELDS.map(k=>[k,owner[k]])));
   current=Object.freeze({owner:scope,checkpointIdle:!support,method,witness:witness?JSON.parse(JSON.stringify(witness)):null});
   let result=null;
   try{
    const value=support?(method==='currentScope'?controller.currentScope?.():controller.supports?.(scope)):method==='prepare'?controller.prepare(scope,{preflightId:args?.preflightId}):method==='preflight'?controller.preflight?.(scope):controller[method]?.({...args,owner:scope});
    if(value&&typeof value.then==='function')throw Error('Owner hot-update controller must be synchronous.');
    result=value;
   }catch{}
   finally{current=null;}
   ipcRenderer.send('windows:activityHotOwnerReply',{requestId,method,owner:scope,result});
  });
  return true;
 }
 return Object.freeze({configureHotUpdateOwner,currentHotUpdateOwner:()=>current});
}
module.exports=Object.freeze({createBridge});
