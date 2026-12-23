'use strict';
// Same primary BrowserWindow/WebContents controlled-navigation proof using
// synthetic plugin catalog and two actual DKDSData stores. No real project.
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {create:makeOwner}=require('../../desktop/main-modules/auxiliary-hot-owner-transport');
const {create:makeRegistry}=require('../../desktop/main-modules/auxiliary-hot-durable-registry');
const {create:makeMain,workspaceDigest}=require('../../desktop/main-modules/main-hot-update-native');
const {isolatedSession}=require('../../desktop/main-modules/auxiliary-hot-candidate-runtime');
const {normalizePluginPackage}=require('../../desktop/plugin-package');
const root=path.resolve(__dirname,'../..'),entry=path.join(__dirname,'electron-main-hot-proof.html'),preload=path.join(__dirname,'electron-main-hot-proof-preload.cjs');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-main-hot-proof-'));app.setPath('userData',dir);
const registry=makeRegistry({directory:path.join(dir,'registry')});
const sentinel=path.join(dir,'measurement-existing.json'),sentinelBytes='{"measurement":[-3,9],"unchanged":true}';fs.writeFileSync(sentinel,sentinelBytes);
const id='org.dkds.synthetic-main',activity='main-activity';
function pkg(version,failPublish=false){
 const m={id,name:'Synthetic main',version,apiVersion:'1.19.0',entry:'plugin.js',pluginType:'workbench',workspace:{role:'top',activity,defaultSuper:true},window:{activity,runtime:'runtime.js',prewarm:false,reuse:true,persistence:'project'},platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'shared'}}};
 const script='DKDSPlugins.define('+JSON.stringify(m)+',async()=>({hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>'+String(!failPublish)+',rollbackHotUpdate:()=>true}));';
 return normalizePluginPackage({schema:1,manifest:m,files:{'plugin.js':script,'runtime.js':'(()=>{})();'}});
}
const sources=Object.fromEntries(Object.entries({
 workspace:'src/app/modules/main-hot-update-workspace.js',tabs:'src/app/modules/project-tabs-history.js',
 entry:'src/app/modules/main-hot-update-entry.js',connection:'src/core/plugins/kernel/modules/hot-update-connection.js',owner:'src/core/plugins/kernel/modules/main-hot-update-owner.js',candidate:'src/core/plugins/kernel/modules/hot-update-candidate.js'
}).map(([key,p])=>[key,fs.readFileSync(path.join(root,p),'utf8')]));
const setup=`(()=>{
 const sources=${JSON.stringify(sources)},state={projectTabs:[],projectTabSeq:0,activeProjectTabId:null,artifactStore:null,importDraft:null,projectPath:null,mainView:null};
 let livePluginState=null,definition=null;const cache=new Map();
 window.DKDSPlugins={activities:{active:()=>'${activity}'},project:{serialize:base=>JSON.parse(JSON.stringify(livePluginState||base||{})),restore:data=>{livePluginState=JSON.parse(JSON.stringify(data));return true;}},define:(manifest,activate)=>{definition={manifest,activate};}};
 const mapping={'./main-hot-update-workspace':'workspace','./project-tabs-history':'tabs','./hot-update-connection':'connection'};
 function load(key){
  if(cache.has(key))return cache.get(key);const m={exports:{}};cache.set(key,m.exports);
  const req=p=>mapping[p]?load(mapping[p]):p==='./context'?{state,$:()=>null}:p==='./foundation'?{}:{};
  new Function('require','module','exports',sources[key])(req,m,m.exports);cache.set(key,m.exports);return m.exports;
 }
 const tabs=load('tabs'),workspace=load('workspace');
 window.proofSetup={state,tabs,workspace,load,getDefinition:()=>definition,live:()=>livePluginState};
 return true;
})()`;
async function evaluate(wc,source){
 const result=await wc.executeJavaScript(`(async()=>{try{return {ok:await (${source})}}catch(error){return {error:String(error),stack:error?.stack}}})()`);
 assert.equal(Object.hasOwn(result,'ok'),true,JSON.stringify(result));return result.ok;
}
let passed=false;
function fail(error){console.error('MAIN HOT PROOF FAILURE:',error);process.exitCode=1;clearTimeout(timeout);app.exit(1);}
const timeout=setTimeout(()=>fail(Error('Main hot proof timed out')),90000);
process.on('uncaughtException',fail);process.on('unhandledRejection',fail);
let activeService=null,activeOwnerTransport=null;
app.whenReady().then(async()=>{
 ipcMain.on('windows:activityHotOwnerReply',(event,payload)=>activeOwnerTransport?.reply(event,payload));
 ipcMain.handle('windows:mainHotUpdateBootstrap',event=>activeService?.nativeBootstrap(event)||null);
 ipcMain.handle('windows:mainHotUpdatePreviewReady',(event,payload)=>activeService?.previewReady(event,payload)||false);
 ipcMain.handle('windows:mainHotUpdateReady',(event,payload)=>activeService?.ready(event,payload)||false);
 ipcMain.on('windows:mainHotUpdateDecisionReply',(event,payload)=>activeService?.decisionReply(event,payload));
 ipcMain.on('windows:mainHotUpdatePublicationReply',(event,payload)=>activeService?.decisionReply(event,payload));
 ipcMain.on('windows:mainHotUpdateLiveReply',(event,payload)=>activeService?.decisionReply(event,payload));
 ipcMain.handle('proof:mainWriteAllowed',event=>activeService?.canWrite(event)||false);
 const oldPkg=registry.stagePackage(pkg('1.0.0')),badPkg=registry.stagePackage(pkg('2.0.0',true)),goodPkg=registry.stagePackage(pkg('3.0.0'));
 async function runCase(label,pending,expectedState,expectedVersion){
  const main=new BrowserWindow({show:false,webPreferences:{preload,contextIsolation:true,nodeIntegration:false,sandbox:false,partition:'dkds-main-proof-'+label,webSecurity:true}});
  isolatedSession(main.webContents.session,root);main.webContents.setWindowOpenHandler(()=>({action:'deny'}));main.webContents.on('will-navigate',event=>event.preventDefault());
  const wc=main.webContents,pid=process.pid;
  const nativeBoot={ownerWebContentsId:wc.id,activityId:activity,projectTabId:label+'-tab-a',project:{host:{projectId:label+'-project-a'}},pluginWindow:{pluginId:id,version:'1.0.0'}};
  let owner;
  activeOwnerTransport=makeOwner({bootstrapFor:()=>nativeBoot,isReady:()=>true,expectedUrl:pathToFileURL(entry).href,timeoutMs:4000});
  await main.loadURL(pathToFileURL(entry).href);owner=activeOwnerTransport.owner(main);assert.ok(owner);assert.equal(registry.initialize(owner,oldPkg.packageDigest),true);
  assert.equal(await evaluate(wc,setup),true);
  const oldSetup=`(()=>{
   const {state,tabs,load}=window.proofSetup,owner=${JSON.stringify(owner)};
   function tab(suffix,dirty,offset){
    const t=tabs.blankProjectTab(suffix);t.id='${label}'+'-tab-'+suffix;t.projectId='${label}'+'-project-'+suffix;t.title='Tab '+suffix;t.dirty=dirty;
    t.projectPath='synthetic-'+suffix+'.dkds';t.mainView={mode:'select',xDomain:[0,1],yDomain:[2,3]};
    t.pluginState={['${id}']:{setting:offset},'org.dkds.other':{value:offset+1}};t.savedProject={host:{projectId:t.projectId},label:'saved-'+suffix};
    t.artifactStore.upsert(window.DKDSData.createTable({id:'raw-'+suffix,name:'Raw '+suffix,metadata:{raw:true},columns:[{key:'x',values:[offset,offset+1]},{key:'y',values:[offset+2,offset+3]}]}));
    t.artifactStore.upsert(window.DKDSData.createTable({id:'transient-'+suffix,name:'Transient',transient:true,columns:[{key:'x',values:[offset]}]}));
    return t;
   }
   const a=tab('a',true,10),b=tab('b',false,30);state.projectTabs=[a,b];state.activeProjectTabId=a.id;state.artifactStore=a.artifactStore;state.projectPath=a.projectPath;state.mainView=a.mainView;state.importDraft=a.importDraft;
   let held=false,leases=0,releases=0;
   const cooperates={prepareMainHotUpdate:o=>{leases++;return {ready:true,owner:o,release:()=>{releases++;return true;}};},hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true};
   const active=[{id:owner.pluginId,version:owner.version,activityId:owner.activityId,definition:{},instance:cooperates},{id:'org.dkds.other',version:'1.0.0',definition:{},instance:cooperates}];
   const controller=load('owner').create({readOwner:()=>window.electronAPI.currentMainHotUpdateOwner(),inspectActive:()=>active,lock:()=>{if(held)return null;held=true;return()=>{held=false;return true;}},freeze:()=>{document.body.inert=true;return()=>{document.body.inert=false;}},capture:full=>tabs.captureMainHotUpdateTabs(full),nonce:()=>crypto.randomUUID()});
   if(!window.electronAPI.configureMainHotUpdateOwner(controller))throw Error('Main owner bridge refused');
   window.originalMain=()=>tabs.captureMainHotUpdateTabs(true).snapshot;return true;
  })()`;
  await evaluate(wc,oldSetup);const original=await wc.executeJavaScript('window.originalMain()');
  assert.equal(original.tabs.length,2);assert.equal(original.tabs[0].dirty,true);assert.equal(original.tabs[1].dirty,false);
  assert.equal(original.tabs[0].dataModel.artifacts.length,2);assert.equal(original.tabs[1].dataModel.artifacts.length,2);
  for(const row of original.tabs){assert.equal(row.dataModel.artifacts.filter(a=>a.transient===true).length,1);assert.equal(row.dataModel.artifacts.filter(a=>a.transient!==true).length,1);assert.ok(row.savedProject?.host?.projectId===row.projectId);}
  activeService=makeMain({BrowserWindow,mainWindow:main,entry,preload,appRoot:root,ownerTransport:activeOwnerTransport,registry,allowSynthetic:m=>m.id===id,timeoutMs:4000,
   bootDocument:async(win,phase)=>{
    await evaluate(win.webContents,setup);
    const src=`(async()=>{
     const {state,tabs,load,getDefinition,live}=window.proofSetup,entry=load('entry');
     const candidate=await entry.begin();
     if(candidate?.preview)return {preview:true};
     const descriptor=window.electronAPI.currentMainHotUpdateCandidate();
     (0,eval)(descriptor.package.files['plugin.js']);
     const definition=getDefinition();if(definition.manifest.version!==descriptor.owner.version)throw Error('Main versioned package mismatch');
     const instance=await definition.activate(),host=candidate.host,core=load('candidate');
     const controller=core.create({descriptor:host.readHotUpdateCandidate(),inspect:()=>({instance,version:definition.manifest.version}),
      readProject:()=>tabs.activeProjectTab(),restore:(owner,value)=>host.restoreMainCandidateCheckpoint(owner,value),
      capture:owner=>live()?.[owner.pluginId]??tabs.activeProjectTab()?.pluginState?.[owner.pluginId]??null,
      release:host.releaseHotUpdateCandidate,verifyWorkspace:host.verifyMainCandidateWorkspace});
     host.registerHotUpdateCandidate(controller);if(!candidate.restore())throw Error('Main candidate all-tab restore failed');
     candidate.afterPublished(()=>{window.syntheticPublished=true;window.syntheticNativeLiveProbe=window.electronAPI.probeMainWriteAllowed();});
     await candidate.reportReady();
     window.proofMain=()=>({snapshot:tabs.readRestoredMainHotUpdateSnapshot(false),staged:candidate.staged(),inert:document.body.inert,published:window.syntheticPublished===true,version:descriptor.owner.version});
     return {ready:true};
    })()`;
    const result=await evaluate(win.webContents,src);assert.equal(result[phase==='preview'?'preview':'ready'],true);
   }
  });
  const result=await activeService.apply(owner,{version:pending.package.manifest.version,packageDigest:pending.packageDigest},oldPkg.packageDigest);
  assert.equal(result.state,expectedState,JSON.stringify(result));assert.equal(result.owner.version,expectedVersion);
  assert.equal(main.webContents,wc);assert.equal(process.pid,pid);assert.equal(main.isDestroyed(),false);
  const restored=await wc.executeJavaScript('window.proofMain()');
  assert.equal(restored.version,expectedVersion);assert.equal(restored.staged,false);assert.equal(restored.inert,false);assert.equal(restored.published,true);assert.equal(await wc.executeJavaScript('window.syntheticNativeLiveProbe'),true);
  assert.equal(workspaceDigest(restored.snapshot),workspaceDigest(original));
  assert.deepEqual(restored.snapshot,original);assert.equal(await wc.executeJavaScript('window.electronAPI.probeMainWriteAllowed()'),true);
  assert.equal(fs.readFileSync(sentinel,'utf8'),sentinelBytes);
  main.destroy();activeService=null;activeOwnerTransport=null;
 }
 await runCase('rollback',badPkg,'rollback','1.0.0');
 await runCase('success',goodPkg,'applied','3.0.0');
 console.log('WINDOWS ELECTRON MAIN SAME-WEBCONTENTS HOT PROOF PASS: isolated preview, exact two-tab raw/transient/dirty restore, failed publish fresh old rollback, success without app restart; sentinel preserved.');
 passed=true;clearTimeout(timeout);app.exit(0);
}).catch(fail);
app.on('window-all-closed',()=>{/* Intermediate synthetic case destroys its window; timeout owns failure. */});
app.on('will-quit',()=>{try{fs.rmSync(dir,{recursive:true,force:true});}catch{}});
