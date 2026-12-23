'use strict';
// Disposable Electron/Windows proof: actual generated Core, real context-
// isolated renderer IPC, real normalized .dkplugin selection on temp storage.
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {normalizePluginPackage}=require('../../desktop/plugin-package');
const {createPluginPackageRuntime}=require('../../desktop/main-modules/plugin-package-runtime');
const {create,createOwnerIdentity,exposed}=require('../../desktop/main-modules/plugin-hot-runtime');
const id='com.example.hotproof',dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-electron-hot-proof-'));
const html=path.join(__dirname,'electron-plugin-hot-proof.html');
app.setPath('userData',dir);
let win,stage,selection,version='2.0.0',bad=false;
const runtime=createPluginPackageRuntime({app,BrowserWindow});
const lookup=()=>runtime.installedExternalPluginPackages().find(p=>p.manifest.id===id)||null;
function packageFor(version,bad=false){
 const manifest={id,name:'Hot proof',version,apiVersion:'1.19.0',entry:'plugin.js',pluginType:'extension',enabled:false,...(version==='3.0.0'||version==='4.0.0'?{requiresCore:[]}:{})};
 return normalizePluginPackage({schema:1,manifest,files:{'plugin.js':'DKDSPlugins.define('+JSON.stringify(manifest)+',async()=>({}));'+(bad?"throw new Error('fixture registration failure');":'')}});
}
const identify=createOwnerIdentity({primary:()=>win,expectedUrl:pathToFileURL(html).href,revoke:wc=>stage.revoke(wc)});
stage=create({identify,lookup,planFor:runtime.pluginInstallPlan,commit:runtime.commitPluginInstall,hasWindow:()=>false});
const timeout=setTimeout(()=>{console.error('Electron hot proof timed out');app.exit(1);},30000);
app.whenReady().then(async()=>{
 runtime.commitPluginInstall(runtime.pluginInstallPlan(packageFor('1.0.0')));
 ipcMain.handle('proof:list',()=>({packages:[exposed(lookup())]}));
 ipcMain.handle('proof:select',event=>{
  const owner=identify(event);assert.ok(owner);
  const plan=runtime.pluginInstallPlan(packageFor(version,bad));selection={plan,owner};
  return {ok:true,token:'selected',exists:true,installationKind:'external',manifest:plan.manifest,previousVersion:plan.previousVersion};
 });
 ipcMain.handle('proof:install',(event,token)=>{
  assert.equal(token,'selected');const owner=identify(event);
  assert.equal(owner?.owner,selection?.owner.owner);assert.equal(owner?.document,selection?.owner.document);
  const {plan}=selection;selection=null;return stage.stage(event,plan,plan);
 });
 ipcMain.handle('proof:begin',(event,args)=>stage.begin(event,args));
 ipcMain.handle('proof:finish',(event,args)=>stage.finish(event,args));
 win=new BrowserWindow({show:false,webPreferences:{preload:path.join(__dirname,'electron-plugin-hot-proof-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 await win.loadFile(html);
 const wc=win.webContents;
 const before=await wc.executeJavaScript(`(async()=>{await window.DKDSPlugins.loadExternalEntries();return window.DKDSPlugins.manager.get(${JSON.stringify(id)});})()`);
 assert.equal(before.version,'1.0.0');assert.equal(before.enabled,false);
 const good=await wc.executeJavaScript('window.DKDSPlugins.external.install()');
 assert.equal(good.hotUpdateState,'applied');assert.equal(good.version,'2.0.0');
 assert.equal(lookup().manifest.version,'2.0.0');assert.deepEqual(lookup().manifest.requiresCore,[]);
 version='3.0.0';bad=true;
 const failed=await wc.executeJavaScript('window.DKDSPlugins.external.install()');
 assert.equal(failed.hotUpdateState,'rollback',JSON.stringify({state:failed.hotUpdateState,error:failed.hotUpdateError}));assert.equal(failed.version,'2.0.0');
 assert.equal(lookup().manifest.version,'2.0.0');assert.equal(win.webContents,wc);
 version='4.0.0';bad=false;
 const retry=await wc.executeJavaScript('window.DKDSPlugins.external.install()');
 assert.equal(retry.hotUpdateState,'applied');assert.equal(retry.version,'4.0.0');
 assert.equal(retry.active,false);assert.equal(lookup().manifest.version,'4.0.0');assert.equal(win.webContents,wc);
 console.log('WINDOWS ELECTRON PLUGIN HOT PROOF PASS: generated Core 1→2, rollback 3→2, retry 2→4; same WebContents, temp native package store.');
 clearTimeout(timeout);win.destroy();app.exit(0);
}).catch(error=>{console.error(error);clearTimeout(timeout);app.exit(1);});
app.on('will-quit',()=>{try{fs.rmSync(dir,{recursive:true,force:true});}catch{}});
