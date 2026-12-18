// Dedicated windows are observers of their own surface, not another Studio Kernel.
(()=>{
 const bridge=window.electronAPI?.aiControlWindows;
 if(!bridge||!window.DKDSAIControls)return;
 const off=bridge.listen(async request=>{
  let snapshot=null;
  if(document.visibilityState==='visible'&&typeof request?.id==='string'){
   try{snapshot=await window.DKDSAiPresence.run('ui.controls.tree',{},true,()=>window.DKDSAIControls.snapshot(request.args||{}),request.source);}catch{}
  }
  bridge.reply(request?.id,snapshot);
 });
 const offActivity=bridge.onActivity?.(row=>window.DKDSAiPresence.otherWindow(row));
 window.addEventListener('pagehide',()=>{off?.();offActivity?.();},{once:true});
})();
