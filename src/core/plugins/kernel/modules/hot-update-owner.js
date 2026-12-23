'use strict';
const {state,active,projectSlices}=require('./context');
const {definitionById}=require('./bootstrap');
const {lockHotUpdate}=require('./lifecycle');
const {sourceLease,verifySourceConnection}=require('./hot-update-connection');
const ownerKeys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const validOwner=x=>!!x&&ownerKeys.every(k=>typeof x[k]==='string'&&x[k].length>0);
const sameOwner=(a,b)=>validOwner(a)&&validOwner(b)&&ownerKeys.every(k=>a[k]===b[k]);
const sameScope=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((value,index)=>value===b[index]);
const validBinding=b=>validOwner(b?.owner)&&Array.isArray(b.scope)&&b.scope.length>0&&Number.isSafeInteger(b.artifactRevision)&&b.artifactRevision>=0&&b.pendingArtifacts===false;
function synchronous(value){if(value&&typeof value.then==='function')throw Error('Hot update requires synchronous owner callbacks.');return value;}
function clone(value){
 const visited=new Set();
 function check(v){
  if(v===null||typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))return;
  if(!v||typeof v!=='object'||visited.has(v)||(!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null))throw Error('Plugin checkpoint is not plain JSON.');
  visited.add(v);
  if(Array.isArray(v)){for(let i=0;i<v.length;i++){if(!Object.hasOwn(v,i))throw Error('Plugin checkpoint contains a sparse array.');check(v[i]);}}
  else for(const key of Object.keys(v)){const descriptor=Object.getOwnPropertyDescriptor(v,key);if(!Object.hasOwn(descriptor,'value'))throw Error('Plugin checkpoint contains an accessor.');check(descriptor.value);}
  visited.delete(v);
 }
 check(value);return JSON.parse(JSON.stringify(value));
}
// The plugin's prepare hook is an idle/start-inhibition lease, never a
// teardown/stop probe. Only the native-authenticated auxiliary transport
// receives this controller; it is not included in the Plugin SDK facade.
function create({readBinding,inspect,lock,freeze,snapshot,nonce,verifyConnection}){
 let held=null,lastReleased=null;
 function matches(owner,leaseId){return held&&held.leaseId===leaseId&&sameOwner(held.owner,owner);}
 function bindingStill(row){
  const now=readBinding(),target=inspect(row.owner);
  return validBinding(now)&&sameOwner(row.owner,now.owner)&&sameScope(row.binding.scope,now.scope)&&
   row.binding.artifactRevision===now.artifactRevision&&target?.instance===row.target.instance&&target?.version===row.owner.version&&(!row.connection||row.connection.verify()===true);
 }
 function releaseSteps(row){
  // Release callbacks are individually idempotent and retried only if they
  // failed. Keep the Core lifecycle lock until all inhibition is reconciled.
  for(const key of ['pluginRelease','uiRelease','unlock']){
   if(!row[key])continue;
   try{const result=synchronous(row[key]());if(key!=='uiRelease'&&result===false)throw Error('Owner release was refused.');row[key]=null;}
   catch(error){return {state:'reconcile-required',error:row.privateConnectionRequested?'Private connection release requires reconciliation.':String(error)};}
  }
  lastReleased={owner:row.owner,leaseId:row.leaseId};held=null;
  return {state:'released'};
 }
 function prepare(request){
  if(held)return {ready:false,reason:'lease-held'};
  const binding=readBinding();
  if(!validBinding(binding)||!sameOwner(binding.owner,request))return {ready:false,reason:'owner-not-current-or-checkpoint-pending'};
  const owner=Object.freeze(Object.fromEntries(ownerKeys.map(k=>[k,binding.owner[k]])));
  const target=inspect(owner);
  if(target?.version!==owner.version||typeof target.instance?.prepareHotUpdate!=='function')return {ready:false,reason:'cooperative-lease-unsupported'};
  const leaseId=nonce();if(typeof leaseId!=='string'||!leaseId)throw Error('Owner lease identity unavailable.');
  const unlock=lock(owner.pluginId);
  if(typeof unlock!=='function')return {ready:false,reason:'lifecycle-busy'};
  const row=held={owner,binding:{...binding,scope:binding.scope.slice()},target,leaseId,unlock,pluginRelease:null,uiRelease:null,checkpoint:null,connection:null,privateConnectionRequested:false};
  try{
   const uiRelease=synchronous(freeze(owner));
   if(typeof uiRelease!=='function')throw Error('Owner UI cannot be frozen.');
   row.uiRelease=uiRelease;
   const lease=synchronous(target.instance.prepareHotUpdate(owner));
   if(typeof lease?.release==='function')row.pluginRelease=()=>lease.release();
   if(lease?.connectionAdoption!=null){row.privateConnectionRequested=true;row.connection=sourceLease(lease,owner,verifyConnection);}
   if(lease?.ready!==true||!sameOwner(lease.owner,owner)||!row.pluginRelease||!bindingStill(row)){
    const result=releaseSteps(row);
    return result.state==='released'?{ready:false,reason:'deferred-active'}:{ready:false,owner,leaseId:row.leaseId,...result};
   }
   return {ready:true,owner,leaseId:row.leaseId,...(row.connection?{connectionAdoption:row.connection.copy()}:{})};
  }catch(error){
   const result=releaseSteps(row);
   return result.state==='released'?{ready:false,reason:'deferred-active',error:row.privateConnectionRequested?'Private connection adoption deferred.':String(error)}:{ready:false,owner,leaseId:row.leaseId,...result};
  }
 }
 function checkpoint({owner,leaseId}={}){
  if(!matches(owner,leaseId)||!held.pluginRelease||!bindingStill(held))throw Error('Owner hot-update lease is stale.');
  if(held.checkpoint)return clone(held.checkpoint);
  const pluginState=clone(synchronous(snapshot(held.owner)));
  if(!bindingStill(held))throw Error('Owner changed during hot-update checkpoint.');
  held.checkpoint={owner:held.owner,leaseId,receipt:nonce(),artifactRevision:held.binding.artifactRevision,pluginState};
  return clone(held.checkpoint);
 }
 function verifyCheckpoint({owner,leaseId,receipt,artifactRevision}={}){
  if(!matches(owner,leaseId)||!held.pluginRelease||held.checkpoint?.receipt!==receipt||held.checkpoint.artifactRevision!==artifactRevision||!bindingStill(held))return false;
  const fresh=clone(synchronous(snapshot(held.owner)));
  return bindingStill(held)&&JSON.stringify(fresh)===JSON.stringify(held.checkpoint.pluginState);
 }
 function release({owner,leaseId}={}){
  if(!matches(owner,leaseId)){
   if(lastReleased?.leaseId===leaseId&&sameOwner(lastReleased.owner,owner))return {state:'released'};
   return {state:'stale'};
  }
  return releaseSteps(held);
 }
 return Object.freeze({prepare,checkpoint,verifyCheckpoint,release});
}
function capturePluginSlice(owner,host){
 const tab=host.getActiveProjectTab?.();
 if(tab?.id!==owner.tabId||tab?.projectId!==owner.projectId)throw Error('Owner project switched.');
 const slices=projectSlices.get(owner.pluginId);
 const persisted=tab.pluginState?.[owner.pluginId];
 if(!slices?.size)return persisted===undefined?null:clone(persisted);
 const out=persisted===undefined?{}:clone(persisted);
 if(!out||Array.isArray(out)||typeof out!=='object')throw Error('Plugin checkpoint namespace is invalid.');
 for(const [key,hooks] of slices){
  if(typeof hooks.serialize==='function'){
   const value=synchronous(hooks.serialize());
   if(value===undefined)throw Error('Plugin slice checkpoint is incomplete.');
   out[key]=clone(value);
  }
 }
 return Object.keys(out).length?out:(persisted===undefined?null:clone(persisted));
}
function bind(host){
 if(host?.isAuxiliaryWindow!==true||typeof host.registerHotUpdateOwner!=='function'||
    typeof host.readHotUpdateOwner!=='function'||typeof host.freezeHotUpdateOwner!=='function')return false;
 const inspect=owner=>{
  if(state.host!==host)return null;
  const definition=definitionById(owner.pluginId),row=active.get(owner.pluginId),tab=host.getActiveProjectTab?.();
  if(!definition||row?.manifest!==definition.manifest||tab?.id!==owner.tabId||tab?.projectId!==owner.projectId||
     definition.manifest.window?.activity!==owner.activityId||state.activeActivityId!==owner.activityId)return null;
  return {instance:row.instance,version:definition.manifest.version};
 };
 const controller=create({readBinding:()=>host.readHotUpdateOwner(),inspect,lock:lockHotUpdate,
  freeze:owner=>host.freezeHotUpdateOwner(owner),snapshot:owner=>capturePluginSlice(owner,host),nonce:()=>window.crypto.randomUUID(),verifyConnection:(owner,witness)=>state.host===host&&verifySourceConnection(host,owner,witness)});
 host.registerHotUpdateOwner(controller);
 return true;
}
module.exports=Object.freeze({create,bind,capturePluginSlice});
