'use strict';
// Disposable hosted packaged derivative only. Runs the real branded host and
// actual DKTS check-update contribution, not enableOfflineMainHotProof.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||process.platform!=='win32')throw Error('Packaged hosted DKTS proof only.');
const profile=path.resolve(process.env.DKTS_PACKAGED_PROOF_PROFILE||''),base=path.resolve(process.env.RUNNER_TEMP);
assert.match(path.relative(base,profile),/^dkts-packaged-hot-profile-[a-zA-Z0-9]+$/);fs.mkdirSync(profile,{recursive:true});
const traceFile=path.join(profile,'proof-trace.log'),receiptFile=path.join(profile,'proof-receipt.json');
const trace=message=>fs.appendFileSync(traceFile,String(message)+'\n');trace('Actual packaged driver entry PID '+process.pid);
const {app,BrowserWindow}=require('electron');
if(!app?.isPackaged||path.basename(app.getAppPath())!=='app.asar'){trace('PACKAGED_IDENTITY_UNAVAILABLE');throw Error('Real app.asar required.');}
trace('App packaged identity accepted');app.setPath('userData',profile);
const mode=process.env.DKTS_PACKAGED_PROOF_MODE;assert.ok(['baseline','success'].includes(mode));
const id='com.dkts.keithley-4200',activity='dkts-keithley-4200';
const sentinel=path.join(profile,'measurement-existing.json'),saved='{"userMeasurement":[17,-2],"unchanged":true}';fs.writeFileSync(sentinel,saved,{flag:'wx'});
try{require('./main.js');trace('Actual production main loaded');}catch(error){trace('MAIN_LOAD_FAILED '+String(error?.stack||error));app.exit(1);throw error;}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,ms=60000){let last;const end=Date.now()+ms;while(Date.now()<end){try{const r=await fn();if(r)return r;}catch(e){last=e;}await sleep(180);}throw Error(label+' timed out '+String(last||''));}
async function evaluate(wc,source){const result=await wc.executeJavaScript('(async()=>{try{return {value:await ('+source+')}}catch(error){return {error:String(error),stack:error?.stack}}})()');assert.equal(Object.hasOwn(result,'value'),true,JSON.stringify(result));return result.value;}
const fail=e=>{trace('PACKAGED REAL DKTS PROOF FAILURE '+String(e?.stack||e));console.error('PACKAGED REAL DKTS PROOF FAILURE',e);process.exitCode=1;app.exit(1);};
function confirm(marker){fs.writeFileSync(receiptFile,JSON.stringify({schema:1,mode,pid:process.pid,packaged:app.isPackaged,marker}),{flag:'wx'});trace(marker);console.log(marker);}
const timeout=setTimeout(()=>fail(Error('Packaged actual DKTS proof timeout')),180000);
process.on('unhandledRejection',fail);process.on('uncaughtException',fail);
app.whenReady().then(async()=>{
 const main=await wait('actual primary BrowserWindow',()=>BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()&&/\/src\/index\.html(?:$|\?)/.test(w.webContents.getURL().replaceAll('\\','/')))),wc=main.webContents,pid=process.pid;
 trace('Actual primary BrowserWindow '+wc.id);wc.on('console-message',(_event,details,message)=>{const text=typeof details?.message==='string'?details.message:typeof message==='string'?message:'';if(/DKTS recovery|Recovery data unreadable|DKDS startup|DKTS signed plugin channel/i.test(text)){trace('PACKAGED DKTS LOG: '+text);console.error('PACKAGED DKTS LOG:',text);}});
 await wait('actual bundled .264 plus deferred providers',()=>evaluate(wc,`DKDSPlugins.manager.get('${id}')?.version==='0.8.264'&&DKDSPlugins.manager.get('${id}')?.active&&!DKDSPlugins.startupState().deferredPending`));
 trace('Actual bundled plugin active');assert.equal(await evaluate(wc,'electronAPI.officialDktsUpdateAvailable()'),true,'real packaged native signer and exact baseline must pass');
 assert.equal(await evaluate(wc,`DKDSPlugins.workspace.super().pluginId==='${id}'`),true);
 if(mode==='baseline'){
  const seal=JSON.parse(fs.readFileSync(path.join(app.getAppPath(),'config/dkts-official-plugin-seal.json'),'utf8'));
  assert.equal(seal.expectedKeySha256,'0b934e8cdf5b98d3700a95d0c67aed1d71ab3b4eb6b43e11bcfff7a8b0472a2e');
  assert.equal(fs.readFileSync(sentinel,'utf8'),saved);
  confirm('WINDOWS ELECTRON PACKAGED OFFICIAL DKTS BASELINE SEAL PASS: actual app.asar, pinned official recovery public key and exact bundled .264 package, real native signed route available.');
  clearTimeout(timeout);app.exit(0);return;
 }
 await evaluate(wc,`(async()=>{for(const row of DKDSPlugins.manager.list())if(row.window?.activity)await DKDSPlugins.manager.setPrewarm(row.id,false);return true;})()`);
 await wait('only actual primary window',()=>BrowserWindow.getAllWindows().length===1);
 async function waitWorkspaceUi(label){
  await wait(label,()=>evaluate(wc,'!!document.querySelector("#dktsKeithley4200Page [data-dkts-page-select]")&&!document.querySelector("[data-dkts-recovery-preview=true]")'));
 }
 await waitWorkspaceUi('initial actual normal workspace');
 const seeded=await evaluate(wc,`(async()=>{
  const D=window.DKDSData,plugins=window.DKDSPlugins.project.serialize({}, {strict:true}),ids=[];
  for(const [suffix,value,transient] of [['a',31,false],['b',41,true]]){
   const store=D.createStore();store.add({...D.createSeries({id:'dkts-proof-'+suffix,x:[0,1],y:[value,value+1]}),transient});
   const project={format:'dk-data-studio-project',schemaVersion:3,version:'3.72.93',dataModel:D.serializeStore(store,{includeTransient:true}),plugins,host:{projectId:'project-'+(suffix==='a'?'1':'2').repeat(32)}};
   const raw=new TextEncoder().encode(JSON.stringify(project)),base64=btoa(Array.from(raw,b=>String.fromCharCode(b)).join(''));
   const ok=await DKDSCapabilities.invoke('core.project-loader','openBase64',{base64,path:'fixture-'+suffix+'.dkds.json'});if(ok!==true)throw Error('Core project import failed.');
   const tabs=await DKDSKernel.call('project.list');const tab=tabs.find(t=>t.active);ids.push({tabId:tab.id,projectId:project.host.projectId,suffix,value,transient});
  }return ids;
 })()`);
 assert.equal(seeded.length,2);assert.notEqual(seeded[0].tabId,seeded[1].tabId);
 async function readCurrent(view){
  await evaluate(wc,`(()=>{const e=[...document.querySelectorAll('#projectTabs [data-tab-id]')].find(el=>el.dataset.tabId===${JSON.stringify(view.tabId)});if(!e)throw Error('Expected original tab missing');e.click();return true;})()`);
  await wait('active exact tab',()=>evaluate(wc,`DKDSKernel.call('project.list').then(t=>t.some(x=>x.id===${JSON.stringify(view.tabId)}&&x.active))`));
  const row=await evaluate(wc,`(async()=>{const rows=await DKDSCapabilities.invoke('core.project-artifacts','list',{includeTransient:true});const artifact=rows.find(a=>a.id==='dkts-proof-${view.suffix}');return {reading:artifact?.y?.[0],transient:artifact?.transient===true,pluginState:DKDSPlugins.project.serialize({}, {strict:true})};})()`);
  assert.equal(row.reading,view.value);assert.equal(row.transient,view.transient);return row.pluginState;
 }
 const before=[];for(const view of seeded)before.push(await readCurrent(view));const beforeTabs=await evaluate(wc,'DKDSKernel.call("project.list")');
 await waitWorkspaceUi('imported actual normal workspace');await sleep(1200);
 // Actual plugin manager action uses the exact signed SDK facade and UI state.
 const action=`(async()=>{const row=DKDSPlugins.registry.list('ui.pluginManagerActions').find(r=>r.pluginId==='${id}'&&r.id==='check-update');if(!row||typeof row.value?.onInvoke!=='function')throw Error('Actual DKTS check action unavailable');await row.value.onInvoke();return document.getElementById('statusBarMessage')?.textContent;})()`;
 const initial=await evaluate(wc,action);console.log('PACKAGED DKTS CHECK ACTION:',initial);
 assert.match(initial,/已验证并暂存|verified and staged|正在热更新|applying hot update/);
 await wait('exact native publication and live startup',()=>evaluate(wc,`DKDSPlugins.manager.get('${id}')?.version==='0.8.265'&&electronAPI.isMainHotUpdateLive()&&!document.body.inert`),70000);
 assert.equal(main.webContents,wc);assert.equal(process.pid,pid);
 assert.deepEqual(await evaluate(wc,'DKDSKernel.call("project.list")'),beforeTabs);
 for(let i=0;i<seeded.length;i++)assert.deepEqual(await readCurrent(seeded[i]),before[i]);
 const result=await evaluate(wc,action);assert.match(result,/已热更新，无需重启|applied without restart/);
 const installed=await evaluate(wc,'electronAPI.pluginOverrideList()');assert.ok(installed.packages.some(p=>p.manifest.id===id&&p.manifest.version==='0.8.265'));
 assert.equal(fs.readFileSync(sentinel,'utf8'),saved);
 confirm('WINDOWS ELECTRON PACKAGED ACTUAL DKTS SIGNED HOT UI PASS: real production adapter, exact .264/.265 package, native signed check/install, same process/window, two original tabs/artifacts, no restart and no real device.');
 clearTimeout(timeout);app.exit(0);
}).catch(fail);
