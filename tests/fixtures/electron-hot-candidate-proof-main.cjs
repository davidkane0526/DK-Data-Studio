'use strict';
// Synthetic-only isolated native candidate proof. Actual controller/bridge,
// real WebContents and ephemeral partition, no instrument or live data.
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {create:makeOwner,sameOwner}=require('../../desktop/main-modules/auxiliary-hot-owner-transport');
const {create:makeCandidate}=require('../../desktop/main-modules/auxiliary-hot-candidate-runtime');
const {normalizePluginPackage}=require('../../desktop/plugin-package');
const {create:makeRegistry}=require('../../desktop/main-modules/auxiliary-hot-durable-registry');
const root=path.resolve(__dirname,'../..'),oldHtml=path.join(__dirname,'electron-dedicated-owner-proof.html'),entry=path.join(__dirname,'electron-hot-candidate-proof.html');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-electron-candidate-proof-'));app.setPath('userData',dir);
const id='org.dkds.synthetic-candidate',bootstrap={ownerWebContentsId:987,activityId:'synthetic-top',projectTabId:'synthetic-tab',project:{host:{projectId:'synthetic-project'}},pluginWindow:{pluginId:id,version:'1.0.0'}};
const ownerTransport=makeOwner({bootstrapFor:()=>bootstrap,isReady:()=>true,expectedUrl:pathToFileURL(oldHtml).href,timeoutMs:2500});
const registryDir=path.join(dir,'native-selection'),registry=makeRegistry({directory:registryDir});
const sentinel=path.join(dir,'measurement-existing.json'),sentinelBytes='{"rows":[11,22],"preserve":true}';fs.writeFileSync(sentinel,sentinelBytes);
let scopeOwner=null,dropFirstCommit=false,dropped=0,droppedPublication=0,recoveryChecks=0;
const syntheticArtifacts=new Map([['synthetic-existing',{rows:[11,22]}]]);
const service=makeCandidate({BrowserWindow,appRoot:root,entry,preload:path.join(__dirname,'electron-hot-candidate-proof-preload.cjs'),
 ownerTransport,currentOwner:()=>scopeOwner&&registry.currentOwner(scopeOwner),
 compareAndSwap:(old,next,info)=>info.phase==='reserve'?registry.reserve(old,next,info):registry.rollback(old,next,info),
 canonicalize:pkg=>registry.stagePackage(pkg).package,
 armAuthority:(owner,info)=>{
  const result=registry.arm(owner,info);
  if(result){const restarted=makeRegistry({directory:registryDir}),recovery=restarted.recover(owner);assert.equal(recovery.state,'reconcile-required');assert.equal(recovery.record.phase,'armed');assert.equal(restarted.authorityAllows(owner,info.publicationId),false);recoveryChecks++;}
  return result;
 },finalizeAuthority:(owner,info)=>registry.finalize(owner,info),authorityAllows:(owner,pub)=>registry.authorityAllows(owner,pub),
 authorizeSyntheticAction:(_owner,request)=>request.operation==='read-existing'?syntheticArtifacts.has(request.artifactId):
   /^synthetic-[a-z0-9-]+$/.test(request.artifactId)&&!syntheticArtifacts.has(request.artifactId),
 allowSynthetic:m=>m.id===id,timeoutMs:1500});
