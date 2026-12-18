'use strict';
// Keep the primary Studio Kernel. A dedicated renderer can report geometry and
// execute opted-in local presentation actions. No coordinates or native clicks.
const {randomUUID}=require('node:crypto');
const observerChannels=Object.freeze({inspect:'ai-controls:inspect-focused',request:'ai-controls:request',reply:'ai-controls:reply',activity:'ai-controls:activity',prepare:'ai-controls:prepare-action',commit:'ai-controls:commit-action'});
function install({ipcMain,primary,focused,bootstrap,timeoutMs=900}){
 const pending=new Map(),actions=new Map(),seen=new WeakMap(),{inspect,request,reply,prepare,commit}=observerChannels;
 const trusted=(w,owner)=>{
  if(!w||w===owner||w.isDestroyed()||!w.isVisible()||bootstrap.get(w.webContents.id)?.ownerWebContentsId!==owner.webContents.id)return false;
  try{const u=new URL(w.webContents.getURL());return u.protocol==='file:'&&u.pathname.endsWith('/src/plugin-window/index.html');}catch{return false;}
 };
 const allowedSender=(event,w)=>w&&!w.isDestroyed()&&event.sender===w.webContents&&(!event.senderFrame||event.senderFrame===w.webContents.mainFrame);
 const unavailable=reason=>({state:'unavailable',reason});
 const denied=code=>({ok:false,code});
 const idLike=v=>typeof v==='string'&&/^[.a-zA-Z0-9_:-]{1,160}$/.test(v);
 const scope=window=>{
  const spec=bootstrap.get(window?.webContents.id);
  if(!spec||spec.prewarm===true)return null;
  return {tab:spec.projectTabId,project:spec.project?.host?.projectId,owner:spec.pluginWindow?.pluginId,activityId:spec.activityId};
 };
 const matches=(a,b)=>!!a?.tab&&!!a.project&&!!a.owner&&!!a.activityId&&['tab','project','owner','activityId'].every(k=>a[k]===b?.[k]);
 const live=a=>!a.ownerWindow.isDestroyed()&&focused()===a.w&&trusted(a.w,a.ownerWindow)&&
     seen.get(a.w)?.windowId===a.intent.windowId&&matches(scope(a.w),a.intent);
 function retire(a,outcome,abort=false){
  if(!actions.delete(a.id))return;
  clearTimeout(a.timer);a.w.removeListener?.('blur',a.changed);a.w.removeListener?.('closed',a.changed);
  a.waiting?.(outcome);
  if(abort&&!a.w.isDestroyed())try{a.w.webContents.send(request,{id:a.id,kind:'cancel-action'});}catch{}
 }
 ipcMain.handle(prepare,async(event,raw={})=>{
  const ownerWindow=primary(),w=focused();
  if(!allowedSender(event,ownerWindow))return denied('WINDOW_ACTION_INVALID_SENDER');
  if(!w||w===ownerWindow||!trusted(w,ownerWindow))return denied('WINDOW_ACTION_FOCUS_CHANGED');
  if(![raw.windowId,raw.controlRef,raw.activityId,raw.actionId].every(idLike)||!/^renderer-/.test(raw.windowId)||!/^c\d+$/.test(raw.controlRef)||
     (raw.itemId&&!idLike(raw.itemId)))return denied('WINDOW_ACTION_TARGET_REQUIRED');
  const ownerScope=scope(w),frame=seen.get(w);
  if(frame?.windowId!==raw.windowId)return denied('WINDOW_ACTION_FOCUS_CHANGED');
  if(!matches(ownerScope,frame.scope)||raw.scope?.tab!==ownerScope.tab||raw.scope?.project!==ownerScope.project||raw.activityId!==ownerScope.activityId)
     return denied('WINDOW_ACTION_PROJECT_CHANGED');
  if(actions.size>=16||[...actions.values()].some(a=>a.w===w))return denied('WINDOW_ACTION_BUSY');
  const id=randomUUID(),intent={...ownerScope,windowId:raw.windowId,controlRef:raw.controlRef,actionId:raw.actionId,itemId:raw.itemId||'',
     source:raw.source==='mcp'?'mcp':'ai-agent'};
  return new Promise(resolve=>{
    const a={id,w,ownerWindow,intent,phase:'preparing',waiting:resolve};
    a.changed=()=>retire(a,denied(a.phase==='committed'?'WINDOW_ACTION_OUTCOME_UNKNOWN':'WINDOW_ACTION_FOCUS_CHANGED'),true);
    a.timer=setTimeout(()=>retire(a,denied('WINDOW_ACTION_PREPARE_TIMEOUT'),true),3500);
    actions.set(id,a);w.once?.('blur',a.changed);w.once?.('closed',a.changed);
    try{w.webContents.send(request,{id,kind:'prepare-action',...intent});}catch{a.changed();}
  });
 });
 ipcMain.handle(commit,async(event,raw={})=>{
  const a=actions.get(raw.id);
  if(!a||!allowedSender(event,a.ownerWindow)||a.phase!=='prepared')return denied('WINDOW_ACTION_NOT_PREPARED');
  if(raw.approve!==true||!live(a)){
    const outcome=denied(raw.approve!==true?'WINDOW_ACTION_PROJECT_CHANGED':'WINDOW_ACTION_FOCUS_CHANGED');
    retire(a,outcome,true);return outcome;
  }
  clearTimeout(a.timer);a.phase='committed';
  return new Promise(resolve=>{
    a.waiting=resolve;a.timer=setTimeout(()=>retire(a,denied('WINDOW_ACTION_OUTCOME_UNKNOWN'),true),5000);
    try{a.w.webContents.send(request,{kind:'commit-action',id:a.id});}catch{a.changed();}
  });
 });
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
  const a=actions.get(row.id);
  if(a){
   if(!allowedSender(event,a.w))return;
   const result=row.snapshot;
   if(a.phase==='preparing'){
     if(!live(a)){a.changed();return;}
     if(result?.state!=='prepared'){retire(a,denied(result?.code||'WINDOW_ACTION_TARGET_CHANGED'),true);return;}
     a.phase='prepared';const resolve=a.waiting;a.waiting=null;resolve({state:'prepared',id:a.id});return;
   }
   if(a.phase==='committed'){
     if(result?.ok===true)retire(a,{ok:true,windowId:a.intent.windowId,activityId:a.intent.activityId,id:a.intent.actionId,itemId:a.intent.itemId,result:result.result});
     else retire(a,denied(result?.code||'WINDOW_ACTION_OUTCOME_UNKNOWN'));
   }
   return;
  }
  const p=pending.get(row.id);if(!p||p.w.isDestroyed()||event.sender!==p.w.webContents||event.senderFrame&&event.senderFrame!==p.w.webContents.mainFrame)return;
  if(p.owner.isDestroyed()||focused()!==p.w||!trusted(p.w,p.owner)){p.finish(unavailable('focus-or-owner-changed'));return;}
  const s=row.snapshot;
  if(s?.schema!=='dkds.ui.controls.v1'||s?.frame?.kind!=='plugin-window'||!Array.isArray(s.nodes)||s.nodes.length>300){p.finish(unavailable('invalid-observation'));return;}
  const current=scope(p.w);
  if(current?.activityId===s.frame.activity&&idLike(s.frame.id))seen.set(p.w,{windowId:s.frame.id,scope:current});
  p.finish({state:'observed',snapshot:s});
 });
 return {pending:()=>pending.size};
}
function installElectron(primary,bootstrap,{ipcMain,BrowserWindow}=require('electron')){
 return install({ipcMain,primary,bootstrap,focused:()=>BrowserWindow.getFocusedWindow()});
}
module.exports={install,installElectron,observerChannels};
