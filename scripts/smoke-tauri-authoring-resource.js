// Embedded only in the branch's opt-in top-ci build; never shipped as a page.
(async()=>{
  const invoke=window.__TAURI__.core.invoke;
  const expected=window.__DKDS_EXPECT_AUTHORING_FIXTURE_RESOURCE__===true;
  try{
    const limit=performance.now()+18000;
    let button;
    while(performance.now()<limit){
      button=document.querySelector('#pluginManagerAuthorPythonBtn');
      if(window.DKDSPlugins?.manager&&button&&typeof window.DKDSTauriPluginAuthoringHost?.preflight==='function'
        &&typeof document.querySelector('#pluginManagerBtn')?.onclick==='function')break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    if(!button||!window.DKDSPluginAuthoringUI)throw Error('Original Plugin Manager authoring surface unavailable');
    document.querySelector('#pluginManagerBtn').click();
    await window.DKDSPluginAuthoringUI.configure();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const page=document.querySelector('#pluginManagerPage');
    if(!page||page.classList.contains('hidden')||!page.getClientRects().length)throw Error('Original Plugin Manager did not open');
    const status=await window.DKDSTauriPluginAuthoringHost.preflight();
    if(status.available!==expected||status.resourceVerified!==expected||button.hidden===expected||Boolean(button.getClientRects().length)!==expected){
      throw Error('Authoring resource preflight and original CTA did not agree');
    }
    if(expected&&typeof button.onclick!=='function')throw Error('Verified resource did not bind original CTA');
    if(!expected&&button.onclick!==null)throw Error('Missing resource left an active CTA');
    await invoke('top_fixture_report',{passed:true,message:`PASS native WebView2 authoring CTA (${expected?'verified resource visible':'resource omitted hidden'})`});
  } catch(error){
    await invoke('top_fixture_report',{passed:false,message:String(error?.message||error).slice(0,300)});
  }
})();
