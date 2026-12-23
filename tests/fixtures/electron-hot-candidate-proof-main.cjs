'use strict';
// Synthetic-only isolated native candidate proof. Actual controller/bridge,
// real WebContents and ephemeral partition, no instrument or live data.
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {create:makeOwner,sameOwner}=require('../../desktop/main-modules/auxiliary-hot-owner-transport');
const {create:makeCandidate}=require('../../desktop/main-modules/auxiliary-hot-candidate-runtime');
const {normalizePluginPackage}=require('../../desktop/plugin-package');
const root=path.resolve(__dirname,'../..'),oldHtml=path.join(__dirname,'electron-dedicated-owner-proof.html'),entry=path.join(__dirname,'electron-hot-candidate-proof.html');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-electron-candidate-proof-'));app.setPath('userData',dir);
const id='org.dkds.synthetic-candidate',bootstrap={ownerWebContentsId:987,activityId:'synthetic-top',projectTabId:'synthetic-tab',project:{host:{projectId:'synthetic-project'}},pluginWindow:{pluginId:id,version:'1.0.0'}};
const ownerTransport=makeOwner({bootstrapFor:()=>bootstrap,isReady:()=>true,expectedUrl:pathToFileURL(oldHtml).href,timeoutMs:2500});
let selected=null,dropFirstCommit=false,dropped=0,droppedPublication=0;
const service=makeCandidate({BrowserWindow,appRoot:root,entry,preload:path.join(__dirname,'electron-hot-candidate-proof-preload.cjs'),
 ownerTransport,currentOwner:()=>selected,compareAndSwap:(old,next)=>{if(!sameOwner(selected,old))return false;selected=next;return true;},allowSynthetic:m=>m.id===id,timeoutMs:1500});