const timeout=setTimeout(()=>{console.error('Candidate proof timed out');app.exit(1);},45000);
function pkg(version,failPublish){
 const manifest={id,name:'Synthetic candidate',version,apiVersion:'1.19.0',entry:'plugin.js',pluginType:'workbench',window:{activity:bootstrap.activityId,runtime:'runtime.js',prewarm:false,reuse:true,persistence:'project'},platformPresentation:{desktop:{mode:'shared'},mobile:{mode:'shared'}}};
 const source='DKDSPlugins.define('+JSON.stringify(manifest)+',async()=>({hotUpdateReady:()=>true,commitHotUpdate:()=>{window.fixtureCounts.commit++;return true;},publishHotUpdate:()=>{if(window.electronAPI.isHotUpdateCandidatePublished())throw Error("Native publication arrived before local ACK");window.fixtureCounts.publish++;return '+String(!failPublish)+';},rollbackHotUpdate:()=>{throw Error("Isolated candidate must be destroyed, not unloaded");}}));';
 return normalizePluginPackage({schema:1,manifest,files:{'plugin.js':source,'runtime.js':'(()=>{})();'}});
}
const connectionSource=fs.readFileSync(path.join(root,'src/core/plugins/kernel/modules/hot-update-connection.js'),'utf8');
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
 ipcMain.handle('proof:candidateScopedAction',(event,request)=>{
  if(!service.authorizeBoundAction(event,request))return false;
  if(request.operation==='append-new')syntheticArtifacts.set(request.artifactId,{synthetic:true});
  return true;
 });
 const oldWin=new BrowserWindow({show:false,webPreferences:{preload:path.join(__dirname,'electron-dedicated-owner-proof-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false}});
 await oldWin.loadFile(oldHtml);
 const owner=ownerTransport.owner(oldWin);assert.ok(owner);scopeOwner=owner;
 const baseline=registry.stagePackage(pkg('1.0.0',false));assert.equal(registry.initialize(owner,baseline.packageDigest),true);
 const oldWc=oldWin.webContents;
 const oldSetup=`(()=>{
  const connectionModule={exports:{}};new Function('module','exports',${JSON.stringify(connectionSource)})(connectionModule,connectionModule.exports);
  const module={exports:{}},require=id=>({'./context':{},'./bootstrap':{},'./lifecycle':{},'./hot-update-connection':connectionModule.exports}[id]);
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
   const connectionModule={exports:{}};new Function('module','exports',${JSON.stringify(connectionSource)})(connectionModule,connectionModule.exports);
   const module={exports:{}},require=id=>({'./context':{},'./bootstrap':{},'./lifecycle':{},'./hot-update-owner':{},'./hot-update-connection':connectionModule.exports}[id]);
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
  const blocked={capability:'synthetic.artifacts',operation:'append-new',artifactId:'synthetic-new',pluginId:id,projectId:owner.projectId,tabId:owner.tabId};
  assert.equal(await wc.executeJavaScript('window.electronAPI.probeScopedAction('+JSON.stringify(blocked)+')'),false);
  return row;
 }
 const cp1=await hold(),failed=await stage('2.0.0',true,cp1);
 assert.equal((await service.commit(failed)).state,'rollback');assert.equal(sameOwner(registry.currentOwner(owner),owner),true);assert.equal(failed.win.isDestroyed(),true);assert.equal(oldWin.isDestroyed(),false);
 assert.equal((await ownerTransport.call(oldWin,'release',{leaseId:cp1.leaseId})).state,'released');
 const cp2=await hold();dropFirstCommit=true;const good=await stage('3.0.0',false,cp2);
 assert.equal((await service.commit(good)).state,'applied');assert.equal(dropped,1);assert.equal(droppedPublication,1);assert.equal(sameOwner(registry.currentOwner(owner),good.owner),true);
 assert.equal(await good.win.webContents.executeJavaScript('window.electronAPI.probeWriteAllowed()'),true);
 const after=await good.win.webContents.executeJavaScript('window.proofCandidate()');
 assert.equal(after.inert,false);assert.equal(after.staged,false);assert.equal(after.nativePublished,true);assert.deepEqual(after.counts,{commit:1,publish:1});
 const action={capability:'synthetic.artifacts',operation:'append-new',artifactId:'synthetic-new',pluginId:id,projectId:owner.projectId,tabId:owner.tabId};
 const run=request=>good.win.webContents.executeJavaScript('window.electronAPI.probeScopedAction('+JSON.stringify(request)+')');
 assert.equal(await run({...action,projectId:'wrong-project'}),false);
 assert.equal(await run({...action,operation:'delete',artifactId:'synthetic-existing'}),false);
 assert.equal(await run({...action,artifactId:'synthetic-existing'}),false);
 assert.equal(await run({...action,operation:'read-existing',artifactId:'synthetic-existing'}),true);
 assert.equal(await run(action),true);assert.equal(await run(action),false);
 assert.deepEqual(syntheticArtifacts.get('synthetic-existing'),{rows:[11,22]});

 assert.equal(oldWin.isDestroyed(),false);assert.equal((await oldWc.executeJavaScript('window.proofOld()')).locked,true);assert.equal(ownerTransport.reserved(oldWin),true);
 const restarted=makeRegistry({directory:registryDir}),recovery=restarted.recover(good.owner);
 assert.equal(recovery.state,'published-needs-rebind');assert.equal(recovery.record.current.version,'3.0.0');assert.equal(restarted.authorityAllows(good.owner,recovery.record.publicationId),false);
 assert.equal(registry.readPackageByDigest(recovery.record.packageDigest).manifest.version,'3.0.0');assert.equal(recoveryChecks,1);
 assert.equal(fs.readFileSync(sentinel,'utf8'),sentinelBytes);
 assert.equal(service.revoke(good),true);
 const revoked=await good.win.webContents.executeJavaScript('(async()=>{for(let i=0;i<100;i++){const row=window.proofCandidate();if(!row.nativePublished)return row;await new Promise(r=>setTimeout(r,10));}return window.proofCandidate();})()');
 assert.equal(revoked.inert,true);assert.equal(revoked.staged,true);assert.equal(revoked.nativePublished,false);
 assert.equal(await good.win.webContents.executeJavaScript('window.electronAPI.probeWriteAllowed()'),false);
 console.log('WINDOWS ELECTRON ISOLATED CANDIDATE PROOF PASS: failed publish rollback, exact CAS, commit and affirmative replay, native marker revoked; durable restart recovery, owner-bound append-only proof and old measurement sentinel preserved.');
 clearTimeout(timeout);good.win.destroy();oldWin.destroy();app.exit(0);
}).catch(error=>{console.error(error);clearTimeout(timeout);app.exit(1);});
app.on('will-quit',()=>{try{fs.rmSync(dir,{recursive:true,force:true});}catch{}});
