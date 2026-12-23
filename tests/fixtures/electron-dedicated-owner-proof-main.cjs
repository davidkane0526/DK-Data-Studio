'use strict';
// Disposable real Electron proof of the private native→preload→Core owner
// receiver. No instrument, candidate swap, project file, or production enable.
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {create}=require('../../desktop/main-modules/auxiliary-hot-owner-transport');
const root=path.resolve(__dirname,'../..'),html=path.join(__dirname,'electron-dedicated-owner-proof.html');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-electron-owner-proof-'));app.setPath('userData',dir);
const bootstrap={ownerWebContentsId:987,activityId:'synthetic-top',projectTabId:'synthetic-tab',project:{host:{projectId:'synthetic-project'}},
 pluginWindow:{pluginId:'org.dkds.synthetic-owner',version:'1.0.0'}};
const transport=create({bootstrapFor:()=>bootstrap,isReady:()=>true,expectedUrl:pathToFileURL(html).href,timeoutMs:3000});
const timeout=setTimeout(()=>{console.error('Dedicated owner proof timed out');app.exit(1);},30000);
app.whenReady().then(async()=>{
 ipcMain.on('windows:activityHotOwnerReply',(event,payload)=>transport.reply(event,payload));
 const win=new BrowserWindow({show:false,webPreferences:{preload:path.join(__dirname,'electron-dedicated-owner-proof-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false}});
 await win.loadFile(html);
 const scope=transport.owner(win);assert.ok(scope?.documentGeneration);
 const controllerSource=fs.readFileSync(path.join(root,'src/core/plugins/kernel/modules/hot-update-owner.js'),'utf8');
 const setup=`(()=>{
   const module={exports:{}};
   const require=id=>({'./context':{},'./bootstrap':{},'./lifecycle':{}}[id]);
   ${controllerSource}
   const owner=${JSON.stringify(scope)},identity=[{},{}],state={busy:true,rows:[11,22],locked:false,releases:0};
   const host=window.DKDSPluginWindowHotUpdateOwner.host({bridge:window.electronAPI,body:()=>document.body,readScope:()=>({
      ready:true,pluginId:owner.pluginId,version:owner.version,projectId:owner.projectId,tabId:owner.tabId,activityId:owner.activityId,identity,artifactRevision:7,pendingArtifacts:false})});
   const instance={prepareHotUpdate(request){ return state.busy?{ready:false}:{ready:true,owner:request,release(){state.releases++;}};}};
   const controller=module.exports.create({readBinding:host.readHotUpdateOwner,inspect:()=>({instance,version:owner.version}),
     lock:()=>{if(state.locked)return null;state.locked=true;return()=>{state.locked=false;}},freeze:host.freezeHotUpdateOwner,
     snapshot:()=>({rows:state.rows.slice()}),nonce:()=>crypto.randomUUID()});
   if(!host.registerHotUpdateOwner(controller))throw Error('Core owner bridge registration failed.');
   window.ownerProof={setBusy:v=>state.busy=v,alter:()=>state.rows.push(33),read:()=>({inert:document.body.inert,locked:state.locked,releases:state.releases,scope:window.electronAPI.currentHotUpdateOwner()})};
   return true;
 })()`;
 assert.equal(await win.webContents.executeJavaScript(setup),true);
 const busy=await transport.call(win,'prepare');assert.equal(busy.ready,false);assert.equal(transport.reserved(win),false);
 await win.webContents.executeJavaScript('window.ownerProof.setBusy(false)');
 const lease=await transport.call(win,'prepare');assert.equal(lease.ready,true);assert.equal(transport.reserved(win),true);
 const state=await win.webContents.executeJavaScript('window.ownerProof.read()');
 assert.equal(state.inert,true);assert.equal(state.locked,true);assert.equal(state.scope,null);
 const cp=await transport.call(win,'checkpoint',{leaseId:lease.leaseId});
 assert.deepEqual(cp.pluginState,{rows:[11,22]});assert.equal(cp.artifactRevision,7);
 assert.equal(await transport.call(win,'verifyCheckpoint',{leaseId:lease.leaseId,receipt:cp.receipt,artifactRevision:7}),true);
 await win.webContents.executeJavaScript('window.ownerProof.alter()');
 assert.equal(await transport.call(win,'verifyCheckpoint',{leaseId:lease.leaseId,receipt:cp.receipt,artifactRevision:7}),null);
 assert.equal(transport.reserved(win),true);
 const released=await transport.call(win,'release',{leaseId:lease.leaseId});assert.equal(released.state,'released');
 const after=await win.webContents.executeJavaScript('window.ownerProof.read()');
 assert.equal(after.inert,false);assert.equal(after.locked,false);assert.equal(after.scope,null);assert.equal(after.releases,1);assert.equal(transport.reserved(win),false);
 console.log('WINDOWS ELECTRON DEDICATED OWNER PROOF PASS: busy deferred, exact synchronous preload owner lease, checkpoint verified, changed state rejected, release restored.');
 clearTimeout(timeout);win.destroy();app.exit(0);
}).catch(error=>{console.error(error);clearTimeout(timeout);app.exit(1);});
app.on('will-quit',()=>{try{fs.rmSync(dir,{recursive:true,force:true});}catch{}});
