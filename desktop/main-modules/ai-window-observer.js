'use strict';
// The primary owns every mutation. This broker only asks its focused, visible
// local plugin window for a bounded observation. It cannot execute JS or clicks.
const {randomUUID}=require('node:crypto');
const observerChannels=Object.freeze({inspect:'ai-controls:inspect-focused',request:'ai-controls:request',reply:'ai-controls:reply',activity:'ai-controls:activity'});
function install({ipcMain,primary,focused,bootstrap,timeoutMs=900}){
 const pending=new Map(),{inspect,request,reply}=observerChannels;
 const trusted=(w,owner)=>{
  if(!w||w===owner||w.isDestroyed()||!w.isVisible()||bootstrap.get(w.webContents.id)?.ownerWebContentsId!==owner.webContents.id)return false;
  try{const u=new URL(w.webContents.getURL());return u.protocol==='file:'&&u.pathname.endsWith('/src/plugin-window/index.html');}catch{return false;}
 };
 const unavailable=reason=>({state:'unavailable',reason});
 ipcMain.handle(inspect,async(event,raw={})=>{
  const owner=primary();
  if(!owner||owner.isDestroyed()||event.sender!==owner.webContents||event.senderFrame&&event.senderFrame!==owner.webContents.mainFrame)throw Error('Only the primary renderer may observe its plugin window.');
  const w=focused();if(!w||w===owner)return {state:'use-current'};
  if(!trusted(w,owner))return unavailable('focused-window-not-owned');
  if(pending.size>=16)return unavailable('window-observer-busy');
  const args={limit:Math.min(300,Math.max(1,Math.floor(Number(raw.limit)||100))),offset:Math.min(50000,Math.max(0,Math.floor(Number(raw.offset)||0))),
    includeOffscreen:raw.includeOffscreen===true,semantic:String(raw.semantic||'').slice(0,96)};
  const id=randomUUID();
  return new Promise(resolve=>{
   const finish=value=>{const p=pending.get(id);if(!p)return;clearTimeout(p.timer);pending.delete(id);resolve(value);};
   pending.set(id,{owner,w,finish,timer:setTimeout(()=>finish(unavailable('window-did-not-answer')),timeoutMs)});
   try{w.webContents.send(request,{id,args,source:raw.source==='mcp'?'mcp':'ai-agent'});}catch{finish(unavailable('window-closed'));}
  });
 });
 // When the user is looking at a plugin window, identify work done in the primary
 // as such. No arguments, results, coordinates or pointer commands cross this path.
 ipcMain.on(observerChannels.activity,(event,row={})=>{
  const owner=primary(),w=focused();
  if(!owner||owner.isDestroyed()||event.sender!==owner.webContents||event.senderFrame&&event.senderFrame!==owner.webContents.mainFrame||!trusted(w,owner))return;
  if(!/^[a-zA-Z][a-zA-Z0-9_.:-]{0,99}$/.test(row.id||'')||!Number.isSafeInteger(row.operationId)||row.id==='ui.controls.tree')return;
  const item={id:row.id,source:row.source==='ai-agent'?'ai-agent':'mcp',phase:row.phase,operationId:row.operationId};
  if(row.phase==='related'){
   // Scope by the actual owner tab and plugin, not a similarly named button in a different project.
   const spec=bootstrap.get(w.webContents.id),rel=row.related;
   if(!spec?.projectTabId||!spec.pluginWindow?.pluginId||rel?.tab!==spec.projectTabId||!spec.project?.host?.projectId||rel?.project!==spec.project.host.projectId||rel?.owner!==spec.pluginWindow.pluginId||!/^[-.a-zA-Z0-9_:]{1,128}$/.test(rel?.key||''))return;
   item.key=rel.key;
  }else if(!['start','target','background','done','error','pending','cancelled'].includes(row.phase))return;
  try{w.webContents.send(observerChannels.activity,item);}catch{}
 });
 ipcMain.on(reply,(event,row={})=>{
  const p=pending.get(row.id);if(!p||p.w.isDestroyed()||event.sender!==p.w.webContents||event.senderFrame&&event.senderFrame!==p.w.webContents.mainFrame)return;
  if(p.owner.isDestroyed()||focused()!==p.w||!trusted(p.w,p.owner)){p.finish(unavailable('focus-or-owner-changed'));return;}
  const s=row.snapshot;
  if(s?.schema!=='dkds.ui.controls.v1'||s?.frame?.kind!=='plugin-window'||!Array.isArray(s.nodes)||s.nodes.length>300){p.finish(unavailable('invalid-observation'));return;}
  p.finish({state:'observed',snapshot:s});
 });
 return {pending:()=>pending.size};
}
function installElectron(primary,bootstrap,{ipcMain,BrowserWindow}=require('electron')){
 return install({ipcMain,primary,bootstrap,focused:()=>BrowserWindow.getFocusedWindow()});
}
module.exports={install,installElectron,observerChannels};
