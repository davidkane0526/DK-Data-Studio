(()=>{
 'use strict';
 // One TCP session shared by the communication panel and one controlling workspace at a time.
 // It knows no instrument protocol.
 function createInteractiveTcp(tcp, changed) { 
   let session=null,opening=null,closing=null,exchangeBusy=false; 
   const current=()=>session?{...session,settings:{...session.settings}}:null; 
   const notify=(event,detail=current())=>changed(event,detail); 
  
   async function open(settings,owner=''){ 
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
     if(!owner||session?.sessionId!==sessionId||closing||exchangeBusy) 
       throw Error('该 TCP 会话不存在或正在传输。'); 
     if(session.owner&&session.owner!==owner)throw Error('该 TCP 会话已由其他工作区控制。'); 
     session.owner=owner; 
     notify('claimed'); 
     return current(); 
   } 
  
   function release({sessionId,owner}){ 
     if(!session||session.sessionId!==sessionId||!owner||session.owner!==owner||closing)return false; 
     session.owner=''; 
     notify('released'); 
     return true; 
   } 
  
   async function close({sessionId,owner='',force=false}={}){ 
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
     if(!session||session.sessionId!==sessionId||session.owner!==owner||exchangeBusy||closing) 
       throw Error('当前 TCP 会话无法传输，或正在处理其他请求。'); 
     exchangeBusy=true; 
     try{return await tcp.exchange({...payload,sessionId});} 
     finally{exchangeBusy=false;} 
   } 
  
   async function dispose(){ 
     if(opening){try{await opening;}catch{}} 
     return close({force:true}); 
   } 
  
   return {open,current,claim,release,close,exchange,dispose}; 
 }
 const api=Object.freeze({createInteractiveTcp});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 if(typeof window!=='undefined'&&window.DKDSPluginModules)window.DKDSPluginModules.define('builtin.connectivity-center','interactiveTcp',api,{replace:true});
})();
