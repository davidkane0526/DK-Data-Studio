'use strict';
const crypto=require('node:crypto');
const OWNER_FIELDS=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const sameOwner=(a,b)=>!!a&&!!b&&OWNER_FIELDS.every(k=>typeof a[k]==='string'&&a[k]&&a[k]===b[k]);
function create({bootstrapFor,isReady,expectedUrl,nonce=crypto.randomUUID,timeoutMs=2000,dispatchWitness=null,initialDocumentIdentity=null}){
 const documents=new WeakMap(),requests=new Map(),records=new Map(),lastStatus=new WeakMap();
 const expected=new URL(expectedUrl);
 function trusted(wc){
  if(!wc||wc.isDestroyed?.()||!wc.mainFrame)return false;
  try{const u=new URL(wc.mainFrame.url);return u.protocol===expected.protocol&&u.host===expected.host&&u.pathname===expected.pathname;}catch{return false;}
 }
 function revoke(win){
  for(const [id,pending] of requests)if(pending.win===win&&['supports','currentScope'].includes(pending.method)){clearTimeout(pending.timer);requests.delete(id);pending.resolve(null);}
  const row=records.get(win);if(!row)return;
  records.delete(win);
  if(row.request){const pending=requests.get(row.request);if(pending){clearTimeout(pending.timer);requests.delete(row.request);pending.resolve(null);}}
 }
 function documentFor(win){
  let doc=documents.get(win);if(doc)return doc;
  const seed=typeof initialDocumentIdentity==='function'?initialDocumentIdentity(win):null;
  if(seed&&(!sameOwner(seed,seed)||seed.ownerId!==String(win.webContents.id)))throw Error('Invalid native live document identity.');
  doc=seed?{sessionId:seed.sessionId,documentGeneration:seed.documentGeneration,seed:{...seed}}:{sessionId:nonce(),documentGeneration:nonce()};documents.set(win,doc);
  const invalidate=()=>{revoke(win);doc.seed=null;doc.documentGeneration=nonce();};
  const onClosed=()=>revoke(win);doc.invalidate=invalidate;doc.onClosed=onClosed;
  win.webContents.on('did-start-navigation',invalidate);
  win.webContents.on('render-process-gone',invalidate);
  win.webContents.on('destroyed',invalidate);
  win.on('closed',onClosed);
  return doc;
 }
 function dispose(win){revoke(win);const doc=documents.get(win);if(!doc)return;try{for(const name of ['did-start-navigation','render-process-gone','destroyed'])win.webContents.removeListener?.(name,doc.invalidate);win.removeListener?.('closed',doc.onClosed);}catch{}documents.delete(win);}
 function owner(win){
  if(!win||win.isDestroyed()||!trusted(win.webContents)||!isReady(win))return null;
  const bootstrap=bootstrapFor(win);
  if(!bootstrap||bootstrap.prewarm===true)return null;
  const doc=documentFor(win);
  const scope={pluginId:String(bootstrap.pluginWindow?.pluginId||''),ownerId:String(bootstrap.ownerWebContentsId||''),
   projectId:String(bootstrap.project?.host?.projectId||''),tabId:String(bootstrap.projectTabId||''),
   activityId:String(bootstrap.activityId||''),sessionId:doc.sessionId,documentGeneration:doc.documentGeneration,version:String(bootstrap.pluginWindow?.version||'')};
  return OWNER_FIELDS.every(k=>scope[k])&&(!doc.seed||sameOwner(doc.seed,scope))?scope:null;
 }
 function reserved(win){return records.get(win)?.nativeHeld===true;}
 function localPending(win){return !!records.get(win)?.preflight;}
 function restoreOrdinary(win,{owner:expectedOwner,preflightId,leaseId}={}){
  const row=records.get(win);if(!row?.preflight||row.request||!row.nativeHeld||!sameOwner(owner(win),expectedOwner)||!sameOwner(row.owner,expectedOwner)||row.preflightId!==preflightId)return false;
  if(row.leaseId){if(row.leaseId!==leaseId||!['leased','reconcile-required'].includes(row.phase))return false;row.phase='local-release-ready';}
  else{if(leaseId!=null||!['preflight-native-refused','preflight-prepare-refused'].includes(row.phase))return false;row.phase='local-cancel-ready';}
  row.nativeHeld=false;return true;
 }
 const bounded=value=>typeof value==='string'?value.replace(/[\u0000-\u001f]/g,' ').slice(0,240):undefined;
 function status(win){const row=records.get(win),last=lastStatus.get(win);return {phase:row?.phase||last?.phase||'idle',reserved:reserved(win),localPending:localPending(win),requestPending:!!row?.request,reason:last?.reason,error:last?.error};}
 const supportReasons=new Set(['main-owner-not-current','target-not-active','old-target-rollback-unsupported','local-preflight-unsupported','cooperative-lease-unsupported','main-support-unavailable']);
 function support(win,scope,method){
  if(records.has(win)||[...requests.values()].some(x=>x.win===win&&['supports','currentScope'].includes(x.method)))return Promise.resolve(null);
  const requestId=nonce(),row={owner:scope,bootstrap:bootstrapFor(win)};
  return new Promise(resolve=>{
   const pending={win,row,method,resolve,timer:null};
   pending.timer=setTimeout(()=>{requests.delete(requestId);resolve(null);},timeoutMs);requests.set(requestId,pending);
   try{win.webContents.send('windows:activityHotOwnerRequest',{requestId,method,owner:scope,supportOnly:true,checkpointIdle:false,witness:null,args:{owner:scope}});}
   catch{clearTimeout(pending.timer);requests.delete(requestId);resolve(null);}
  });
 }
 function call(win,method,args={}){
  const scope=owner(win);
  if(['supports','currentScope'].includes(method))return scope?support(win,scope,method):Promise.resolve(null);
  if(!scope||!['preflight','cancelPreflight','prepare','checkpoint','verifyCheckpoint','release'].includes(method))return Promise.resolve(null);
  let row=records.get(win);
  if(method==='preflight'){
   if(row)return Promise.resolve(null);
   row={owner:scope,bootstrap:bootstrapFor(win),phase:'local-preflight',leaseId:null,request:null,preflight:true,preflightId:null,nativeHeld:false};records.set(win,row);lastStatus.delete(win);
  }else if(method==='prepare'){
   if(args.preflightId){
    if(!row?.preflight||row.request||row.nativeHeld||row.phase!=='preflight-ready'||row.preflightId!==args.preflightId||!sameOwner(row.owner,scope)||bootstrapFor(win)!==row.bootstrap)return Promise.resolve(null);
    row.phase='preparing';row.nativeHeld=true;
   }else{
    if(row)return Promise.resolve(null);
    row={owner:scope,bootstrap:bootstrapFor(win),phase:'preparing',leaseId:null,request:null,nativeHeld:true};records.set(win,row);lastStatus.delete(win);
   }
  }else if(method==='cancelPreflight'){
   if(!row?.preflight||row.request||row.nativeHeld||row.leaseId||!sameOwner(row.owner,scope)||bootstrapFor(win)!==row.bootstrap||!row.preflightId||args.preflightId!==row.preflightId||!['preflight-ready','local-cancel-ready','local-reconcile-required'].includes(row.phase))return Promise.resolve(null);
  }else if(!row||row.request||!sameOwner(row.owner,scope)||bootstrapFor(win)!==row.bootstrap||!row.leaseId||args.leaseId!==row.leaseId||(row.phase==='reconcile-required'&&method!=='release')||(row.preflight&&method==='release'&&row.nativeHeld))return Promise.resolve(null);
  let witness=null;
  if(dispatchWitness&&!['preflight','cancelPreflight'].includes(method)){try{witness=dispatchWitness(win,method,scope);}catch{}if(!witness){
   if(method==='prepare'&&row.preflight){row.phase='preflight-native-refused';lastStatus.set(win,{phase:row.phase,reason:'native-resources-busy'});return Promise.resolve({ready:false,reason:'native-resources-busy'});}
   if(method==='prepare')records.delete(win);else row.phase=row.preflight&&!row.nativeHeld?'local-reconcile-required':'reconcile-required';lastStatus.set(win,{phase:method==='prepare'?'idle':row.phase,reason:'native-resources-busy'});return Promise.resolve(method==='prepare'?{ready:false,reason:'native-resources-busy'}:null);
  }}
  const requestId=nonce();row.request=requestId;
  return new Promise(resolve=>{
   const pending={win,row,method,resolve,expired:false,timer:null};
   pending.timer=setTimeout(()=>{
    // The child might already own the lease even though the reply is late.
    // Hold the reservation; never rehydrate/close on unknown outcome.
    pending.expired=true;row.phase=row.preflight&&!row.nativeHeld?'local-reconcile-required':'reconcile-required';lastStatus.set(win,{phase:row.phase,reason:'native-owner-timeout'});resolve(null);
   },timeoutMs);
   requests.set(requestId,pending);
   try{win.webContents.send('windows:activityHotOwnerRequest',{requestId,method,owner:scope,checkpointIdle:true,witness,args:{...args,owner:scope}});}
   catch{clearTimeout(pending.timer);requests.delete(requestId);row.request=null;row.phase=row.preflight&&!row.nativeHeld?'local-reconcile-required':'reconcile-required';resolve(null);}
  });
 }
 function reply(event,payload={}){
  const pending=requests.get(String(payload.requestId||''));
  if(!pending)return false;
  const {win,row,method}=pending,wc=win.webContents;
  const current=owner(win);
  if(event?.sender!==wc||event.senderFrame!==wc.mainFrame||!trusted(wc)||!sameOwner(current,row.owner)||bootstrapFor(win)!==row.bootstrap||!sameOwner(payload.owner,row.owner)||payload.method!==method)return false;
  if(['supports','currentScope'].includes(method)){
   clearTimeout(pending.timer);requests.delete(String(payload.requestId));const result=payload.result;
   if(method==='currentScope'){const fields=['pluginId','version','projectId','tabId','activityId'];pending.resolve(result&&Object.keys(result).length===fields.length&&fields.every(k=>typeof result[k]==='string'&&result[k]===row.owner[k])?Object.fromEntries(fields.map(k=>[k,result[k]])):null);}
   else pending.resolve(result?.supported===true&&Object.keys(result).length===1?{supported:true}:result?.supported===false&&Object.keys(result).length===2&&supportReasons.has(result.reason)?{supported:false,reason:result.reason}:null);return true;
  }
  clearTimeout(pending.timer);requests.delete(row.request);row.request=null;
  const result=payload.result;
  lastStatus.set(win,{phase:row.phase,reason:bounded(result?.reason),error:bounded(result?.error)});
  if(method==='preflight'){
   if(result?.ready===true&&sameOwner(result.owner,row.owner)&&typeof result.preflightId==='string'&&result.preflightId){
    row.preflightId=result.preflightId;row.phase=pending.expired?'local-reconcile-required':'preflight-ready';
   }else if(result?.ready===false&&result.state==='reconcile-required'&&sameOwner(result.owner,row.owner)&&typeof result.preflightId==='string'&&result.preflightId){
    row.preflightId=result.preflightId;row.phase='local-reconcile-required';
   }else if(result?.ready===false&&result.state!=='reconcile-required')records.delete(win);
   else row.phase='local-reconcile-required';
  }else if(method==='cancelPreflight'){
   if(result?.state==='released'){row.phase='released';records.delete(win);}else row.phase='local-reconcile-required';
  }else if(method==='prepare'){
   if(result?.ready===true&&sameOwner(result.owner,row.owner)&&typeof result.leaseId==='string'&&result.leaseId){
    row.leaseId=result.leaseId;row.phase=pending.expired?'reconcile-required':'leased';
   }else if(result?.ready===false&&result.state==='reconcile-required'&&sameOwner(result.owner,row.owner)&&typeof result.leaseId==='string'&&result.leaseId){
    row.leaseId=result.leaseId;row.phase='reconcile-required';
   }else if(result?.ready===false&&result.state!=='reconcile-required'){if(row.preflight)row.phase='preflight-prepare-refused';else records.delete(win);}
   else row.phase='reconcile-required';
  }else if(method==='release'){
   if(result?.state==='released'){row.phase='released';records.delete(win);}else row.phase=row.preflight&&!row.nativeHeld?'local-reconcile-required':'reconcile-required';
  }else if(method==='checkpoint'){
   if(!sameOwner(result?.owner,row.owner)||result.leaseId!==row.leaseId||!result.receipt)row.phase='reconcile-required';
  }else if(method==='verifyCheckpoint'&&result!==true)row.phase='reconcile-required';
  if(!pending.expired)pending.resolve((row.phase==='reconcile-required'||row.phase==='local-reconcile-required')&&!row.preflight?null:result);
  return true;
 }
 return Object.freeze({owner,reserved,localPending,restoreOrdinary,status,call,reply,revoke,dispose,leaseFor:win=>records.get(win)?.leaseId||null,preflightFor:win=>records.get(win)?.preflightId||null});
}
module.exports=Object.freeze({create,sameOwner});
