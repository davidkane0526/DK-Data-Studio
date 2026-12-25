'use strict';
// Real Electron isolated generated Core + native package storage and
// context-isolated IPC. Only synthetic chooser/approval input, no user data.
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {writePluginPackage,readValidatedPluginPackageBytes}=require('../../desktop/plugin-package-reader');
const {createPluginPackageRuntime}=require('../../desktop/main-modules/plugin-package-runtime');
const {create,createOwnerIdentity,exposed,generation}=require('../../desktop/main-modules/plugin-hot-runtime');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Hosted Windows proof only.');
const dir=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-electron-algorithm-proof-')),root=path.resolve(__dirname,'../..');
const html=path.join(__dirname,'electron-cooperative-algorithm-proof.html'),base=require('../../sdk/templates/cooperative-algorithm-provider/plugin.json'),id=base.id;
app.setPath('userData',dir);app.setAppPath(root);
let win,stage,selection,version='1.1.0',bad=true,confirmations=0;
const runtime=createPluginPackageRuntime({app,BrowserWindow}),lookup=()=>runtime.installedExternalPluginPackages().find(p=>p.manifest.id===id);
const paths=new Map();
function packageFor(version,bad=false){
 const manifest={...base,name:'Cooperative Algorithm QA',version,algorithmProvides:[{...base.algorithmProvides[0],version}]};
 const a=manifest.algorithmProvides[0],factor=version==='1.2.0'?3:2;
 const body='globalThis.__algorithmProofRaw=(globalThis.__algorithmProofRaw||0)+1;DKDSPlugins.define('+JSON.stringify(manifest)+',ctx=>{ctx.analysis.algorithms.register('+JSON.stringify(bad?'wrong.algorithm':a.id)+',{version:'+JSON.stringify(version)+',category:'+JSON.stringify(a.category)+',title:"Scale Y",run:input=>Array.isArray(input)?input.map(v=>v*'+factor+'):new Promise(resolve=>{globalThis.__algorithmProofResolve=()=>resolve(input.rows.map(v=>v*'+factor+'));})});});';
 const file=path.join(dir,version+'.dkplugin');fs.writeFileSync(file,writePluginPackage({schema:1,manifest,files:{'plugin.js':body}}),{flag:'wx'});paths.set(version,file);
 return readValidatedPluginPackageBytes(fs.readFileSync(file));
}
const old=packageFor('1.0.0'),badPackage=packageFor('1.1.0',true),good=packageFor('1.2.0');
const expected=new Map([[old.manifest.version,generation(old)],[badPackage.manifest.version,generation(badPackage)],[good.manifest.version,generation(good)]]);
const sentinel=path.join(dir,'raw-synthetic-sentinel'),sentinelBytes='{"raw":[-7,29],"protected":true}';fs.writeFileSync(sentinel,sentinelBytes,{flag:'wx'});
const identify=createOwnerIdentity({primary:()=>win,expectedUrl:pathToFileURL(html).href,revoke:wc=>stage.revoke(wc)});
stage=create({identify,lookup:()=>lookup(),planFor:runtime.pluginInstallPlan,commit:runtime.commitPluginInstall,hasWindow:()=>false});
const timeout=setTimeout(()=>{console.error('Electron algorithm hot proof timed out');app.exit(1);},45000);
app.whenReady().then(async()=>{
 runtime.commitPluginInstall(runtime.pluginInstallPlan(old));
 ipcMain.handle('proof:list',()=>({packages:[exposed(lookup())]}));
 ipcMain.handle('proof:select',event=>{
  const owner=identify(event);assert.ok(owner);const next=readValidatedPluginPackageBytes(fs.readFileSync(paths.get(version)));
  assert.equal(generation(next),expected.get(version));const plan=runtime.pluginInstallPlan(next);
  selection={plan,owner,token:'exact-'+version};return {ok:true,token:selection.token,exists:true,installationKind:'external',manifest:plan.manifest,previousVersion:plan.previousVersion};
 });
 ipcMain.handle('proof:install',(event,token)=>{
  assert.equal(token,selection?.token);const owner=identify(event);assert.equal(owner?.owner,selection?.owner.owner);assert.equal(owner?.document,selection?.owner.document);
  const {plan}=selection;selection=null;confirmations++;return stage.stage(event,plan,plan);
 });
 ipcMain.handle('proof:begin',(event,args)=>stage.begin(event,args));
 ipcMain.handle('proof:finish',(event,args)=>stage.finish(event,args));
 win=new BrowserWindow({show:false,webPreferences:{preload:path.join(__dirname,'electron-plugin-hot-proof-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 await win.loadFile(html);const wc=win.webContents;
 const evaluate=s=>wc.executeJavaScript(s);
 const before=await evaluate(`(async()=>{await DKDSPlugins.loadExternalEntries();await DKDSPlugins.manager.setEnabled(${JSON.stringify(id)},true);return DKDSPlugins.manager.get(${JSON.stringify(id)});})()`);
 assert.equal(before.version,'1.0.0');assert.equal(before.active,true);
 const oldGeneration=generation(lookup());
 const saved=await evaluate(`(()=>{window.__r={category:'example-transform',id:'example.cooperative-scale-y',version:'1.0.0'};window.__source=Object.freeze([2,3]);window.__saved=Object.freeze({rows:DKDSScientificAlgorithms.run(__r,__source),provenance:DKDSScientificAlgorithms.provenance(__r)});window.__stale=DKDSCapabilities.localProxy('analysis.algorithm:example-transform:example.cooperative-scale-y@1.0.0');return __saved;})()`);
 assert.deepEqual(saved.rows,[4,6]);assert.equal(saved.provenance.algorithmVersion,'1.0.0');
 const failed=await evaluate('DKDSPlugins.external.install()');
 assert.equal(failed.hotUpdateState,'rollback',JSON.stringify({state:failed.hotUpdateState,error:failed.hotUpdateError}));assert.equal(failed.version,'1.0.0');assert.equal(failed.active,true);
 assert.equal(generation(lookup()),oldGeneration);assert.equal(await evaluate('window.__algorithmProofRaw'),2);assert.deepEqual(await evaluate('DKDSScientificAlgorithms.run(__r,__source)'),[4,6]);
 version='1.2.0';bad=false;
 await evaluate('(()=>{window.__oldPromise=DKDSScientificAlgorithms.run(__r,{rows:__source});return true;})()');
 const busy=await evaluate('DKDSPlugins.external.install()');assert.equal(busy.hotUpdateState,'deferred-active');assert.equal(busy.version,'1.0.0');assert.equal(generation(lookup()),oldGeneration);assert.equal(await evaluate('window.__algorithmProofRaw'),2);
 assert.deepEqual(await evaluate('(async()=>{window.__algorithmProofResolve();return await window.__oldPromise})()'),[4,6]);
 const applied=await evaluate('DKDSPlugins.manager.applyPendingUpdate('+JSON.stringify(id)+')');
 assert.equal(applied.hotUpdateState,'applied',JSON.stringify({state:applied.hotUpdateState,error:applied.hotUpdateError}));assert.equal(applied.version,'1.2.0');assert.equal(applied.active,true);
 assert.equal(generation(lookup()),expected.get('1.2.0'));assert.equal(win.webContents,wc);assert.equal(await evaluate('window.__algorithmProofRaw'),3);assert.equal(confirmations,2);
 const answer=await evaluate(`(async()=>{let refused=false;try{__stale.run(__source);}catch{refused=true;}const next={...__r,version:'1.2.0'};return {refused,rows:DKDSScientificAlgorithms.run(next,__source),rpc:await DKDSCapabilities.invoke('analysis.algorithm:example-transform:example.cooperative-scale-y@1.2.0','run',__source),oldStatus:DKDSScientificAlgorithms.diagnose(__r).status,saved:__saved,source:__source,approval:window.__algorithmProofApprovals,algorithms:DKDSScientificAlgorithms.list({owner:${JSON.stringify(id)}}).length,caps:DKDSCapabilities.list({owner:${JSON.stringify(id)}}).length};})()`);
 assert.equal(answer.refused,true);assert.deepEqual(answer.rows,[6,9]);assert.deepEqual(answer.rpc,[6,9]);assert.equal(answer.oldStatus,'missing-version');assert.deepEqual(answer.saved,saved);assert.deepEqual(answer.source,[2,3]);assert.deepEqual(answer.approval,['Cooperative Algorithm QA v1.1.0','Cooperative Algorithm QA v1.2.0']);assert.equal(answer.algorithms,1);assert.equal(answer.caps,1);
 assert.equal(fs.readFileSync(sentinel,'utf8'),sentinelBytes);
 console.log('WINDOWS ELECTRON COOPERATIVE ALGORITHM HOT PROOF PASS: actual generated Core, owner-scoped IPC and exact native ZIP selection, rollback without raw replay, busy same-session authorized retry, current registry/RPC and old provenance unchanged.');
 clearTimeout(timeout);win.destroy();app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timeout);app.exit(1);});
app.on('will-quit',()=>{try{fs.rmSync(dir,{recursive:true,force:true});}catch{}});
