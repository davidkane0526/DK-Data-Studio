// Borrow the focused plugin renderer for semantic presentation, never a second
// Studio Kernel or an arbitrary event dispatcher.
(()=>{
 const bridge=window.electronAPI?.aiControlWindows;
 if(!bridge||!window.DKDSAIControls)return;
 let currentScope=()=>null;
 const waiting=new Map();
 window.DKDSAIPluginWindowObserver=Object.freeze({configure:get=>{currentScope=get;}});
 const cancelled=code=>Object.assign(Error(code),{name:'AbortError',code});
 const denied=code=>({ok:false,code});
 async function presentAction(request){
  const {id}=request,controls=window.DKDSAIWindowActions;
  if(!controls||waiting.has(id))return bridge.reply(id,denied('WINDOW_ACTIONS_UNAVAILABLE'));
  const target=()=>controls.localTarget(request,()=>{
   const snapshot=currentScope();
   if(!snapshot)return null;
   const [bootstrap,project]=snapshot;
   return {owner:bootstrap?.pluginWindow?.pluginId,tab:bootstrap?.projectTabId,project:project.host?.projectId,activity:window.DKDSPlugins?.activities?.active?.()};
  });
  if(!target())return bridge.reply(id,denied('WINDOW_ACTION_TARGET_CHANGED'));
  let settle;
  const decision=new Promise(resolve=>{settle=resolve;});
  waiting.set(id,settle);
  const timer=setTimeout(()=>settle(false),4800);
  try{
   const result=await window.DKDSAiPresence.run('ui.action.invoke',{id:request.actionId,activityId:request.activityId},false,async()=>{
    if(!target())throw cancelled('WINDOW_ACTION_TARGET_CHANGED');
    bridge.reply(id,{state:'prepared'});
    if(!await decision)throw cancelled('WINDOW_ACTION_CANCELLED');
    // Invoke the exact Unit's registered handler, without creating mouse events.
    const hit=target();
    if(!hit)throw cancelled('WINDOW_ACTION_TARGET_CHANGED');
    const actual=controls.receipt(await hit.row.invoke(request.itemId));
    if(!actual)throw Error('WINDOW_ACTION_REJECTED');
    return {ok:true,result:actual};
   },request.source,null,null,target);
   bridge.reply(id,result);
  }catch(err){bridge.reply(id,denied(err?.name==='AbortError'?err.code:'WINDOW_ACTION_HANDLER_FAILED'));}
  finally{clearTimeout(timer);waiting.delete(id);}
 }
 const off=bridge.listen(async request=>{
  if(typeof request?.id!=='string')return;
  if(request.kind==='prepare-action')return presentAction(request);
  if(request.kind==='cancel-action'||request.kind==='commit-action'){waiting.get(request.id)?.(request.kind==='commit-action');return;}
  let snapshot=null;
  if(document.visibilityState==='visible'){
   try{snapshot=await window.DKDSAiPresence.run('ui.controls.tree',{},true,()=>window.DKDSAIControls.snapshot(request.args||{}),request.source);}catch{}
  }
  bridge.reply(request.id,snapshot);
 });
 const offActivity=bridge.onActivity?.(row=>window.DKDSAiPresence.otherWindow(row));
 window.addEventListener('pagehide',()=>{for(const fn of waiting.values())fn(false);off?.();offActivity?.();},{once:true});
})();
