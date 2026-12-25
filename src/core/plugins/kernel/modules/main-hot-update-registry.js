'use strict';
const {state,active}=require('./context');
const {definitionById}=require('./bootstrap');
const {eventEmit}=require('./events/history');
const ownerKeys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const valid=o=>!!o&&ownerKeys.every(k=>typeof o[k]==='string'&&o[k]);
const same=(a,b)=>valid(a)&&valid(b)&&ownerKeys.every(k=>a[k]===b[k]);
const canonical=v=>v===undefined?'undefined':JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const copy=v=>JSON.parse(canonical(v));
function freeze(v){if(v&&typeof v==='object'){for(const value of Object.values(v))freeze(value);Object.freeze(v);}return v;}
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const routeFields=['name','description','icon','pluginType','window','workspace','defaultSuper','systemCritical','enabled','order','capabilities','pluginDependencies','algorithmProvides','data'];
function compatible(old,next){
 return old?.id===next?.id&&old.pluginType===next.pluginType&&old.window?.activity&&old.workspace?.role==='top'&&
 !old.defaultSuper&&!next.defaultSuper&&!old.systemCritical&&!next.systemCritical&&
 routeFields.every(key=>canonical(old[key])===canonical(next[key]));
}
function matchesDescriptor(a,b){
 return !!a&&!!b&&a.ticket===b.ticket&&same(a.owner,b.owner)&&same(a.previousOwner,b.previousOwner)&&
 a.packageDigest===b.packageDigest&&a.checkpointReceipt===b.checkpointReceipt&&a.artifactRevision===b.artifactRevision&&canonical(a.manifest)===canonical(b.manifest);
}
// A dedicated route is registration metadata ONLY. It does not execute or
// replace the main renderer's registered definition/factory/instance.
function create({inspect,captureTabs,captureRoute,lock,nativeStatus,changed=()=>{}}){
 const staged=new Map(),published=new Map();
 function notify(id){try{changed(id);}catch{}}
 async function stage(candidate){
  const id=candidate?.owner?.pluginId;if(!id||staged.has(id))return {state:'pending',reason:'transaction-in-flight'};
  const old=inspect(id);
  if(!old||old.active||old.super)return {state:'deferred-active',reason:'main-runtime-not-registration-only'};
  const previous=published.get(id),oldManifest=previous?.manifest||old.manifest;
  if(!valid(candidate.owner)||!valid(candidate.previousOwner)||!ownerKeys.slice(0,5).every(k=>candidate.owner[k]===candidate.previousOwner[k])||
     candidate.owner.sessionId===candidate.previousOwner.sessionId||candidate.owner.documentGeneration===candidate.previousOwner.documentGeneration||
     candidate.previousOwner.version!==oldManifest.version||candidate.owner.version===oldManifest.version||candidate.manifest?.version!==candidate.owner.version||candidate.manifest?.id!==id||
     !digest(candidate.packageDigest)||typeof candidate.ticket!=='string'||!candidate.ticket||typeof candidate.checkpointReceipt!=='string'||!candidate.checkpointReceipt||
     !Number.isSafeInteger(candidate.artifactRevision)||candidate.artifactRevision<0||!compatible(oldManifest,candidate.manifest))return {state:'deferred-unsupported'};
  const unlock=lock(id);if(typeof unlock!=='function')return {state:'deferred-active'};
  const descriptor=copy(candidate),record={id,descriptor,old,previous,unlock,witness:null};
  staged.set(id,record);
  try{
   const status=await nativeStatus(descriptor);
   if(!matchesDescriptor(descriptor,status)||!['staged','ready','commit-reserved','publish-reserved'].includes(status.state)||status.isolationProven!==true)throw Error('Native candidate reservation is not exact.');
   if(inspect(id)?.definition!==old.definition||inspect(id)?.active||inspect(id)?.projection!==old.projection)throw Error('Main definition changed.');
   // Native TOP publication needs only this owner route. Unrelated tabs
   // are not part of a registration-only metadata CAS.
   const witness=typeof captureRoute==='function'?captureRoute(descriptor):captureTabs();if(!witness||typeof witness.verify!=='function'||witness.verify()!==true||!witness.tabs?.some(tab=>tab.id===descriptor.previousOwner.tabId&&tab.projectId===descriptor.previousOwner.projectId))throw Error('Main workspace checkpoint unavailable.');
   record.witness=witness;notify(id);return {state:'ready',ticket:descriptor.ticket,workspaceVersion:descriptor.owner.version};
  }catch(error){staged.delete(id);unlock();notify(id);return {state:'deferred-unsupported',error:String(error)};}
 }
 function verify(id,ticket){
  const row=staged.get(id),current=inspect(id);
  return !!row&&row.descriptor.ticket===ticket&&!!row.witness&&current?.definition===row.old.definition&&current.projection===row.old.projection&&!current.active&&!current.super&&row.witness.verify()===true;
 }
 async function commit(id,ticket){
  const row=staged.get(id);
  if(!row||row.descriptor.ticket!==ticket)return {state:'stale'};
  if(!verify(id,ticket))return {state:'reconcile-required',reason:'main-workspace-changed'};
  const status=await nativeStatus(row.descriptor);
  if(!matchesDescriptor(row.descriptor,status)||status.state!=='published'||status.isolationProven!==true||!verify(id,ticket))return {state:'reconcile-required',reason:'native-publication-not-exact'};
  const value=Object.freeze({manifest:freeze(copy(row.descriptor.manifest)),workspaceVersion:row.descriptor.owner.version,packageDigest:row.descriptor.packageDigest,
   owner:Object.freeze(copy(row.descriptor.owner)),ticket,mainVersion:row.old.manifest.version});
  published.set(id,value);staged.delete(id);row.unlock();notify(id);return {state:'applied',...value};
 }
 async function rollback(id,ticket){
  const row=staged.get(id);if(!row||row.descriptor.ticket!==ticket)return false;
  const status=await nativeStatus(row.descriptor);
  if(!matchesDescriptor(row.descriptor,status)||!['rolled-back','discarded','failed'].includes(status.state))return false;
  staged.delete(id);row.unlock();notify(id);return true;
 }
 const current=id=>published.get(id)||null;
 const pending=id=>staged.get(id)?{ticket:staged.get(id).descriptor.ticket,workspacePendingVersion:staged.get(id).descriptor.owner.version}:null;
 return Object.freeze({stage,verify,commit,rollback,current,pending});
}
let registry=null;
function bind(host,lockHotUpdate){
 if(host?.isAuxiliaryWindow!==false||typeof host.registerMainWorkspaceHotUpdate!=='function'||typeof host.captureMainHotUpdateTabs!=='function'||typeof host.mainHotUpdateNativeStatus!=='function'||typeof lockHotUpdate!=='function')return false;
 const inspect=id=>{const definition=definitionById(id),row=active.get(id),projection=row?.registrationOnly===true?row:null;return definition&&{definition,manifest:definition.manifest,active:!!row&&!projection,projection,super:state.superPluginId===id};};
 registry=create({inspect,captureTabs:()=>host.captureMainHotUpdateTabs(false),captureRoute:typeof host.captureMainWorkspaceRoute==='function'?descriptor=>host.captureMainWorkspaceRoute(descriptor):undefined,lock:lockHotUpdate,nativeStatus:candidate=>host.mainHotUpdateNativeStatus(candidate),
 changed:()=>eventEmit('plugin:manager-changed',{})});
 host.registerMainWorkspaceHotUpdate(registry);return true;
}
function workspaceRoute(id){return registry?.current(id)||null;}
function workspacePending(id){return registry?.pending(id)||null;}
module.exports=Object.freeze({create,bind,workspaceRoute,workspacePending});
