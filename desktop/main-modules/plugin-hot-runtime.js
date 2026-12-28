'use strict';
const crypto=require('node:crypto');
const algorithm=require('../../src/core/contracts/cooperative-algorithm');
const algorithmCommitAuthority=Symbol('exact cooperative algorithm native commit');
function ordinary(m={}){
 return m.pluginType==='extension'&&!m.window&&!m.defaultSuper&&!m.workspace&&!m.tasks?.length
  &&!m.algorithmProvides?.length&&!m.dependencies?.length&&!m.pluginDependencies?.length&&!m.systemCritical;
}
const algorithmPair=(old,next)=>algorithm.requests(old)||algorithm.requests(next);
const requestsStage=(old,next)=>algorithmPair(old,next)||ordinary(old)&&ordinary(next);
const compatiblePair=(old,next)=>algorithmPair(old,next)?algorithm.compatible(old,next):ordinary(old)&&ordinary(next);
function generation(pkg){
 if(!pkg?.manifest||!pkg.files)return '';
 const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
 return crypto.createHash('sha256').update(JSON.stringify(canonical({manifest:pkg.manifest,files:pkg.files}))).digest('hex');
}
function exposed(pkg){
 return {...pkg,packageGeneration:generation(pkg)};
}
function validateLiveMode(product,event){try{return !product||['ordinary','live'].includes(product.mode(event));}catch{return false;}}
function createOwnerIdentity({primary,expectedUrl=new URL('../../src/index.html',require('node:url').pathToFileURL(__filename)).href,revoke,nonce=crypto.randomUUID}){
 const documents=new WeakMap(),expected=new URL(expectedUrl);
 return event=>{
  const win=primary(),wc=win?.webContents,frame=event?.senderFrame;
  if(win?.isDestroyed?.())return null;
  if(!wc||wc.isDestroyed()||event.sender!==wc||!frame||frame!==wc.mainFrame)return null;
  try{
   const actual=new URL(frame.url);
   if(actual.protocol!==expected.protocol||actual.pathname!==expected.pathname||actual.host!==expected.host)return null;
  }catch{return null;}
  let doc=documents.get(wc);
  if(!doc){
   doc={document:nonce()};documents.set(wc,doc);
   const invalidate=()=>{revoke(wc);doc.document=nonce();};
   wc.on('did-start-navigation',invalidate);wc.on('render-process-gone',invalidate);wc.on('destroyed',invalidate);
  }
  return {document:doc.document,owner:wc};
 };
}
// The stored ZIP profile adds canonical defaults (for example requiresCore:[]).
// Trial and subsequent renderer generations must identify that persisted model,
// not the pre-write input manifest. Only the explicit update path pays this
// extra validation; ordinary startup/enumeration hashes the model already read.
function canonicalizeStoredPackage(pkg){
 const {writePluginPackage,readValidatedPluginPackageBytes}=require('../plugin-package-reader');
 return readValidatedPluginPackageBytes(writePluginPackage(pkg));
}
function create({identify,lookup,planFor,commit,hasWindow,canonicalize=canonicalizeStoredPackage,now=Date.now,nonce=crypto.randomUUID}){
 const pending=new Map(),tickets=new Map();
 const same=(a,b)=>!!a&&!!b&&a.document===b.document&&a.owner===b.owner;
 function sweep(){
  for(const [id,row] of pending)if(now()-row.createdAt>10*60*1000){pending.delete(id);if(row.ticket)tickets.delete(row.ticket);}
 }
 function stage(event,plan,confirmedPlan){
  sweep();
  const owner=identify(event),id=String(plan?.manifest?.id||'');
  if(!id||plan.installationKind!=='external'||!plan.previousPackage||!requestsStage(plan.previousPackage.manifest,plan.manifest))return null;
  if(!owner)throw Error('Plugin hot update requires the current main document.');
  if(pending.has(id)&&pending.get(id).ticket)throw Error('Plugin hot update is already processing.');
  // No old package is modified while awaiting the renderer's idle lock.
  const old=lookup(id),before=generation(old);
  if(!before||before!==generation(plan.previousPackage)||!confirmedPlan||confirmedPlan.target!==plan.target||confirmedPlan.previousVersion!==plan.previousVersion||generation(confirmedPlan.previousPackage)!==before){
   // Preserve the install-confirmation conflict contract across the new
   // dormant hot staging path. Do not mutate the competing installation.
   throw Object.assign(Error('等待确认时插件已变更，请重新选择插件包并确认当前版本。'),{code:'PLUGIN_INSTALL_STATE_CHANGED',title:'插件版本已变更'});
  }
  const candidate=exposed(canonicalize(plan.pkg));
  if(!compatiblePair(old.manifest,candidate.manifest))throw Error('Stored plugin candidate is outside the exact hot-update scope.');
  if(candidate.manifest.version===old.manifest.version||candidate.packageGeneration===before)throw Error('Plugin hot update requires a different version.');
  pending.set(id,{owner,createdAt:now(),id,before,plan,confirmedPlan,candidate});
  return {ok:true,installationKind:'external',requiresRestart:false,stagedHotUpdate:true,package:candidate};
 }
 function begin(event,args={}){
  sweep();const row=pending.get(String(args.id||''));
  if(!row||row.ticket||!same(row.owner,identify(event))||row.candidate.manifest.version!==args.version||row.before!==args.expectedPackageGeneration
      ||generation(lookup(row.id))!==row.before||hasWindow(row.id))return null;
  const ticket=nonce();row.ticket=ticket;tickets.set(ticket,row);
  return {ticket,package:row.candidate};
 }
 function finish(event,args={}){
  sweep();const row=tickets.get(String(args.ticket||''));
  if(!row||!same(row.owner,identify(event)))return false;
  // One-use authorization; rollback only discards staged bytes, never writes old data.
  if(args.keep!==true){tickets.delete(row.ticket);row.ticket=null;return true;}
  if(generation(lookup(row.id))!==row.before||hasWindow(row.id))return false;
  const plan=planFor(row.plan.pkg);
  if(generation(plan.previousPackage)!==row.before||generation(plan.pkg)!==generation(row.plan.pkg))return false;
  commit(plan,{confirmedPlan:row.confirmedPlan,...(algorithmPair(plan.previousPackage.manifest,plan.manifest)?{algorithmAuthority:algorithmCommitAuthority}:{})});
  // Read back the actual selected native package, not the pre-write return
  // object, before declaring the committed generation to Core.
  if(generation(lookup(row.id))!==row.candidate.packageGeneration)throw Error('Plugin publication identity mismatch.');
  tickets.delete(row.ticket);row.ticket=null;pending.delete(row.id);return true;
 }
 function revoke(owner){
  for(const [id,row] of pending)if(row.owner.owner===owner){pending.delete(id);if(row.ticket)tickets.delete(row.ticket);}
 }
 return Object.freeze({stage,begin,finish,revoke,exposed});
}
module.exports=Object.freeze({create,createOwnerIdentity,validateLiveMode,ordinary,requestsStage,algorithmPair,algorithmCommitAuthority,generation,exposed,canonicalizeStoredPackage});
