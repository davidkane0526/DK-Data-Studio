'use strict';
const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_REF!=='refs/heads/proof/core-navmenu-combined-ab')throw Error('Dedicated cloud Windows proof only');
const home=path.resolve(process.env.RUNNER_TEMP,'dkds-menu-ab-e-'+require('node:crypto').randomUUID());
fs.mkdirSync(home);app.setPath('userData',home);app.setPath('sessionData',home);app.setAppPath(process.cwd());
let observed=false;
app.on('browser-window-created',(_,win)=>{
 if(observed)return;observed=true;
 win.webContents.once('did-finish-load',async()=>{
  try{
   const result=await win.webContents.executeJavaScript(`(async()=>{
    const deadline=performance.now()+20000;
    while(window.DKDSPlugins?.startupState?.().deferredPending!==false&&performance.now()<deadline)await new Promise(r=>setTimeout(r,40));
    if(window.DKDSPlugins?.startupState?.().deferredPending!==false)throw Error('Catalog incomplete');
    const ws=window.DKDSPlugins.workspace,prev=ws.super().pluginId,pulse='builtin.pulse-analysis',exp=document.getElementById('pulse-export-raw-csv');
    const tools=document.querySelector('#toolsMenuBtn');
    if(prev===pulse||!exp?.classList.contains('plugin-activity-hidden')||!tools||tools.disabled||!document.getElementById('screen-capture-tool'))throw Error('Scope/tools incorrect');
    tools.click();if(document.querySelector('#pluginToolsMenu').classList.contains('hidden'))throw Error('Tools click failed');
    document.getElementById('screen-capture-tool').click();
    for(let n=0;n<40&&!document.querySelector('#screenCapturePrefix');n++)await new Promise(r=>setTimeout(r,25));
    const captureControl=document.querySelector('#screenCapturePrefix');let capturePanel=captureControl?.parentElement;
    while(capturePanel&&!capturePanel.querySelector('[data-dkds-unit-close]'))capturePanel=capturePanel.parentElement;
    if(!capturePanel||!capturePanel.querySelector('#screenCaptureFrameRate'))throw Error('Actual capture panel fields missing');capturePanel.querySelector('[data-dkds-unit-close]').click();
    if(document.querySelector('#screenCapturePrefix'))throw Error('Actual capture panel did not close');
    if(!document.querySelector('#pluginToolsMenu').classList.contains('hidden'))tools.click();
    const scanNav=()=>{
     const snapshot=window.DKDSPresentation.present('desktop');
     const all=[...snapshot.navigation.primary,...snapshot.navigation.secondary,...snapshot.navigation.tools];
     const nodes=[...document.querySelectorAll('button[data-activity-id]')];
     if(!all.every(row=>nodes.some(node=>node.dataset.activityId===row.activityId&&node.getAttribute('aria-label')===row.label)))throw Error('Navigation projection mismatch');
     return all.map(row=>row.activityId);
    };
    const initialNav=scanNav();for(const id of ['builtin.pulse-analysis','builtin.ter-analysis','com.dkds.transfer-vth-lab','com.dkds.tools.pulse-sampler'])if(!window.DKDSPlugins.workspace.top().some(row=>row.pluginId===id&&initialNav.includes(row.activity)))throw Error('Missing mature TOP '+id);
    await ws.setSuper(pulse);
    const activeId=window.DKDSPlugins.activities.active();
    const nav=[...document.querySelectorAll('button[data-activity-id]')].find(button=>button.dataset.activityId===activeId&&button.getAttribute('aria-pressed')==='true'&&button.getClientRects().length);
    if(!nav||nav.disabled)throw Error('Active navigation missing');nav.focus({preventScroll:true});if(document.activeElement!==nav)throw Error('Navigation focus lost');nav.click();await new Promise(r=>setTimeout(r,100));if(window.DKDSPlugins.activities.active()!==activeId)throw Error('First navigation click failed');scanNav();
    if(exp.classList.contains('plugin-activity-hidden')||!document.querySelector('#pulseReadPlot'))throw Error('Scoped export not refreshed for SUPER');
    const kernel=(id,args)=>window.DKDSKernel.call(id,args,{source:'view'});
    const artifact=window.DKDSData.createTable({id:'qa-menu-e-pulse',name:'QA pulse source',semanticType:'science.pulse.trace',metadata:{synthetic:true,dataAssignments:[pulse]},columns:[{key:'time',name:'time',values:[0,1,2]},{key:'current',name:'current',values:[1,2,3]}]});
    await kernel('data.artifacts.upsert',{artifact});
    for(let n=0;n<100&&!document.querySelector('#pulseFileList .pulse-batch-file-item');n++)await new Promise(r=>setTimeout(r,30));
    const stored=await kernel('data.artifacts.get',{id:artifact.id});
    if(!document.querySelector('#pulseFileList .pulse-batch-file-item')||stored?.rowCount!==3||String(stored.columns.find(c=>c.key==='current')?.values)!=='1,2,3')throw Error('Electron Pulse domain DataTable lost');
    await ws.setSuper(prev);
    if(!exp.classList.contains('plugin-activity-hidden'))throw Error('Returning to original SUPER left foreign export visible');
    return {toolsOpened:true,pulseSuper:true,sourcePreserved:true,previousSuperRestored:true,focusAndClick:true,capturePanelOpened:true};
   })()`);
   console.log('ELECTRON COMBINED NAVMENU PASS: '+JSON.stringify(result));app.exit(0);
  }catch(err){console.error(err);app.exit(1);}
 });
});
setTimeout(()=>{console.error('Electron menu proof timeout');app.exit(1)},60000).unref();
require(path.join(process.cwd(),'desktop','main.js'));
