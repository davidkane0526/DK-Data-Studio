'use strict';
const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_REF!=='refs/heads/proof/core-menu-registration-ab')throw Error('Dedicated cloud Windows proof only');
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
    tools.click();if(document.querySelector('#pluginToolsMenu').classList.contains('hidden'))throw Error('Tools click failed');tools.click();
    await ws.setSuper(pulse);
    if(exp.classList.contains('plugin-activity-hidden')||!document.querySelector('#pulseReadPlot'))throw Error('Scoped export not refreshed for SUPER');
    const kernel=(id,args)=>window.DKDSKernel.call(id,args,{source:'view'});
    const artifact=window.DKDSData.createTable({id:'qa-menu-e-pulse',name:'QA pulse source',semanticType:'science.pulse.trace',metadata:{synthetic:true,dataAssignments:[pulse]},columns:[{key:'time',name:'time',values:[0,1,2]},{key:'current',name:'current',values:[1,2,3]}]});
    await kernel('data.artifacts.upsert',{artifact});
    for(let n=0;n<100&&!document.querySelector('#pulseFileList .pulse-batch-file-item');n++)await new Promise(r=>setTimeout(r,30));
    const stored=await kernel('data.artifacts.get',{id:artifact.id});
    if(!document.querySelector('#pulseFileList .pulse-batch-file-item')||stored?.rowCount!==3||String(stored.columns.find(c=>c.key==='current')?.values)!=='1,2,3')throw Error('Electron Pulse domain DataTable lost');
    await ws.setSuper(prev);
    if(!exp.classList.contains('plugin-activity-hidden'))throw Error('Returning to original SUPER left foreign export visible');
    return {toolsOpened:true,pulseSuper:true,sourcePreserved:true,previousSuperRestored:true};
   })()`);
   console.log('ELECTRON MENU REGISTRATION PASS: '+JSON.stringify(result));app.exit(0);
  }catch(err){console.error(err);app.exit(1);}
 });
});
setTimeout(()=>{console.error('Electron menu proof timeout');app.exit(1)},60000).unref();
require(path.join(process.cwd(),'desktop','main.js'));
