'use strict';
const crypto=require('node:crypto');
const path=require('node:path');
const {fileURLToPath,pathToFileURL}=require('node:url');
const {sameOwner}=require('./auxiliary-hot-owner-transport');
const {generation,canonicalizeStoredPackage}=require('./plugin-hot-runtime');
const clone=value=>JSON.parse(JSON.stringify(value));
function isolatedSession(session,root){
 const absolute=path.resolve(root);
 session.webRequest.onBeforeRequest((details,callback)=>{
  let allow=false;
  try{
   const u=new URL(details.url);
   if(u.protocol==='file:'){
    const rel=path.relative(absolute,fileURLToPath(u));
    allow=!!rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
   }
  }catch{}
  callback({cancel:!allow});
 });
 session.on?.('will-download',event=>event.preventDefault());
 session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 session.setPermissionCheckHandler(()=>false);
}
function create({BrowserWindow,appRoot,entry,preload,ownerTransport,currentOwner,compareAndSwap,armAuthority=()=>true,finalizeAuthority=()=>true,authorityAllows=()=>true,authorizeSyntheticAction=()=>false,allowSynthetic=()=>false,canonicalize=canonicalizeStoredPackage,nonce=crypto.randomUUID,timeoutMs=5000}){
 const byWindow=new Map(),expected=pathToFileURL(entry);
 function exact(event,row){
  if(!row||row.invalid||row.win.isDestroyed()||event?.sender!==row.win.webContents||event.senderFrame!==row.win.webContents.mainFrame)return false;
  try{const u=new URL(event.senderFrame.url);return u.protocol===expected.protocol&&u.host===expected.host&&u.pathname===expected.pathname;}catch{return false;}
 }
 function lookup(event){return byWindow.get(event?.sender?.id);}
 function revokePublication(row){
  if(!row.publicationId)return;
  try{const {ticket,owner,checkpoint}=row.descriptor;row.win.webContents.send('windows:hotCandidateRevoked',{ticket,owner,checkpointReceipt:checkpoint.receipt,publicationId:row.publicationId});}catch{}
 }
 function invalidate(row){
  row.invalid=true;row.acknowledged=false;
  revokePublication(row);
  if(row.readyWait){clearTimeout(row.readyWait.timer);row.readyWait.resolve(null);row.readyWait=null;}
  if(row.decision){clearTimeout(row.decision.timer);row.decision.resolve(false);row.decision=null;}
  if(row.publication){clearTimeout(row.publication.timer);row.publication.resolve(false);row.publication=null;}
 }
 function stage({oldWindow,owner,checkpoint,pkg}){
  if(!sameOwner(owner,ownerTransport.owner(oldWindow))||!ownerTransport.reserved(oldWindow)||ownerTransport.leaseFor(oldWindow)!==checkpoint?.leaseId||
    !sameOwner(checkpoint?.owner,owner)||!sameOwner(currentOwner(owner.pluginId),owner)||typeof checkpoint.receipt!=='string'||!checkpoint.receipt||
    !Number.isSafeInteger(checkpoint.artifactRevision)||checkpoint.artifactRevision<0)throw Error('Candidate requires an exact held owner checkpoint.');
  if(allowSynthetic(pkg?.manifest)!==true||pkg?.manifest?.window?.artifactHydration==='live')throw Error('Synthetic candidate admission required.');
  const packageView=canonicalize(pkg),manifest=packageView.manifest,digest=generation(packageView);
  // This tranche is synthetic only: the production owner artifact snapshot,
  // live capability routing and final ownership registry have not been wired.
  if(allowSynthetic(manifest)!==true||manifest.window?.artifactHydration==='live')throw Error('Isolated candidate requires synthetic admission and non-live checkpoint.');
  if(manifest.id!==owner.pluginId||manifest.version===owner.version||manifest.window?.activity!==owner.activityId||!digest)throw Error('Candidate package identity mismatch.');
  const next=Object.freeze({...owner,version:String(manifest.version),sessionId:nonce(),documentGeneration:nonce()});
  const descriptor=clone({ticket:nonce(),owner:next,previousOwner:owner,pending:{version:next.version,packageDigest:digest},checkpoint});
  const partition='dkds-hot-trial-'+nonce();
  const win=new BrowserWindow({show:false,webPreferences:{preload,contextIsolation:true,nodeIntegration:false,sandbox:false,partition,webSecurity:true,allowRunningInsecureContent:false}});
  const row={win,oldWindow,descriptor,packageView,owner:next,ready:null,readyWait:null,decision:null,publication:null,publicationId:nonce(),phase:'staged',invalid:false,loaded:false,bootstrapRead:false,acknowledged:false,everPublished:false};
  const childId=win.webContents.id;byWindow.set(childId,row);
  isolatedSession(win.webContents.session,appRoot);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',event=>event.preventDefault());
  win.webContents.on('did-start-navigation',()=>{if(row.loaded||row.bootstrapRead)invalidate(row);});
  win.webContents.on('did-finish-load',()=>{row.loaded=true;});
  win.webContents.on('render-process-gone',()=>invalidate(row));
  win.on('closed',()=>{invalidate(row);byWindow.delete(childId);});
  const launch=win.loadFile(entry);row.loadPromise=Promise.resolve(launch);row.loadPromise.catch(()=>invalidate(row));
  return row;
 }
 function bootstrap(event){
  const row=lookup(event);
  if(!exact(event,row)||row.phase!=='staged'||row.bootstrapRead)return null;
  row.bootstrapRead=true;
  // Versioned package bytes and project checkpoint are copied into this new
  // document only. The old owning project/artifact store is never overwritten.
  const {owner,checkpoint}=row.descriptor,m=row.packageView.manifest;
  const project={host:{projectId:owner.projectId},plugins:{[owner.pluginId]:clone(checkpoint.pluginState)}};
  return clone({descriptor:row.descriptor,bootstrap:{activityId:owner.activityId,projectTabId:owner.tabId,project,artifactRevision:checkpoint.artifactRevision,artifactSnapshot:[],
   pluginWindow:{pluginId:m.id,version:m.version,activity:m.window.activity,packageFiles:row.packageView.files,packageManifest:m}}});
 }
 function ready(event,receipt){
  const row=lookup(event);
  if(!exact(event,row)||!row.bootstrapRead||!['staged','ready','committing','publishing'].includes(row.phase))return false;
  const d=row.descriptor;
  if(receipt?.ticket!==d.ticket||!sameOwner(receipt.owner,d.owner)||receipt.packageDigest!==d.pending.packageDigest||
   receipt.checkpointReceipt!==d.checkpoint.receipt||receipt.artifactRevision!==d.checkpoint.artifactRevision||receipt.restored!==true)return false;
  if(row.ready)return true; // exact validated Ready replay; never change phase
  row.ready=clone(receipt);row.phase='ready';
  if(row.readyWait){clearTimeout(row.readyWait.timer);row.readyWait.resolve(clone(receipt));row.readyWait=null;}
  return true;
 }
 function waitReady(row){
  if(row.invalid)return Promise.resolve(null);if(row.ready)return Promise.resolve(clone(row.ready));
  if(row.readyWait)return Promise.resolve(null);
  return new Promise(resolve=>{const timer=setTimeout(()=>{row.readyWait=null;resolve(null);},timeoutMs);row.readyWait={resolve,timer};});
 }
 function ask(row,method){
  if(row.invalid||row.decision)return Promise.resolve(false);
  const {ticket,owner,checkpoint}=row.descriptor,requestId=nonce();
  return new Promise(resolve=>{
   const timer=setTimeout(()=>{row.decision=null;resolve(false);},timeoutMs);row.decision={method,requestId,resolve,timer};
   try{row.win.webContents.send('windows:hotCandidateDecision',{method,requestId,ticket,owner,checkpointReceipt:checkpoint.receipt});}
   catch{clearTimeout(timer);row.decision=null;resolve(false);}
  });
 }
 function decisionReply(event,payload={}){
  const row=lookup(event),pending=row?.decision;
  if(!exact(event,row)||!pending||payload.requestId!==pending.requestId||payload.method!==pending.method||payload.ticket!==row.descriptor.ticket||
    !sameOwner(payload.owner,row.owner)||payload.checkpointReceipt!==row.descriptor.checkpoint.receipt)return false;
  clearTimeout(pending.timer);row.decision=null;
  pending.resolve(payload.result===true);return true;
 }
 // Local publish ACK is not yet native authority. Send an exact affirmative
 // receipt, then wait for the private renderer bridge's callback ACK while
 // native writes remain denied. Replays use the same publication identity.
 function affirm(row){
  if(row.invalid||row.publication||row.phase!=='affirming')return Promise.resolve(false);
  if(!row.publicationId)row.publicationId=nonce();
  const {ticket,owner,checkpoint}=row.descriptor,requestId=nonce(),publicationId=row.publicationId;
  return new Promise(resolve=>{
   const timer=setTimeout(()=>{row.publication=null;resolve(false);},timeoutMs);
   row.publication={requestId,publicationId,resolve,timer};
   try{row.win.webContents.send('windows:hotCandidatePublication',{requestId,publicationId,ticket,owner,checkpointReceipt:checkpoint.receipt});}
   catch{clearTimeout(timer);row.publication=null;resolve(false);}
  });
 }
 function publicationReply(event,payload={}){
  const row=lookup(event),pending=row?.publication;
  if(!exact(event,row)||!pending||payload.requestId!==pending.requestId||payload.publicationId!==pending.publicationId||
    payload.ticket!==row.descriptor.ticket||!sameOwner(payload.owner,row.owner)||payload.checkpointReceipt!==row.descriptor.checkpoint.receipt)return false;
  clearTimeout(pending.timer);row.publication=null;pending.resolve(payload.result===true);return true;
 }
 function revoke(row){
  if(!row)return false;
  invalidate(row);row.acknowledged=false;row.phase='revoked';return true;
 }
 function canWrite(event){
  const row=lookup(event);
  if(!exact(event,row)||row.phase!=='committed'||row.acknowledged!==true)return false;
  let allowed=false;
  try{allowed=sameOwner(currentOwner(row.owner.pluginId),row.owner)&&authorityAllows(row.owner,row.publicationId)===true;}catch{}
  if(!allowed)revoke(row);
  return allowed;
 }
 // Executable proof of the future SDK authority boundary: use a fixed host
 // operation/capability and the exact native owner scope, never a generic
 // write Boolean or caller-supplied authority token. Existing-result mutation
 // and deletion are deliberately not representable even in this proof.
 function authorizeBoundAction(event,request={}){
  const row=lookup(event);
  if(!canWrite(event)||!row||request.capability!=='synthetic.artifacts'||
    !['read-existing','append-new'].includes(request.operation)||typeof request.artifactId!=='string'||!request.artifactId||
    request.pluginId!==row.owner.pluginId||request.projectId!==row.owner.projectId||request.tabId!==row.owner.tabId)return false;
  try{return authorizeSyntheticAction(Object.freeze({...row.owner}),Object.freeze({capability:request.capability,operation:request.operation,artifactId:request.artifactId}))===true;}catch{return false;}
 }
 function discard(row){
  if(!row||row.everPublished||row.acknowledged||row.phase==='committed')return false;
  row.phase='discarded';invalidate(row);
  // Candidate is isolated: never run graceful plugin unload or device cleanup
  // on an aborted trial. Destroy only that candidate, never the old owner.
  if(!row.win.isDestroyed())row.win.destroy();
  return true;
 }
 function authorityInfo(row,phase){
  const d=row.descriptor;
  return {phase,ticket:d.ticket,packageDigest:d.pending.packageDigest,publicationId:row.publicationId,checkpointReceipt:d.checkpoint.receipt,artifactRevision:d.checkpoint.artifactRevision};
 }
 function oldPinned(row){
  const d=row.descriptor;
  return sameOwner(ownerTransport.owner(row.oldWindow),d.previousOwner)&&ownerTransport.reserved(row.oldWindow)&&ownerTransport.leaseFor(row.oldWindow)===d.checkpoint.leaseId;
 }
 async function commit(row){
  if(row.invalid||row.phase!=='ready'||!row.ready)return {state:'pending'};
  const {previousOwner,owner,checkpoint}=row.descriptor;
  if(!sameOwner(currentOwner(owner.pluginId),previousOwner)||!oldPinned(row)){discard(row);return {state:'rollback'};}
  const verified=await ownerTransport.call(row.oldWindow,'verifyCheckpoint',{leaseId:checkpoint.leaseId,receipt:checkpoint.receipt,artifactRevision:checkpoint.artifactRevision});
  if(verified!==true||row.invalid||!oldPinned(row)||!sameOwner(currentOwner(owner.pluginId),previousOwner)){discard(row);return {state:'rollback'};}
  // Host CAS is provisional: old owner stays pinned and candidate cannot
  // write until the exact local commit acknowledgement has arrived.
  try{if(compareAndSwap(previousOwner,owner,authorityInfo(row,'reserve'))!==true){discard(row);return {state:'rollback'};}}
  catch(error){row.phase='reconcile-required';return {state:'reconcile-required',error:String(error)};}
  row.phase='committing';
  let ack=await ask(row,'commit');
  if(!ack&&!row.invalid)ack=await ask(row,'commit'); // exact replay, no hook replay in preload
  if(ack&&sameOwner(currentOwner(owner.pluginId),owner)&&!row.invalid&&oldPinned(row)){
   row.phase='publishing';
   let published=await ask(row,'publish');
   if(!published&&!row.invalid)published=await ask(row,'publish');
   if(published&&sameOwner(currentOwner(owner.pluginId),owner)&&!row.invalid&&oldPinned(row)){
    let armed=false;
    try{armed=armAuthority(owner,authorityInfo(row,'arm'))===true;}catch(error){row.phase='reconcile-required';return {state:'reconcile-required',error:String(error)};}
    row.phase='affirming';
    let affirmative=armed?await affirm(row):false;
    if(armed&&!affirmative&&!row.invalid)affirmative=await affirm(row);
    if(affirmative&&sameOwner(currentOwner(owner.pluginId),owner)&&!row.invalid&&oldPinned(row)){
     let durable=false;
     try{
      finalizeAuthority(owner,authorityInfo(row,'finalize'));
      durable=authorityAllows(owner,row.publicationId)===true;
     }catch(error){
      // Lost durable write acknowledgement is not proof of failure. Query
      // the exact persisted authority before deciding whether to rollback.
      try{durable=authorityAllows(owner,row.publicationId)===true;}catch{}
      if(!durable){revokePublication(row);row.phase='reconcile-required';return {state:'reconcile-required',error:String(error)};}
     }
     if(durable){row.acknowledged=true;row.everPublished=true;row.phase='committed';return {state:'applied',owner,packageDigest:row.descriptor.pending.packageDigest};}
    }
    revokePublication(row);
   }
  }
  // No native capability was enabled. Revert only our exact provisional CAS;
  // uncertain authority remains inhibited, never silently reopened.
  try{if(!oldPinned(row)||compareAndSwap(owner,previousOwner,authorityInfo(row,'rollback'))!==true){row.phase='reconcile-required';return {state:'reconcile-required'};}}
  catch(error){row.phase='reconcile-required';return {state:'reconcile-required',error:String(error)};}
  discard(row);return {state:'rollback'};
 }
 return Object.freeze({stage,bootstrap,ready,waitReady,decisionReply,publicationReply,commit,discard,revoke,canWrite,authorizeBoundAction});
}
module.exports=Object.freeze({create,isolatedSession});
