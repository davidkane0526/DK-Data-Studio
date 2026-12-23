(()=>{
 'use strict';
 const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
 const valid=o=>!!o&&keys.every(k=>typeof o[k]==='string'&&o[k]);
 const same=(a,b)=>valid(a)&&valid(b)&&keys.every(k=>a[k]===b[k]);
 const sameRenderer=(a,b)=>valid(a)&&valid(b)&&['ownerId','projectId','tabId','sessionId','documentGeneration'].every(k=>a[k]===b[k]);
 const copy=v=>JSON.parse(JSON.stringify(v));
 const localReasons=new Set(['local-auxiliary-context','local-settings-visible','local-chat-visible','local-settings-draft','local-ai-task-active','local-mcp-active','local-ai-completion-pending','local-chat-draft-or-private-turn','local-tcp-session-or-draft','local-smb-task-or-draft','local-document-task-or-draft']);
 function create({staged=()=>false,native=()=>null,localIdle=()=>false,localReason=()=>null,acquire=()=>null,localPreflight=()=>null,nonce=()=>globalThis.crypto.randomUUID()}={}){
   let held=null,retired=false,operations=0,queued=0;
   const blocked=()=>retired||!!held||staged();
   const operation=fn=>function(...args){
     if(blocked())throw Error('Connectivity is paused for a plugin update.');
     operations++;let result;try{result=fn.apply(this,args);}catch(e){operations--;throw e;}
     if(result&&typeof result.then==='function')return Promise.resolve(result).finally(()=>operations--);
     operations--;return result;
   };
   const run=fn=>blocked()?undefined:operation(fn)();
   const guardedDom=source=>new Proxy({}, {get(_target,key){
     const value=source[key];if(typeof value!=='function')return value;
     if(key==='on')return (node,event,callback,...args)=>value.call(source,node,event,function(...input){if(!blocked())return operation(callback).apply(this,input);},...args);
     if(key==='frame'||key==='microtask'||key==='timeout'){
       return (callback,...args)=>{if(blocked())return 0;queued++;let pending=true;const finish=()=>{if(pending){pending=false;queued--;}};
         try{const result=value.call(source,(...input)=>{try{if(!blocked())return operation(callback)(...input);}finally{finish();}},...args);
           return typeof result==='function'?()=>{try{return result();}finally{finish();}}:result;
         }catch(e){finish();throw e;}};
     }
     if(key==='interval')return (callback,...args)=>value.call(source,(...input)=>{if(!blocked())return operation(callback)(...input);},...args);
     return value.bind(source);
   }});
   const guardedServices=source=>{
     const pure={agent:new Set(['presets','loadSettings','captureProjectScope','renderAdvancedControls']),mcp:new Set(['loadSettings'])};
     const groups={};
     for(const name of ['tcp','smb','agent','mcp']){
       const target=source[name];if(!target)continue;
       const group={};for(const key of Reflect.ownKeys(target)){const d=Object.getOwnPropertyDescriptor(target,key);Object.defineProperty(group,key,{enumerable:!!d.enumerable,get(){const value=target[key];if(typeof value!=='function')return value;const bound=value.bind(target);return pure[name]?.has(key)?bound:operation(bound);}});}groups[name]=Object.freeze(group);
     }
     return new Proxy({}, {get(_target,key){return groups[key]||source[key];}});
   };
   const idle=witness=>{try{return !retired&&!operations&&!queued&&localIdle(witness)===true;}catch{return false;}};
   const defer=reason=>({ready:false,reason});
   function preflight(request,{targetOwner}={}){
     if(blocked())return defer('local-admission-held-or-staged');
     if(operations)return defer('local-operations-in-flight');
     if(queued)return defer('local-callbacks-pending');
     if(request?.pluginId!=='builtin.connectivity-center'||!sameRenderer(request,targetOwner))return defer('provider-owner-invalid');
     let local;try{local=localPreflight(targetOwner);}catch{return defer('local-state-unavailable');}
     if(!local||typeof local.verify!=='function'){let reason;try{reason=localReason(null,targetOwner);}catch{}return defer(localReasons.has(reason)?reason:'local-state-unavailable');}
     const preflightId=nonce();if(typeof preflightId!=='string'||!preflightId||preflightId.length>128)return defer('local-state-unavailable');
     const row=held={phase:'preflight',owner:copy(request),targetOwner:copy(targetOwner),preflightId,local};
     const verify=()=>{try{return held===row&&!retired&&!staged()&&!operations&&!queued&&local.verify()===true;}catch{return false;}};
     return {ready:verify(),owner:row.owner,preflightId,verify,release(){if(held!==row)return false;held=null;return true;}};
   }
   function prepare(request,preflightId){
     const prior=preflightId===undefined?null:held;
     if(prior){if(prior.phase!=='preflight'||prior.preflightId!==preflightId||!same(prior.owner,request)||retired||staged()||operations||queued||prior.local.verify()!==true)return defer('local-admission-held-or-staged');}
     else if(preflightId!==undefined||blocked())return defer('local-admission-held-or-staged');
     if(operations)return defer('local-operations-in-flight');
     if(queued)return defer('local-callbacks-pending');
     if(request?.pluginId!=='builtin.connectivity-center'||!valid(request))return defer('provider-owner-invalid');
     let receipt,witness;
     try{receipt=native();witness=receipt?.readIdle?.();}catch{return defer('native-receipt-unavailable');}
     if(!receipt||!witness)return defer('native-receipt-unavailable');
     if(prior&&!same(witness.owner,prior.targetOwner))return defer('native-idle-witness-invalid');
     try{if(witness.provider?.pluginId!==request.pluginId||witness.provider?.version!==request.version||!sameRenderer(witness.owner,request)||receipt.verifyIdle?.(witness)!==true)return defer('native-idle-witness-invalid');}catch{return defer('native-idle-witness-invalid');}
     if(!idle(witness)){let reason;try{reason=localReason(witness);}catch{}return defer(localReasons.has(reason)?reason:'local-state-unavailable');}
     const local=acquire(request,witness,receipt);
     if(local&&local.ready!==true)return defer('local-interactive-lease-refused');
     if(witness.allowedSession&&!local)return defer('local-interactive-session-unavailable');
     const row=held={phase:'native',owner:copy(request),witness:copy(witness),receipt,local};
     const verify=()=>{try{return held===row&&idle(row.witness)&&receipt.verifyIdle?.(copy(row.witness))===true&&(!local||local.verify()===true);}catch{return false;}};
     const result={ready:true,owner:row.owner,...(prior?{preflightId:prior.preflightId}:{}),connectivityWitness:copy(row.witness),...(row.witness.allowedSession&&local?.witness?{connectivityAdoption:copy(local.witness)}:{}),verify,
       release(){
         if(held!==row)return false;
         if(receipt.canRetire?.(copy(row.witness))===true){if(local&&local.retire()!==true)return false;retired=true;held=null;return true;}
         if(receipt.canRelease?.(copy(row.witness))!==true||local&&local.release()!==true)return false;
         held=null;return true;
       }};
     // A refused post-acquire check must retain the handle until the native
     // abort path releases the exact provider lease. Core receives release.
     if(!verify()||row.witness.allowedSession&&!local?.witness){result.ready=false;result.reason='local-post-lease-verification-refused';}
     return result;
   }
   return Object.freeze({blocked,operation,run,guardedDom,guardedServices,preflight,prepare,debug:()=>({operations,queued,retired,held:!!held})});
 }
 const api=Object.freeze({create});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 if(typeof window!=='undefined'&&window.DKDSPluginModules)window.DKDSPluginModules.define('builtin.connectivity-center','hotAdmission',api,{replace:true});
})();
