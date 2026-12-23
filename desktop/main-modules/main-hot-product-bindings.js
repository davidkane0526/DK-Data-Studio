'use strict';
// Real main native plugin updater wiring kept outside the main entry boundary.
const path=require('node:path');
const {createConfirmWindow}=require('./confirm-window');
function createGate({ipcMain,get,listWindows,installedOverrides}){
 return require('./main-hot-ipc-gate').create({ipcMain,mode:event=>get()?.mode(event)||'ordinary',stagedExternalPackages:event=>get().external(event),
  stagedOverridePackages:(event,ordinary)=>get().overrides?get().overrides(event):ordinary(),
  stagedPluginWindows:event=>listWindows(get().external(event).packages,get().overrides?get().overrides(event).packages:installedOverrides()).map(spec=>({pluginId:spec.pluginId,mode:spec.mode||'dedicated',version:spec.version,revision:spec.revision,activity:spec.activity,title:spec.title,prewarm:spec.prewarm,reuse:spec.reuse,persistence:spec.persistence,artifactHydration:spec.artifactHydration}))});
}
function bind({rawIpcMain,ipcMain,get,auxiliaryOwner}){
 rawIpcMain.on('windows:activityHotOwnerReply',(event,payload={})=>{if(get()?.ownerReply(event,payload)!==true)auxiliaryOwner(event,payload);});
 rawIpcMain.handle('windows:mainHotUpdateBootstrap',event=>get()?.bootstrap(event)||null);
 rawIpcMain.handle('windows:mainHotUpdatePreviewReady',(event,payload)=>get()?.previewReady(event,payload)||false);
 rawIpcMain.handle('windows:mainHotUpdateReady',(event,payload)=>get()?.ready(event,payload)||false);
 for(const name of ['Decision','Publication','ConnectionLive','Live'])rawIpcMain.on('windows:mainHotUpdate'+name+'Reply',(event,payload)=>get()?.decisionReply(event,payload));
 rawIpcMain.on('plugins:officialDktsSupported',event=>{event.returnValue=get()?.availability?.(event)===true;});
 ipcMain.handle('plugins:officialDktsUpdate',(event,input)=>{if(typeof get()?.request!=='function')throw Error('Official DKTS update unavailable.');return get().request(event,input);});
}
async function start(env,{requestRestart,lanUpdater,lanWebServer,defaultSession,loadOrdinary}){
 const {app,appRoot,productAppId,BrowserWindow,ipcMain,primary,packageRuntime,tcp,pendingMcpRequests,pendingCapabilityInvocations,get,set}=env;
 if(!get()&&app.isPackaged&&productAppId==='studio.dk.test'){
  const runtimeModule=require('./official-dkts-product-runtime'),existing=()=>productAppId==='studio.dk.test'&&runtimeModule.hasExistingSelector(path.join(app.getPath('userData'),'official-dkts-verified-selector-v1'));
  try{
   const official=await runtimeModule.create({app,appRoot,productAppId,BrowserWindow,primary,packageRuntime,defaultSession,loadOrdinary,requestRestart,confirm:createConfirmWindow({BrowserWindow,appRoot}),tcpRuntime:tcp,hasOtherWindows:()=>BrowserWindow.getAllWindows().some(w=>w!==primary()&&!w.isDestroyed()),resourceSnapshot:()=>{
    const s=ipcMain.counts(),c=s.counts;
    // The MCP and LAN web servers live in this process and outlive the page.
    // Only MCP requests are busy work; rendererAccepts refuses them during the swap.
    return {resourceEpoch:s.resourceEpoch,counts:{tcpSessions:tcp()?.sessionCount()??-1,tcpOperations:c.tcpOperations||0,smbOperations:c.smbOperations||0,mcpServers:0,mcpClients:0,mcpRequests:(c.mcpRequests||0)+pendingMcpRequests.size,aiRequests:c.aiRequests||0,other:(c.other||0)+pendingCapabilityInvocations.size}};
   }});
   if(official&&!official.unavailable)set(official);else if(existing())set(runtimeModule.blockedRecovery(app,'原签名选择记录需要核对。'));else if(official?.unavailable)console.warn('[DKTS signed plugin channel]',official.reason);
  }catch(error){if(existing())set(runtimeModule.blockedRecovery(app,'原签名选择记录需要核对。'));else console.warn('[DKTS signed plugin channel]',error);}
 }
 let nativeServicesStarted=false;const startServices=()=>{if(nativeServicesStarted)return;nativeServicesStarted=true;lanUpdater.start();if(lanWebServer.getSettings().enabled)lanWebServer.start(false).catch(err=>console.error('LAN web server:',err));};
 if(!get()||(get().production&&!get().deferNativeStartup))startServices();
 return startServices;
}
function rendererAccepts(runtime,win){
 if(runtime&&!['ordinary','live'].includes(runtime.mode({sender:win.webContents,senderFrame:win.webContents.mainFrame})))throw new Error('插件正在更新，请稍后重试。');
}
function loadWindow(runtime,win,startServices,backgroundColor,ordinary){
 if(runtime?.production)void runtime.loadWindow(win).then(()=>{if(runtime.deferNativeStartup)startServices();}).catch(error=>{console.error('[DKTS signed startup recovery]',error);void createConfirmWindow({BrowserWindow:require('electron').BrowserWindow,appRoot:path.resolve(__dirname,'../..'),backgroundColor})(win,{tone:'error',title:'DKTS 插件恢复待处理',message:'已保留原工程恢复记录。'+String(error?.message||error),cancel:null}).catch(failure=>console.error('[DKDS confirm window]',failure)).finally(()=>{if(runtime.recoveryBlocked)runtime.exitBlocked();});});
 else if(runtime)runtime.loadWindow(win);else ordinary();
}
function tcpOptions(get){return {certifiedHotOwner:(owner,row)=>get()?.certifyHotSocket(owner,row)===true,credentialFor:event=>get()?.credentialFor(event)||null};}
function offlineEntry(env){if(env.app?.isPackaged||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')return Object.freeze({});const hostedProof='./main-hot-product-adapter';return require(hostedProof).offlineEntry(env);}
module.exports=Object.freeze({createGate,bind,start,rendererAccepts,loadWindow,tcpOptions,offlineEntry});