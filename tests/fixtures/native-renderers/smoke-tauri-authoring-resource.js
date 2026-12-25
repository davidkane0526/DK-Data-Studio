// Embedded only in the branch's opt-in top-ci build; never shipped as a page.
(async()=>{
  const invoke=window.__TAURI__.core.invoke;
  const expected=window.__DKDS_EXPECT_AUTHORING_FIXTURE_RESOURCE__===true;
  const el=selector=>document.querySelector(selector),pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function visible(node){
    if(!node||node.closest('[hidden],.hidden'))return false;
    const {width,height}=node.getBoundingClientRect(),style=getComputedStyle(node);
    return width>0&&height>0&&style.visibility!=='hidden';
  }
  async function until(check,label){
    const limit=performance.now()+16000;
    while(performance.now()<limit){
      if(check())return;
      await pause(80);
    }
    throw Error('Authoring resource fixture timed out: '+label);
  }
  try{
    // The host binds navigation before the selected SUPER finishes applying.
    // Use the same readiness barrier and real management-menu route as the
    // desktop shell parity probe, not a hidden command at first paint.
    await until(()=>el('#projectTabs .project-tab.selected')&&visible(el('#windowCloseBtn'))
      &&window.DKDSPlugins?.startupState?.().deferredPending===false
      &&typeof el('#pluginManagerBtn')?.onclick==='function'
      &&typeof window.DKDSPluginAuthoringUI?.configure==='function','desktop workspace and deferred startup');
    await until(()=>visible(el('#manageMenuBtn')),'software management trigger');
    if(!visible(el('#manageMenu')))el('#manageMenuBtn').click();
    await until(()=>visible(el('#manageMenu'))&&visible(el('#pluginManagerBtn')),'software management menu and Plugin Manager command');
    el('#pluginManagerBtn').click();
    await until(()=>visible(el('#pluginManagerPage'))&&Boolean(el('#pluginManagerList')),'original Plugin Manager page');
    const button=el('#pluginManagerAuthorPythonBtn');
    if(!button)throw Error('Original Plugin Manager authoring surface unavailable');
    if(expected)await until(()=>visible(button)&&typeof button.onclick==='function','authoring CTA after opening Plugin Manager');
    const status=await window.DKDSTauriPluginAuthoringHost.preflight();
    if(status.available!==expected||status.resourceVerified!==expected||button.hidden===expected||visible(button)!==expected){
      throw Error('Authoring resource preflight and original CTA did not agree');
    }
    if(expected&&typeof button.onclick!=='function')throw Error('Verified resource did not bind original CTA');
    if(!expected&&button.onclick!==null)throw Error('Missing resource left an active CTA');
    // In picker mode the exact accessible CTA remains for the hosted UIA driver.
    if(window.__DKDS_AUTHORING_FIXTURE_OPEN_PICKER__===true){
      button.addEventListener('click',event=>{
        if(event.isTrusted!==true)void invoke('top_fixture_report',{passed:false,message:'AUTHORING_PICKER_PROOF untrusted-dom-click'});
      },{capture:true});
      return;
    }
    await invoke('top_fixture_report',{passed:true,message:`PASS native WebView2 authoring CTA (${expected?'verified resource visible':'resource omitted hidden'})`});
  } catch(error){
    await invoke('top_fixture_report',{passed:false,message:String(error?.message||error).slice(0,300)});
  }
})();