const timeout=setTimeout(()=>{console.error('Candidate proof timed out');app.exit(1);},45000);
function pkg(version,failPublish){
 const manifest={id,name:'Synthetic candidate',version,apiVersion:'1.19.0',entry:'plugin.js',pluginType:'workbench',window:{activity:bootstrap.activityId,runtime:'runtime.js',prewarm:false,reuse:true,persistence:'project'},platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'shared'}}};
 const source='DKDSPlugins.define('+JSON.stringify(manifest)+',async()=>({hotUpdateReady:()=>true,commitHotUpdate:()=>{window.fixtureCounts.commit++;return true;},publishHotUpdate:()=>{if(window.electronAPI.isHotUpdateCandidatePublished())throw Error("Native publication arrived before local ACK");window.fixtureCounts.publish++;return '+String(!failPublish)+';},rollbackHotUpdate:()=>{throw Error("Isolated candidate must be destroyed, not unloaded");}}));';
 return normalizePluginPackage({schema:1,manifest,files:{'plugin.js':source,'runtime.js':'(()=>{})();'}});
}
const ownerSource=fs.readFileSync(path.join(root,'src/core/plugins/kernel/modules/hot-update-owner.js'),'utf8');
const candidateSource=fs.readFileSync(path.join(root,'src/core/plugins/kernel/modules/hot-update-candidate.js'),'utf8');
async function execute(wc,source){
 const result=await wc.executeJavaScript(`(async()=>{try{return {ok:await (${source})}}catch(error){return {error:String(error),stack:error?.stack}}})()`);
 assert.equal(Object.hasOwn(result,'ok'),true,JSON.stringify(result));return result.ok;
}
app.whenReady().then(async()=>{
 ipcMain.on('windows:activityHotOwnerReply',(event,payload)=>ownerTransport.reply(event,payload));
 ipcMain.handle('windows:hotCandidateBootstrap',event=>service.bootstrap(event));
 ipcMain.handle('windows:hotCandidateReady',(event,receipt)=>service.ready(event,receipt));
 ipcMain.on('windows:hotCandidateDecisionReply',(event,payload)=>{
  if(dropFirstCommit&&payload.method==='commit'&&dropped===0&&payload.result===true){dropped++;return;}
  service.decisionReply(event,payload);
 });
 ipcMain.on('windows:hotCandidatePublicationReply',(event,payload)=>{
  if(dropFirstCommit&&droppedPublication===0&&payload.result===true){droppedPublication++;return;}
  service.publicationReply(event,payload);
 });
 ipcMain.handle('proof:candidateWriteAllowed',event=>service.canWrite(event));
 const oldWin=new BrowserWindow({show:false,webPreferences:{preload:path.join(__dirname,'electron-dedicated-owner-proof-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false}});
 await oldWin.loadFile(oldHtml);
 const owner=ownerTransport.owner(oldWin);assert.ok(owner);selected=owner;
 const oldWc=oldWin.webContents;
 const oldSetup=`(()=>{
  const module={exports:{}},require=id=>({'./context':{},'./bootstrap':{},'./lifecycle':{}}[id]);
  ${ownerSource}
  const owner=${JSON.stringify(owner)},identity=[{},{}],proofState={locked:false,releases:0};
  const host=window.DKDSPluginWindowHotUpdateOwner.host({bridge:window.electronAPI,body:()=>document.body,readScope:()=>({
   ready:true,pluginId:owner.pluginId,version:owner.version,projectId:owner.projectId,tabId:owner.tabId,activityId:owner.activityId,identity,artifactRevision:7,pendingArtifacts:false})});
  const instance={prepareHotUpdate:o=>({ready:true,owner:o,release:()=>{proofState.releases++;}})};
  const controller=module.exports.create({readBinding:host.readHotUpdateOwner,inspect:()=>({instance,version:owner.version}),
   lock:()=>{if(proofState.locked)return null;proofState.locked=true;return()=>{proofState.locked=false;}},freeze:host.freezeHotUpdateOwner,
   snapshot:()=>({rows:[11,22]}),nonce:()=>crypto.randomUUID()});
  if(!host.registerHotUpdateOwner(controller))throw Error('old owner registration failed');
  window.proofOld=()=>({locked:proofState.locked,inert:document.body.inert,releases:proofState.releases});
  return true;
 })()`;
 assert.equal(await execute(oldWc,oldSetup),true);
 async function hold(){
  const lease=await ownerTransport.call(oldWin,'prepare');assert.equal(lease.ready,true);
  const cp=await ownerTransport.call(oldWin,'checkpoint',{leaseId:lease.leaseId});
  assert.deepEqual(cp.pluginState,{rows:[11,22]});return cp;
 }
 async function stage(version,failPublish,cp){
  const row=service.stage({oldWindow:oldWin,owner,checkpoint:cp,pkg:pkg(version,failPublish)});
  const wc=row.win.webContents;
  // The production stage owns loadFile; wait its exact initial navigation.
  await row.loadPromise;
  const setup=`(async()=>{
   const module={exports:{}},require=id=>({'./context':{},'./bootstrap':{},'./lifecycle':{},'./hot-update-owner':{}}[id]);
   ${candidateSource}
   const boot=await window.electronAPI.getActivityWindowBootstrap(),descriptor=window.electronAPI.currentHotUpdateCandidate();
   const candidate=window.DKDSPluginWindowHotUpdateCandidate.create({bridge:window.electronAPI,bootstrap:boot,body:()=>document.body});
   window.fixtureCounts={commit:0,publish:0};let syntheticDefinition=null;
   window.DKDSPlugins={define:(manifest,activate)=>{syntheticDefinition={manifest,activate}}};
   (0,eval)(boot.pluginWindow.packageFiles['plugin.js']);
   if(syntheticDefinition.manifest.version!==descriptor.owner.version)throw Error('versioned package mismatch');
   const instance=await syntheticDefinition.activate(),local={snapshot:null},project=boot.project;
   const controller=module.exports.create({descriptor,inspect:()=>({instance,version:syntheticDefinition.manifest.version}),
    readProject:()=>({id:boot.projectTabId,projectId:project.host.projectId,pluginState:project.plugins}),
    restore:(_owner,value)=>{local.snapshot=JSON.parse(JSON.stringify(value));return true;},capture:()=>local.snapshot,release:candidate.host.releaseHotUpdateCandidate});
   candidate.host.registerHotUpdateCandidate(controller);
   if(!candidate.restore())throw Error('strict restore failed');
   await candidate.reportReady();window.proofCandidate=()=>({inert:document.body.inert,staged:candidate.staged(),nativePublished:window.electronAPI.isHotUpdateCandidatePublished(),counts:{...window.fixtureCounts}});
   return true;
  })()`;
  assert.equal(await execute(wc,setup),true);
  assert.equal((await service.waitReady(row)).restored,true);
  assert.equal(await wc.executeJavaScript('window.electronAPI.probeWriteAllowed()'),false);
  return row;
 }
 const cp1=await hold(),failed=await stage('2.0.0',true,cp1);
 assert.equal((await service.commit(failed)).state,'rollback');assert.equal(sameOwner(selected,owner),true);assert.equal(failed.win.isDestroyed(),true);assert.equal(oldWin.isDestroyed(),false);
 assert.equal((await ownerTransport.call(oldWin,'release',{leaseId:cp1.leaseId})).state,'released');
 const cp2=await hold();dropFirstCommit=true;const good=await stage('3.0.0',false,cp2);
 assert.equal((await service.commit(good)).state,'applied');assert.equal(dropped,1);assert.equal(droppedPublication,1);assert.equal(sameOwner(selected,good.owner),true);
 assert.equal(await good.win.webContents.executeJavaScript('window.electronAPI.probeWriteAllowed()'),true);
 const after=await good.win.webContents.executeJavaScript('window.proofCandidate()');
 assert.equal(after.inert,false);assert.equal(after.staged,false);assert.equal(after.nativePublished,true);assert.deepEqual(after.counts,{commit:1,publish:1});
 assert.equal(oldWin.isDestroyed(),false);assert.equal((await oldWc.executeJavaScript('window.proofOld()')).locked,true);assert.equal(ownerTransport.reserved(oldWin),true);
 assert.equal(service.revoke(good),true);
 const revoked=await good.win.webContents.executeJavaScript('(async()=>{for(let i=0;i<100;i++){const row=window.proofCandidate();if(!row.nativePublished)return row;await new Promise(r=>setTimeout(r,10));}return window.proofCandidate();})()');
 assert.equal(revoked.inert,true);assert.equal(revoked.staged,true);assert.equal(revoked.nativePublished,false);
 assert.equal(await good.win.webContents.executeJavaScript('window.electronAPI.probeWriteAllowed()'),false);
 console.log('WINDOWS ELECTRON ISOLATED CANDIDATE PROOF PASS: failed publish rollback, exact CAS, commit and affirmative replay, native marker revoked; old owner retained.');
 clearTimeout(timeout);good.win.destroy();oldWin.destroy();app.exit(0);
}).catch(error=>{console.error(error);clearTimeout(timeout);app.exit(1);});
app.on('will-quit',()=>{try{fs.rmSync(dir,{recursive:true,force:true});}catch{}});
