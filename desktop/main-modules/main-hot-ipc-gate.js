'use strict';
// Route every IPC registered by the real main host through the exact native
// hot-document authority. Outside an explicitly scoped trial, legacy behavior
// is unchanged. A staged renderer gets only an audited immutable read set;
// the private handshake itself is installed on the raw IPC separately.
const STAGED_READS=new Set(['plugins:listExternal','plugins:listOverrides','plugins:readBuiltinScript','windows:listPluginWindows','system:getAppearanceTheme','system:getRuntimeStatus','system:getDevToolsState']);
function create({ipcMain,mode,stagedExternalPackages,stagedOverridePackages,stagedPluginWindows}){
 const wrappers=new Map(),inflight=new Map();let resourceEpoch=0;
 const kind=channel=>channel.startsWith('tcp:')?'tcpOperations':channel.startsWith('smb:')?'smbOperations':channel.startsWith('mcp:')?'mcpRequests':channel.startsWith('agent:')?'aiRequests':channel.startsWith('lanweb:')?'other':null;
 function tracked(channel,invoke){const k=kind(channel);if(!k)return invoke();resourceEpoch++;inflight.set(k,(inflight.get(k)||0)+1);try{const value=invoke();if(value&&typeof value.then==='function')return Promise.resolve(value).finally(()=>inflight.set(k,inflight.get(k)-1));inflight.set(k,inflight.get(k)-1);return value;}catch(error){inflight.set(k,inflight.get(k)-1);throw error;}}
 const counts=()=>({resourceEpoch,counts:Object.fromEntries(inflight)});
 function authorize(event,channel,invoke){
  const state=mode(event);
  if(state==='ordinary'||state==='live')return tracked(channel,invoke);
  if(state==='staged'&&STAGED_READS.has(channel)){
   if(channel==='plugins:listExternal')return stagedExternalPackages(event);
   if(channel==='plugins:listOverrides'&&stagedOverridePackages)return stagedOverridePackages(event,invoke);
   if(channel==='windows:listPluginWindows'&&stagedPluginWindows)return stagedPluginWindows(event);
   return invoke();
  }
  throw Error('Main hot-update document has no authority for '+channel);
 }
 function listener(channel,handler,once=false){
  const wrapped=(event,...args)=>{
   let state;try{state=mode(event);}catch{return;}
   if(state==='ordinary'||state==='live'){if(once)api.removeListener(channel,handler);return tracked(channel,()=>handler(event,...args));}
   // Denied staged sends have no effect.
  };
  if(!wrappers.has(channel))wrappers.set(channel,new Map());
  const rows=wrappers.get(channel);if(rows.has(handler))throw Error('Duplicate gated IPC listener: '+channel);
  rows.set(handler,wrapped);ipcMain.on(channel,wrapped);return api;
 }
 const api=Object.freeze({
  counts,
  handle:(channel,handler)=>ipcMain.handle(channel,(event,...args)=>authorize(event,channel,()=>handler(event,...args))),
  removeHandler:channel=>ipcMain.removeHandler(channel),
  on:(channel,handler)=>listener(channel,handler),
  once:(channel,handler)=>listener(channel,handler,true),
  removeListener:(channel,handler)=>{const rows=wrappers.get(channel),wrapped=rows?.get(handler);if(wrapped){ipcMain.removeListener(channel,wrapped);rows.delete(handler);}return api;},
  off:(channel,handler)=>api.removeListener(channel,handler)
 });
 return api;
}
module.exports=Object.freeze({create});
