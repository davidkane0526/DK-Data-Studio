(()=>{
 'use strict';
 // One TCP session shared by the communication panel and one controlling workspace at a time.
 // It knows no instrument protocol.
 function createInteractiveTcp(tcp, changed, hotTransport=null, admission=()=>true) { 
   let session=null,opening=null,closing=null,exchangeBusy=false; 
   let hotPhase=hotTransport?.staged===true?'staged':'live',held=null,candidate=null,discarded=null;
   const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
   const validOwner=o=>!!o&&keys.every(k=>typeof o[k]==='string'&&o[k]);
   const sameOwner=(a,b)=>validOwner(a)&&validOwner(b)&&keys.every(k=>a[k]===b[k]);
   const sameScope=(a,b)=>validOwner(a)&&validOwner(b)&&keys.slice(0,5).every(k=>a[k]===b[k]);
   const sameRenderer=(a,b)=>validOwner(a)&&validOwner(b)&&['ownerId','projectId','tabId','sessionId','documentGeneration'].every(k=>a[k]===b[k]);
   const sameJson=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
   const copy=v=>v===null?null:JSON.parse(JSON.stringify(v));
   function admitted(){
     if(['candidate-ack','candidate-publication-prepared','candidate-visibility-ready','candidate-visibility-finalized'].includes(hotPhase)&&candidate&&admission()===true&&hotTransport?.isPublished?.(candidate)===true)publishHotUpdate(candidate);
     if(admission()!==true||hotPhase!=='live'||(candidate&&hotTransport?.isPublished?.(candidate)!==true))throw Error('TCP owner is staged, held or retired for hot update.');
   }
   const current=()=>session?{...session,settings:{...session.settings}}:null; 
   const notify=(event,detail=current())=>changed(event,detail); 
  
   async function open(settings,owner=''){
     admitted(); 
     if(session||opening||closing)throw Error('已有 TCP 会话或连接正在切换，请先断开。'); 
     const request={...settings}; 
     let opened; 
     opening=Promise.resolve().then(()=>tcp.open(request)); 
     notify('opening'); 
     try{ 
       opened=await opening; 
       if(!opened?.sessionId)throw Error('Host 未返回 TCP 会话标识'); 
       session={...opened,settings:request,owner}; 
     }catch(error){ 
       notify('open-failed'); 
       throw error; 
     }finally{opening=null;} 
     notify('opened'); 
     return current(); 
   } 
  
   function claim({sessionId,owner}){
     admitted(); 
     if(!owner||session?.sessionId!==sessionId||closing||exchangeBusy) 
       throw Error('该 TCP 会话不存在或正在传输。'); 
     if(session.owner&&session.owner!==owner)throw Error('该 TCP 会话已由其他工作区控制。'); 
     session.owner=owner; 
     notify('claimed'); 
     return current(); 
   } 
  
   function release({sessionId,owner}){
     admitted(); 
     if(!session||session.sessionId!==sessionId||!owner||session.owner!==owner||closing)return false; 
     session.owner=''; 
     notify('released'); 
     return true; 
   } 
  
   async function close({sessionId,owner='',force=false}={}){
     admitted(); 
     if(closing)return closing; 
     if(!session||(sessionId&&sessionId!==session.sessionId))return false; 
     if(!force&&session.owner!==owner)throw Error('该 TCP 会话由设备工作区管理。'); 
     const previous=current(); 
     closing=Promise.resolve().then(()=>tcp.close({sessionId:previous.sessionId})); 
     try{return await closing;} 
     finally{ 
       session=null; 
       closing=null; 
       notify('closed',previous); 
     } 
   } 
  
   async function exchange({sessionId,owner='',...payload}){
     admitted(); 
     if(!session||session.sessionId!==sessionId||session.owner!==owner||exchangeBusy||closing) 
       throw Error('当前 TCP 会话无法传输，或正在处理其他请求。'); 
     exchangeBusy=true; 
     try{return await tcp.exchange({...payload,sessionId});} 
     finally{exchangeBusy=false;} 
   } 
  
   async function dispose(){ 
     // A held old renderer or staged candidate must not close the retained
     // native socket during teardown. Ordinary live dispose is unchanged.
     if(admission()!==true||hotPhase!=='live'||candidate&&hotTransport?.isPublished?.(candidate)!==true)return false;
     if(opening){try{await opening;}catch{}} 
     return close({force:true}); 
   } 
  
   const normal={open,current,claim,release,close,exchange,dispose,isIdle:()=>!session&&!opening&&!closing&&!exchangeBusy,isLocallyQuiescent:pluginId=>typeof pluginId==='string'&&!!pluginId&&!opening&&!closing&&!exchangeBusy&&(!session||session.owner===pluginId),isQuiescent:grant=>!opening&&!closing&&!exchangeBusy&&(grant?!!session&&session.sessionId===grant.sessionId&&session.owner===grant.claimedPluginId:!session)};
   if(!hotTransport)return normal;
   // Optional native-authenticated cooperative contract, currently fixture
   // only. No product caller supplies it. The actual native admission lease
   // must also be held, because JS busy state alone cannot prove socket idle.
   function prepareHotUpdate(providerOwner){
     const authority=hotTransport.readOwner?.();
     if(hotPhase!=='live'||!sameOwner(authority?.providerOwner,providerOwner)||!sameRenderer(providerOwner,authority?.targetOwner)||
       opening||closing||exchangeBusy||session&&session.owner!==authority.targetOwner.pluginId)return {ready:false};
     const leaseId=hotTransport.nonce?.();
     if(typeof leaseId!=='string'||!leaseId||leaseId.length>128)return {ready:false};
     const row=held={providerOwner:copy(providerOwner),targetOwner:copy(authority.targetOwner),leaseId,session:copy(current())};
     hotPhase='held';
     const release=()=>releaseHotUpdate({providerOwner:row.providerOwner,leaseId});
     return Object.freeze({ready:true,owner:copy(providerOwner),leaseId,release});
   }
   function exactHeld({providerOwner,leaseId}={}){
     return hotPhase==='held'&&held?.leaseId===leaseId&&sameOwner(held.providerOwner,providerOwner)&&
       !opening&&!closing&&!exchangeBusy&&sameJson(held.session,current());
   }
   function checkpointHotUpdate(request){
     if(!exactHeld(request))throw Error('Interactive TCP owner lease stale.');
     // In-memory witness only; native verifies actual scoped capability IDs
     // and no sockets/running exchanges with its admission mutex.
     return copy(held);
   }
   function releaseHotUpdate(request){
     if(!exactHeld(request)||hotTransport.canRelease?.(copy(held))!==true)return false;
     held=null;hotPhase='live';return true;
   }
   function retireHotUpdate(request){
     if(!exactHeld(request)||hotTransport.canRetire?.(copy(held))!==true)return false;
     held=null;hotPhase='retired';return true;
   }
   function matchesCandidate(descriptor){
     const observed=hotTransport.readCandidate?.();
     if(!descriptor||!observed||typeof descriptor.ticket!=='string'||!descriptor.ticket||
       descriptor.ticket!==observed.ticket||!sameOwner(descriptor.owner,observed.owner)||
       !sameOwner(descriptor.previousOwner,observed.previousOwner)||!sameScope(descriptor.owner,descriptor.previousOwner)||
       descriptor.owner.sessionId===descriptor.previousOwner.sessionId||descriptor.owner.documentGeneration===descriptor.previousOwner.documentGeneration||
       typeof descriptor.checkpointReceipt!=='string'||!descriptor.checkpointReceipt||descriptor.checkpointReceipt!==observed.checkpointReceipt||
       descriptor.rollbackOfTicket!==observed.rollbackOfTicket||descriptor.leaseId!==observed.leaseId||!sameJson(descriptor.session,observed.session))return false;
     const row=descriptor.session;
     return row===null||!!row&&typeof row.sessionId==='string'&&row.sessionId&&row.owner===descriptor.owner.pluginId&&row.settings&&typeof row.settings==='object'&&!Array.isArray(row.settings);
   }
   function restoreHotUpdate(descriptor){
     if(hotPhase!=='staged'||session||!matchesCandidate(descriptor))return false;
     candidate=copy(descriptor);session=copy(descriptor.session);hotPhase='candidate-restored';return true;
   }
   function acknowledgeHotUpdate(descriptor){
     if(hotPhase!=='candidate-restored'||!sameJson(candidate,descriptor)||!matchesCandidate(descriptor)||!sameJson(session,descriptor.session))return false;
     hotPhase='candidate-ack';return true;
   }
   function preparePublication(descriptor){
     if(!hotTransport.privateRequired||!['candidate-ack','candidate-publication-prepared'].includes(hotPhase)||!sameJson(candidate,descriptor)||!matchesCandidate(descriptor)||!sameJson(session,descriptor.session)||hotTransport.isPrivatePublicationAuthorized?.(descriptor)!==true)return false;
     hotPhase='candidate-publication-prepared';return true;
   }
   function prepareVisibilityPublication(descriptor){
     if(!hotTransport.visibilityRequired||!['candidate-publication-prepared','candidate-visibility-ready'].includes(hotPhase)||!sameJson(candidate,descriptor)||!matchesCandidate(descriptor)||!sameJson(session,descriptor.session)||hotTransport.isVisibilityAuthorized?.(descriptor)!==true)return false;
     hotPhase='candidate-visibility-ready';return true;
   }
   function prepareVisibilityFinalization(descriptor){
     if(!hotTransport.visibilityRequired||!['candidate-visibility-ready','candidate-visibility-finalized'].includes(hotPhase)||!sameJson(candidate,descriptor)||!matchesCandidate(descriptor)||!sameJson(session,descriptor.session)||hotTransport.isFinalizationAuthorized?.(descriptor)!==true)return false;
     hotPhase='candidate-visibility-finalized';return true;
   }
   function publishHotUpdate(descriptor){
     if(hotPhase==='live'&&sameJson(candidate,descriptor)&&hotTransport.isPublished?.(descriptor)===true)return true;
     if((hotTransport.visibilityRequired?hotPhase!=='candidate-visibility-finalized':hotTransport.privateRequired?hotPhase!=='candidate-publication-prepared':!['candidate-ack','candidate-publication-prepared'].includes(hotPhase))||!sameJson(candidate,descriptor)||!matchesCandidate(descriptor)||hotTransport.isPublished?.(descriptor)!==true)return false;
     hotPhase='live';return true;
   }
   function verifyHotUpdateCandidate(descriptor){return ['candidate-restored','candidate-ack','candidate-publication-prepared','candidate-visibility-ready','candidate-visibility-finalized','live'].includes(hotPhase)&&sameJson(candidate,descriptor)&&sameJson(session,descriptor.session)&&matchesCandidate(descriptor);}
   function rollbackHotUpdate(descriptor){
     // Exact retained candidate metadata can be discarded even after native
     // authority is revoked; this never opens or closes the socket.
     if(hotPhase==='retired'&&candidate===null)return !!discarded&&sameJson(discarded,descriptor);
     if(!['candidate-restored','candidate-ack','candidate-publication-prepared','candidate-visibility-ready','candidate-visibility-finalized'].includes(hotPhase)||!sameJson(candidate,descriptor))return false;
     discarded=copy(candidate);session=null;candidate=null;hotPhase='retired';return true;
   }
   return {...normal,prepareHotUpdate,checkpointHotUpdate,releaseHotUpdate,retireHotUpdate,restoreHotUpdate,acknowledgeHotUpdate,preparePublication,prepareVisibilityPublication,prepareVisibilityFinalization,publishHotUpdate,verifyHotUpdateCandidate,rollbackHotUpdate}; 
 }
 const api=Object.freeze({createInteractiveTcp});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 if(typeof window!=='undefined'&&window.DKDSPluginModules)window.DKDSPluginModules.define('builtin.connectivity-center','interactiveTcp',api,{replace:true});
})();
