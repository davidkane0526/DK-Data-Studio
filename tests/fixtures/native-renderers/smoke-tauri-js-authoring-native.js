// Embedded in Windows top-ci only. All authoring/export/install interactions
// use the original renderer and actual trusted native input from the fixture.
(async()=>{
  const invoke=window.__TAURI__.core.invoke,el=id=>document.getElementById(id);
  const id='generated.js.fixture',delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function visible(node){
    if(!node||node.closest('[hidden],.hidden'))return false;
    const {width,height}=node.getBoundingClientRect();
    return width>0&&height>0&&getComputedStyle(node).visibility!=='hidden';
  }
  async function until(check,ms,label){
    const end=performance.now()+ms;
    while(performance.now()<end){if(check())return;await delay(80);}
    throw Error('JS native proof phase timed out: '+label);
  }
  try{
    await until(()=>el('projectTabs')?.querySelector('.project-tab.selected')
      &&window.DKDSPlugins?.startupState?.().deferredPending===false
      &&typeof el('pluginManagerBtn')?.onclick==='function'
      &&typeof window.DKDSTauriJsAuthoringUI?.configure==='function',20000,'ready');
    if(!visible(el('manageMenu')))el('manageMenuBtn').click();
    await until(()=>visible(el('manageMenu'))&&visible(el('pluginManagerBtn')),8000,'management menu');
    el('pluginManagerBtn').click();
    const pick=el('pluginManagerAuthorJsBtn'),save=el('pluginManagerExportJsBtn'),install=el('pluginManagerInstallBtn');
    await until(()=>visible(el('pluginManagerPage'))&&visible(pick)&&typeof pick.onclick==='function',8000,'authoring CTA');
    if(visible(save)||window.DKDSPlugins.manager.get(id))throw Error('Unexpected draft or registry entry in fresh profile');
    const clicks=[];
    for(const node of [pick,save,install]){
      node.addEventListener('click',event=>{
        clicks.push([node.id,event.isTrusted===true,window.navigator.userActivation?.isActive===true]);
      },{capture:true});
    }
    await until(()=>visible(save)||clicks.some(row=>row[0]==='pluginManagerExportJsBtn'),45000,'trusted source selection and native validation');
    if(clicks.length>2||clicks[0]?.join(':')!=='pluginManagerAuthorJsBtn:true:true'
      ||window.DKDSPlugins.manager.get(id))throw Error('Draft stage did not arise from the original trusted CTA, or activated a plugin');
    await until(()=>!visible(save),45000,'trusted export CTA');
    await until(()=>document.body.innerText.includes('已导出 generated.js.fixture.dkplugin'),45000,'native Save As completion');
    if(window.DKDSPlugins.manager.get(id))throw Error('Export unexpectedly installed the plugin');
    const exported=clicks[1];
    if(exported?.join(':')!=='pluginManagerExportJsBtn:true:true')throw Error('Export CTA was not actually trusted');
    await until(()=>{const state=window.DKDSPlugins.manager.get(id);return state?.active&&state.source==='external';},60000,'native install and activation');
    if(clicks.length!==3||clicks[2][0]!=='pluginManagerInstallBtn'||clicks[2][1]!==true)
      throw Error('Install was not from original trusted CTA');
    await invoke('top_fixture_report',{passed:true,message:'PASS native JS authoring: trusted source and Save As, export inert, normal ZIP install active'});
  }catch(error){
    await invoke('top_fixture_report',{passed:false,message:String(error?.message||error).slice(0,200)});
  }
})();
