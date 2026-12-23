'use strict';
// Exact actual DKTS plugin and full native Electron product host against a
// disposable strictly local protocol simulator. No physical instrument,
// measurement/output plan, or existing project/recovery data.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),net=require('node:net');
const root=path.resolve(__dirname,'../..'),mode=process.argv.includes('--rollback')?'rollback':'success';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||!process.env.DKDS_DKTS_PROOF_PACKAGES||process.platform!=='win32')throw Error('Hosted actual DKTS connected loopback proof only.');
const profile=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-electron-main-product-'));app.setAppPath(root);app.setPath('userData',profile);
const {readValidatedPluginPackageBytes}=require('../../desktop/plugin-package-reader'),{generation}=require('../../desktop/main-modules/plugin-hot-runtime');
const id='com.dkts.keithley-4200',activity='dkts-keithley-4200',hashes={'0.8.264':'dffe3990a9385a9570584e9395af3f3ca93d992e503d3f8963b45ec206cd3278','0.8.265':'82862981c7ea77d7b17e64ac51c06bc5c5362051962cb408e96780df705b93d6'};
function read(v){const bytes=fs.readFileSync(path.join(process.env.DKDS_DKTS_PROOF_PACKAGES,'dkts-'+v+'.dkplugin'));assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),hashes[v]);const pkg=readValidatedPluginPackageBytes(bytes);assert.equal(pkg.manifest.id,id);assert.equal(pkg.manifest.version,v);return pkg;}
// The simulator accepts only the real DKTS identity/inventory handshake and
// idle identity verification, never measurement or output commands.
const serial='DKTS-LOCAL-SIM-4200',replies=new Map([
 ['*IDN?','KI4200A,'+serial+',V1.14-SIM'],
 ['*OPT?','SMU1,SMU2'],
 ['SP','0'],['UL','ACK'],['DE','ACK'],[':ERROR:LAST:GET','ACK'],
 ['EX SystemUtil instrumentinfo(,4096,)','slotno:1,name:SMU1,model:4200-SMU,serialno:SIM-SMU-1,slotno:2,name:SMU2,model:4200-SMU,serialno:SIM-SMU-2'],
 ['EX SystemUtil remotemoduleinfo(,4096,)',''],
 ['EX SystemUtil systeminfo(,2048,)','serialno:'+serial+',swver:SIM,platformver:SIM,clariusver:SIM']
]);
let connections=0,requests=[],unexpected=[];const peers=new Set();
const server=net.createServer(socket=>{
 connections++;peers.add(socket);socket.on('close',()=>peers.delete(socket));socket.on('error',()=>{});
 let buffer=Buffer.alloc(0);socket.on('data',chunk=>{buffer=Buffer.concat([buffer,chunk]);for(;;){const end=buffer.indexOf(0);if(end<0)break;
  const command=buffer.subarray(0,end).toString('ascii');buffer=buffer.subarray(end+1);requests.push(command);
  if(!replies.has(command)){unexpected.push(command);socket.destroy();break;}
  socket.write(Buffer.from(replies.get(command)+'\0','ascii'));
 }});
});server.listen(0,'127.0.0.1');
const old=read('0.8.264'),next=read('0.8.265');
const product=require('../../desktop/main').enableOfflineMainHotProof(new Set([generation(old),generation(next)]),{targetId:id,failCandidatePublication:mode==='rollback',connectedRemotePort:()=>server.address()?.port});product.install(old);
const sentinel=path.join(profile,'measurement-existing.json'),saved='{"userMeasurement":[17,-2],"unchanged":true}';fs.writeFileSync(sentinel,saved,{flag:'wx'});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,ms=50000){let last;const end=Date.now()+ms;while(Date.now()<end){try{const r=await fn();if(r)return r;}catch(e){last=e;}await sleep(200);}throw Error(label+' timed out '+String(last||''));}
async function evaluate(wc,source){const result=await wc.executeJavaScript('(async()=>{try{return {value:await ('+source+')}}catch(error){return {error:String(error),stack:error?.stack}}})()');assert.equal(Object.hasOwn(result,'value'),true,JSON.stringify(result));return result.value;}
const fail=e=>{console.error('REAL DKTS CONNECTED PROOF FAILURE',e);process.exitCode=1;app.exit(1);};
const timeout=setTimeout(()=>fail(Error('Real DKTS no-device proof timeout')),150000);
process.on('unhandledRejection',fail);process.on('uncaughtException',fail);
app.whenReady().then(async()=>{
 const main=await wait('actual primary BrowserWindow',()=>product.primary()),wc=main.webContents,pid=process.pid;
 wc.on('console-message',(_event,details,message)=>{const text=typeof details?.message==='string'?details.message:typeof message==='string'?message:'';if(/DKTS recovery|Recovery data unreadable|project switched during history restore/i.test(text))console.error('DKTS recovery diagnostic:',text);});
 await wait('actual DKTS plus mandatory Core providers',()=>evaluate(wc,`DKDSPlugins.manager.get('${id}')?.active&&!DKDSPlugins.startupState().deferredPending`));
 await evaluate(wc,`(async()=>{for(const row of DKDSPlugins.manager.list())if(row.window?.activity)await DKDSPlugins.manager.setPrewarm(row.id,false);return true;})()`);
 const selected=await evaluate(wc,`DKDSPlugins.workspace.setSuper('${id}')`);assert.equal(selected.available,true);assert.equal(selected.activityId,activity);
 await wait('primary only after ordinary prewarm reconciliation',()=>BrowserWindow.getAllWindows().length===1);
 // Read only the ordinary rendered project tree, not the DKTS AI domain command.
 // DKTS domain status can acquire a workflow authorization/session on first
 // call; the actual native lease below independently proves recovery readiness.
 async function waitWorkspaceUi(label){
  await wait(label,()=>evaluate(wc,'!!document.querySelector("#dktsKeithley4200Page [data-dkts-page-select]")&&!document.querySelector("[data-dkts-recovery-preview=true]")'));
  console.log('REAL DKTS NORMAL WORKSPACE UI:',label);
 }
 await waitWorkspaceUi('initial project rendered before any import/switch');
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
 await waitWorkspaceUi('current imported project rendered before native lease');
 // The actual ordinary Connectivity SDK creates a local disposable session;
 // the DKTS visible toolbar claims that session using the existing UI path.
 const port=await wait('local simulator',()=>server.address()?.port);
 const sessionId=await evaluate(wc,`DKDSCapabilities.invoke('network.tcp.interactive','open',{settings:{host:'127.0.0.1',port:${port},networkMode:'auto',interfaceName:'',localAddress:'127.0.0.1'},owner:''}).then(r=>r.sessionId)`);
 assert.equal(typeof sessionId,'string');
 // The real Core toolbar contributor has the exact id and owner data.
 // Context overflow is storage; if the button is moved there, use the
 // visible Core "更多功能" popup rather than clicking a hidden control.
 await evaluate(wc,`DKDSPlugins.workspace.setSuper('${id}')`);
 const control=await wait('actual DKTS toolbar contribution',()=>evaluate(wc,`(()=>{const b=document.getElementById('dkts-workspace-connect');if(!b||b.dataset.pluginId!=='${id}'||b.dataset.pluginActivity!=='${activity}'||b.disabled)return null;return {id:b.id,label:b.textContent.trim(),visible:!!b.getClientRects().length,parent:b.parentElement?.id,classes:b.className};})()`));
 console.log('ACTUAL DKTS CONNECT CONTROL:',JSON.stringify(control));assert.ok(['连接','Connect'].includes(control.label));
 if(control.visible){assert.equal(await evaluate(wc,`(()=>{const b=document.getElementById('dkts-workspace-connect');if(!b||!b.getClientRects().length||b.disabled)return false;b.click();return true;})()`),true);}
 else{
  assert.equal(control.parent,'contextOverflowMenu');
  assert.equal(await evaluate(wc,`(()=>{const trigger=document.getElementById('contextOverflowBtn');if(!trigger||!trigger.getClientRects().length||trigger.disabled)return false;trigger.click();return true;})()`),true);
  const clicked=await wait('actual visible Core overflow Connect item',()=>evaluate(wc,`(()=>{const b=document.getElementById('dkts-workspace-connect'),label=b?.textContent.trim();const items=[...document.querySelectorAll('[role=menuitem],button')].filter(e=>e.id!=='dkts-workspace-connect'&&!e.disabled&&e.getClientRects().length&&e.textContent.trim()===label);const distinct=items.filter(e=>!items.some(other=>other!==e&&e.contains(other)));if(distinct.length!==1)return null;distinct[0].click();return true;})()`));assert.equal(clicked,true);
 }
 const identified=`(()=>{const b=document.getElementById('dkts-workspace-connect');return !!b&&b.dataset.pluginId==='${id}'&&['已识别','Identified'].includes(b.textContent.trim());})()`;
 await wait('actual DKTS identified connected toolbar',()=>evaluate(wc,identified));
 const providerBefore=await evaluate(wc,`DKDSCapabilities.invoke('network.tcp.interactive','current',{})`);assert.equal(providerBefore.owner,id);assert.equal(providerBefore.sessionId,sessionId);
 assert.equal(connections,1);assert.deepEqual(unexpected,[]);assert.ok(requests.includes('*IDN?')&&requests.includes('*OPT?')&&requests.includes('EX SystemUtil instrumentinfo(,4096,)')&&requests.includes('DE'));
 console.log('ACTUAL DKTS LOCAL SIM IDENTIFIED: same single native session, actual identity/inventory handshake only.');
 await sleep(1200);let result;
 const transientTargetReasons=new Set(['RECOVERY_LOADING','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','INSTRUMENT_UI_BUSY','RUNTIME_BUSY']);
 const transientDenial=r=>r.state==='deferred-active'&&(r.targetRetryable===true&&transientTargetReasons.has(r.targetReason)||r.providerId==='builtin.status-monitor'&&r.providerReason==='STATUS_POLL_INFLIGHT'&&r.providerRetryable===true);
 for(let attempt=0;attempt<20;attempt++){const v=seeded[1];result=await product.apply({pluginId:id,projectId:v.projectId,tabId:v.tabId,activityId:activity,sessionId},next);console.log('ACTUAL DKTS CONNECTED ATTEMPT:',result?.state,result?.reason||'',result?.error||'',result?.targetReason||'',result?.targetRetryable===true,result?.providerId||'',result?.providerReason||'',result?.providerRetryable===true);if(!transientDenial(result))break;await sleep(400+(attempt*137)%900);}
 assert.equal(result.state,mode==='rollback'?'rollback':'applied',JSON.stringify(result));assert.equal(main.webContents,wc);assert.equal(process.pid,pid);
 await wait('exact native publication and live startup',()=>evaluate(wc,'electronAPI.isMainHotUpdateLive()&&!document.body.inert'));
 const version=mode==='rollback'?'0.8.264':'0.8.265';assert.equal(await evaluate(wc,`DKDSPlugins.manager.get('${id}').version`),version);
 const providerAfter=await evaluate(wc,`DKDSCapabilities.invoke('network.tcp.interactive','current',{})`);assert.equal(providerAfter.owner,id);assert.equal(providerAfter.sessionId,sessionId);assert.equal(connections,1);assert.deepEqual(unexpected,[]);
 assert.ok(await evaluate(wc,identified),'actual restored DKTS connected state');
 assert.deepEqual(await evaluate(wc,'DKDSKernel.call("project.list")'),beforeTabs);
 for(let i=0;i<seeded.length;i++)assert.deepEqual(await readCurrent(seeded[i]),before[i]);
 const installed=await evaluate(wc,'electronAPI.pluginExternalList()');assert.ok(installed.packages.some(p=>p.manifest.id===id&&p.manifest.version===version));
 assert.equal(fs.readFileSync(sentinel,'utf8'),saved);
 console.log('WINDOWS ELECTRON REAL DKTS CONNECTED LOOPBACK HOT PROOF PASS: '+mode+' exact .264/.265 package, real DKTS slices, native selector, original tabs/artifact and same WebContents; same native loopback session/no reconnect, real DKTS connected state, no physical instrument commands.');
 clearTimeout(timeout);for(const peer of peers)peer.destroy();server.close();app.exit(0);
}).catch(fail);
app.on('will-quit',()=>{try{fs.rmSync(profile,{recursive:true,force:true});}catch{}});
