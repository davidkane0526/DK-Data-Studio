'use strict';
// Real DKTS plugin code and full Electron product host, with no instrument,
// network permission, real measurement, or existing project/recovery data.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),mode=process.argv.includes('--rollback')?'rollback':'success';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||!process.env.DKDS_DKTS_PROOF_PACKAGES||process.platform!=='win32')throw Error('Hosted actual DKTS no-device proof only.');
const profile=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-electron-main-product-'));app.setAppPath(root);app.setPath('userData',profile);
const {readValidatedPluginPackageBytes}=require('../../desktop/plugin-package-reader'),{generation}=require('../../desktop/main-modules/plugin-hot-runtime');
const id='com.dkts.keithley-4200',activity='dkts-keithley-4200',hashes={'0.8.264':'6d8e7223650b28456b4ea95e801aa4122ea03b3b8d651ed5e874d86955a9f6e1','0.8.265':'7ae986321f1880c98b55eee1b855d02ca2e2d9d3ecfc32b03ab4072334a5b05d'};
function read(v){const bytes=fs.readFileSync(path.join(process.env.DKDS_DKTS_PROOF_PACKAGES,'dkts-'+v+'.dkplugin'));assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),hashes[v]);const pkg=readValidatedPluginPackageBytes(bytes);assert.equal(pkg.manifest.id,id);assert.equal(pkg.manifest.version,v);return pkg;}
const old=read('0.8.264'),next=read('0.8.265');
const product=require('../../desktop/main').enableOfflineMainHotProof(new Set([generation(old),generation(next)]),{targetId:id,failCandidatePublication:mode==='rollback'});product.install(old);
const sentinel=path.join(profile,'measurement-existing.json'),saved='{"userMeasurement":[17,-2],"unchanged":true}';fs.writeFileSync(sentinel,saved,{flag:'wx'});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,ms=50000){let last;const end=Date.now()+ms;while(Date.now()<end){try{const r=await fn();if(r)return r;}catch(e){last=e;}await sleep(200);}throw Error(label+' timed out '+String(last||''));}
async function evaluate(wc,source){const result=await wc.executeJavaScript('(async()=>{try{return {value:await ('+source+')}}catch(error){return {error:String(error),stack:error?.stack}}})()');assert.equal(Object.hasOwn(result,'value'),true,JSON.stringify(result));return result.value;}
const fail=e=>{console.error('REAL DKTS NO-DEVICE PROOF FAILURE',e);process.exitCode=1;app.exit(1);};
const timeout=setTimeout(()=>fail(Error('Real DKTS no-device proof timeout')),150000);
process.on('unhandledRejection',fail);process.on('uncaughtException',fail);
app.whenReady().then(async()=>{
 const main=await wait('actual primary BrowserWindow',()=>product.primary()),wc=main.webContents,pid=process.pid;
 wc.on('console-message',(_event,details)=>{if(details?.level==='error'||details?.level==='warning')console.error('renderer:',details.message);});
 await wait('actual DKTS plus mandatory Core providers',()=>evaluate(wc,`DKDSPlugins.manager.get('${id}')?.active&&!DKDSPlugins.startupState().deferredPending`));
 await evaluate(wc,`(async()=>{for(const row of DKDSPlugins.manager.list())if(row.window?.activity)await DKDSPlugins.manager.setPrewarm(row.id,false);return true;})()`);
 const selected=await evaluate(wc,`DKDSPlugins.workspace.setSuper('${id}')`);assert.equal(selected.available,true);assert.equal(selected.activityId,activity);
 await wait('primary only after ordinary prewarm reconciliation',()=>BrowserWindow.getAllWindows().length===1);
 // Import two disposable canonical project records at the real project-loader
 // SDK seam. This intentionally does not create unresolved undo/draft state.
 const seeded=await evaluate(wc,`(async()=>{
  const D=window.DKDSData,plugins=window.DKDSPlugins.project.serialize({}, {strict:true}),ids=[];
  for(const [suffix,value,transient] of [['a',31,false],['b',41,true]]){
   const store=D.createStore();store.add({...D.createSeries({id:'dkts-proof-'+suffix,x:[0,1],y:[value,value+1]}),transient});
   const project={format:'dk-data-studio-project',schemaVersion:3,version:'3.72.93',dataModel:D.serializeStore(store,{includeTransient:true}),plugins,host:{projectId:'project-'+(suffix==='a'?'1':'2').repeat(32)}};
   const raw=new TextEncoder().encode(JSON.stringify(project)),base64=btoa(Array.from(raw,b=>String.fromCharCode(b)).join(''));
   const ok=await DKDSCapabilities.invoke('core.project-loader','openBase64',{base64,path:'fixture-'+suffix+'.dkds.json'});if(ok!==true)throw Error('Core project import failed.');
   const tabs=await DKDSKernel.call('project.list');const tab=tabs.find(t=>t.active);ids.push({tabId:tab.id,projectId:project.host.projectId,suffix,value,transient});
  }
  return ids;
 })()`);
 assert.equal(seeded.length,2);assert.notEqual(seeded[0].tabId,seeded[1].tabId);
 async function readCurrent(view){
  await evaluate(wc,`(()=>{const e=[...document.querySelectorAll('#projectTabs [data-tab-id]')].find(el=>el.dataset.tabId===${JSON.stringify(view.tabId)});if(!e)throw Error('Expected original tab missing');e.click();return true;})()`);
  await wait('active exact tab',()=>evaluate(wc,`DKDSKernel.call('project.list').then(t=>t.some(x=>x.id===${JSON.stringify(view.tabId)}&&x.active))`));
  const row=await evaluate(wc,`(async()=>{const rows=await DKDSCapabilities.invoke('core.project-artifacts','list',{includeTransient:true});const artifact=rows.find(a=>a.id==='dkts-proof-${view.suffix}');return {reading:artifact?.y?.[0],transient:artifact?.transient===true,pluginState:DKDSPlugins.project.serialize({}, {strict:true})};})()`);
  assert.equal(row.reading,view.value);assert.equal(row.transient,view.transient);return row.pluginState;
 }
 const before=[];for(const view of seeded)before.push(await readCurrent(view));
 const beforeTabs=await evaluate(wc,'DKDSKernel.call("project.list")');assert.ok(beforeTabs.length>=2);
 // Recovery and current-project scheduling are actual DKTS code. Allow their
 // ordinary idle transition; never falsify recoveryReady or cancel edits.
 await sleep(3000);let result;
 const transientDenial=r=>r.state==='deferred-active'&&(r.reason==='native-resources-busy'||r.reason==='deferred-active'&&/Main plugin is busy:|Main UI cannot be frozen/.test(r.error||''));
 for(let attempt=0;attempt<20;attempt++){const v=seeded[1];result=await product.apply({pluginId:id,projectId:v.projectId,tabId:v.tabId,activityId:activity},next);console.log('ACTUAL DKTS NO-DEVICE ATTEMPT:',result?.state,result?.reason||'',result?.error||'');if(!transientDenial(result))break;await sleep(400+(attempt*137)%900);}
 assert.equal(result.state,mode==='rollback'?'rollback':'applied',JSON.stringify(result));assert.equal(main.webContents,wc);assert.equal(process.pid,pid);
 await wait('exact native publication and live startup',()=>evaluate(wc,'electronAPI.isMainHotUpdateLive()&&!document.body.inert'));
 const version=mode==='rollback'?'0.8.264':'0.8.265';assert.equal(await evaluate(wc,`DKDSPlugins.manager.get('${id}').version`),version);
 assert.deepEqual(await evaluate(wc,'DKDSKernel.call("project.list")'),beforeTabs);
 for(let i=0;i<seeded.length;i++)assert.deepEqual(await readCurrent(seeded[i]),before[i]);
 const installed=await evaluate(wc,'electronAPI.pluginExternalList()');assert.ok(installed.packages.some(p=>p.manifest.id===id&&p.manifest.version===version));
 assert.equal(fs.readFileSync(sentinel,'utf8'),saved);
 console.log('WINDOWS ELECTRON REAL DKTS NO-DEVICE HOT PROOF PASS: '+mode+' exact .264/.265 package, real DKTS slices, native selector, original tabs/artifact and same WebContents; no instrument access.');
 clearTimeout(timeout);app.exit(0);
}).catch(fail);
app.on('will-quit',()=>{try{fs.rmSync(profile,{recursive:true,force:true});}catch{}});
