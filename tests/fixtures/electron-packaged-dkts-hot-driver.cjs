'use strict';
// Disposable hosted packaged derivative only. Runs the real branded host and
// actual DKTS check-update contribution, not enableOfflineMainHotProof.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||process.platform!=='win32')throw Error('Packaged hosted DKTS proof only.');
const profile=path.resolve(process.env.DKTS_PACKAGED_PROOF_PROFILE||''),base=path.resolve(process.env.RUNNER_TEMP);
assert.match(path.relative(base,profile),/^dkts-packaged-hot-profile-[a-zA-Z0-9]+$/);fs.mkdirSync(profile,{recursive:true});
const traceFile=path.join(profile,'proof-trace.log'),receiptFile=path.join(profile,process.env.DKTS_PACKAGED_PROOF_MODE==='restart-resume'?'proof-receipt-resume.json':'proof-receipt.json');
const trace=message=>fs.appendFileSync(traceFile,String(message)+'\n');trace('Actual packaged driver entry PID '+process.pid);
const {app,BrowserWindow}=require('electron');
if(!app?.isPackaged||path.basename(app.getAppPath())!=='app.asar'){trace('PACKAGED_IDENTITY_UNAVAILABLE');throw Error('Real app.asar required.');}
trace('App packaged identity accepted');app.setPath('userData',profile);
const mode=process.env.DKTS_PACKAGED_PROOF_MODE;assert.ok(['baseline','success','connected','restart-stage','restart-resume'].includes(mode));
const id='com.dkts.keithley-4200',activity='dkts-keithley-4200',mandatory=['builtin.data-center','builtin.connectivity-center','builtin.status-monitor','builtin.shell-navigation','builtin.scientific-data-contracts','builtin.workspace-safeguards'];
 const mandatoryActive=JSON.stringify(mandatory)+'.every(id=>DKDSPlugins.manager.get(id)?.active===true)';
const sentinel=path.join(profile,'measurement-existing.json'),saved='{"userMeasurement":[17,-2],"unchanged":true}';if(mode==='restart-resume')assert.equal(fs.readFileSync(sentinel,'utf8'),saved);else fs.writeFileSync(sentinel,saved,{flag:'wx'});
try{require('./main.js');trace('Actual production main loaded');}catch(error){trace('MAIN_LOAD_FAILED '+String(error?.stack||error));app.exit(1);throw error;}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,ms=60000){let last;const end=Date.now()+ms;while(Date.now()<end){try{const r=await fn();if(r)return r;}catch(e){last=e;}await sleep(180);}throw Error(label+' timed out '+String(last||''));}
async function evaluate(wc,source){const result=await wc.executeJavaScript('(async()=>{try{return {value:await ('+source+')}}catch(error){return {error:String(error),stack:error?.stack}}})()');assert.equal(Object.hasOwn(result,'value'),true,JSON.stringify(result));return result.value;}
const fail=e=>{trace('PACKAGED REAL DKTS PROOF FAILURE '+String(e?.stack||e));console.error('PACKAGED REAL DKTS PROOF FAILURE',e);process.exitCode=1;app.exit(1);};
function confirm(marker){fs.writeFileSync(receiptFile,JSON.stringify({schema:1,mode,pid:process.pid,packaged:app.isPackaged,marker}),{flag:'wx'});trace(marker);console.log(marker);}
const timeout=setTimeout(()=>fail(Error('Packaged actual DKTS proof timeout')),230000);
process.on('unhandledRejection',fail);process.on('uncaughtException',fail);
app.whenReady().then(async()=>{
 const main=await wait('actual primary BrowserWindow',()=>BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()&&/\/src\/index\.html(?:$|\?)/.test(w.webContents.getURL().replaceAll('\\','/')))),wc=main.webContents,pid=process.pid;
 trace('Actual primary BrowserWindow '+wc.id);wc.on('console-message',(_event,details,message)=>{const text=typeof details?.message==='string'?details.message:typeof message==='string'?message:'';if(/DKTS recovery|Recovery data unreadable|DKDS startup|DKTS signed plugin channel/i.test(text)){trace('PACKAGED DKTS LOG: '+text);console.error('PACKAGED DKTS LOG:',text);}});
 if(mode==='restart-resume'){
  // Normal new process and offline catalog; automatic plugin startup check, no click.
  const prior=JSON.parse(fs.readFileSync(path.join(profile,'restart-witness.json'),'utf8')),selectorDir=path.join(profile,'official-dkts-verified-selector-v1'),crypto=require('node:crypto'),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),pointer=path.join(selectorDir,'selection-'+hash(id)+'.json');
  assert.notEqual(pid,prior.pid);assert.ok(fs.existsSync(path.join(profile,'fixture-offline')));
  assert.equal(hash(fs.readFileSync(path.join(selectorDir,'package-'+prior.oldDigest+'.dkplugin'))),prior.oldDigest);
  for(const file of prior.projects)assert.equal(hash(fs.readFileSync(file.path)),file.sha256);
  await wait('automatic native exact approved activation without network or second click',()=>evaluate(wc,`DKDSPlugins.manager.get('${id}')?.version==='0.8.265'&&electronAPI.isMainHotUpdateLive()&&!document.body.inert&&(${mandatoryActive})`),110000);
  const selected=JSON.parse(fs.readFileSync(pointer,'utf8'));assert.equal(selected.selected.digest,prior.candidateDigest);assert.equal(selected.approved,null);assert.equal(hash(fs.readFileSync(path.join(selectorDir,'package-'+prior.candidateDigest+'.dkplugin'))),prior.candidateDigest);
  for(const file of prior.projects){assert.equal(hash(fs.readFileSync(file.path)),file.sha256);const buf=fs.readFileSync(file.path),data=JSON.parse(buf.toString('utf8'));assert.ok(data.dataModel);const ok=await evaluate(wc,`DKDSCapabilities.invoke('core.project-loader','openBase64',{base64:${JSON.stringify(buf.toString('base64'))},path:${JSON.stringify(file.path)}})`);assert.equal(ok,true);const row=await evaluate(wc,`DKDSCapabilities.invoke('core.project-artifacts','list',{includeTransient:true}).then(rows=>{const r=rows.find(a=>a.id==='dkts-proof-${file.suffix}');return {value:r?.y?.[0],transient:r?.transient===true};})`);assert.deepEqual(row,{value:file.value,transient:file.transient});}
  assert.equal(fs.readFileSync(sentinel,'utf8'),saved);confirm('WINDOWS ELECTRON PACKAGED APPROVED RESTART RESUME PASS: normal fresh process, no network or second click, exact signed .265 selected and activated, original saved raw/transient artifacts and archive unchanged.');clearTimeout(timeout);app.exit(0);return;
 }
 await wait('actual bundled .264 plus deferred providers',()=>evaluate(wc,`DKDSPlugins.manager.get('${id}')?.version==='0.8.264'&&DKDSPlugins.manager.get('${id}')?.active&&!DKDSPlugins.startupState().deferredPending&&(${mandatoryActive})`));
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
   const tabs=await DKDSKernel.call('project.list');const tab=tabs.find(t=>t.active);ids.push({tabId:tab.id,projectId:project.host.projectId,suffix,value,transient,base64});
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
 if(mode==='restart-stage'){
  const crypto=require('node:crypto'),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),selectorDir=path.join(profile,'official-dkts-verified-selector-v1'),pointer=path.join(selectorDir,'selection-'+hash(id)+'.json'),old=JSON.parse(fs.readFileSync(pointer,'utf8')).selected;
  // An unrelated, idle local TCP session legitimately defers all-provider preflight.
  // No real instrument, no data or output command is sent, no fixture bypass.
  const server=require('node:net').createServer(peer=>{peer.on('error',()=>{});peer.on('data',()=>fail(Error('Unexpected TCP payload during restart proof')));});server.listen(0,'127.0.0.1');const port=await wait('local blocker listening',()=>server.address()?.port);
  const sessionId=await evaluate(wc,`DKDSCapabilities.invoke('network.tcp.interactive','open',{settings:{host:'127.0.0.1',port:${port},networkMode:'auto',interfaceName:'',localAddress:'127.0.0.1'},owner:''}).then(r=>r.sessionId)`);assert.equal(typeof sessionId,'string');
  const initial=await evaluate(wc,`(async()=>{const row=DKDSPlugins.registry.list('ui.pluginManagerActions').find(r=>r.pluginId==='${id}'&&r.id==='check-update');await row.value.onInvoke();return document.getElementById('statusBarMessage')?.textContent;})()`);assert.match(initial,/已验证并暂存|verified and staged|正在热更新|applying hot update/);
  const staged=await wait('actual approved deferred native selection',async()=>{const r=await evaluate(wc,`electronAPI.officialDktsUpdate({operation:'check',scope:{pluginId:'${id}',activityId:'${activity}',version:'0.8.264',tabId:${JSON.stringify(seeded[1].tabId)},projectId:${JSON.stringify(seeded[1].projectId)}}})`);const p=JSON.parse(fs.readFileSync(pointer,'utf8'));return r.hotState==='deferred-active'&&p.approved?.candidate?.version==='0.8.265'&&p.selected.digest===old.digest?p.approved:null;});
  assert.equal(staged.oldDigest,old.digest);assert.equal(hash(fs.readFileSync(path.join(selectorDir,'package-'+old.digest+'.dkplugin'))),old.digest);assert.equal(hash(fs.readFileSync(path.join(selectorDir,'package-'+staged.candidate.digest+'.dkplugin'))),staged.candidate.digest);
  assert.equal(await evaluate(wc,`DKDSPlugins.manager.get('${id}')?.version`),'0.8.264');
  const projects=seeded.map(view=>{const p=path.join(profile,'original-'+view.suffix+'.dkds.json'),b=Buffer.from(view.base64,'base64');fs.writeFileSync(p,b,{flag:'wx'});return {path:p,sha256:hash(b),suffix:view.suffix,value:view.value,transient:view.transient};});
  for(let i=0;i<seeded.length;i++)assert.deepEqual(await readCurrent(seeded[i]),before[i]);assert.equal(fs.readFileSync(sentinel,'utf8'),saved);
  fs.writeFileSync(path.join(profile,'restart-witness.json'),JSON.stringify({pid,oldDigest:old.digest,candidateDigest:staged.candidate.digest,projects}),{flag:'wx'});
  confirm('WINDOWS ELECTRON PACKAGED APPROVED RESTART STAGE PASS: explicit actual UI click, signed durable pending while unrelated TCP defers, old selection/data intact, ordinary primary window close.');
  // Real primary close enters production shutdownRuntime.requestQuit, not app.exit.
  main.close();return;
 }
 let connectedProof=null;
 if(mode==='connected'){
  const net=require('node:net');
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

 connectedProof={server,peers,sessionId,identified,unexpected,requests,count:()=>connections};
 }
 
 // Actual plugin manager action uses the exact signed SDK facade and UI state.
 const action=`(async()=>{const row=DKDSPlugins.registry.list('ui.pluginManagerActions').find(r=>r.pluginId==='${id}'&&r.id==='check-update');if(!row||typeof row.value?.onInvoke!=='function')throw Error('Actual DKTS check action unavailable');await row.value.onInvoke();return document.getElementById('statusBarMessage')?.textContent;})()`;
 async function applyVersion(version){
  const initial=await evaluate(wc,action);trace('PACKAGED DKTS CHECK ACTION: '+initial);console.log('PACKAGED DKTS CHECK ACTION:',initial);
  assert.match(initial,/已验证并暂存|verified and staged|正在热更新|applying hot update/);
  try{await wait('exact native publication '+version+' and live startup',()=>evaluate(wc,`DKDSPlugins.manager.get('${id}')?.version==='${version}'&&electronAPI.isMainHotUpdateLive()&&!document.body.inert`),70000);}catch(error){try{const status=await evaluate(wc,`(async()=>{const version=DKDSPlugins.manager.get('${id}')?.version;let native=null;try{const r=await electronAPI.officialDktsUpdate({operation:'check',scope:{pluginId:'${id}',activityId:'${activity}',version,tabId:${JSON.stringify(seeded[1].tabId)},projectId:${JSON.stringify(seeded[1].projectId)}}});native={version:r.version,installedVersion:r.installedVersion,pendingVersion:r.pendingVersion,hotState:r.hotState};}catch(e){native={error:String(e)};}return {version,status:document.getElementById('statusBarMessage')?.textContent,live:electronAPI.isMainHotUpdateLive(),inert:document.body.inert,native};})()`);trace('PACKAGED HOT TIMEOUT STATE '+JSON.stringify(status));}catch{}throw error;}
  assert.equal(main.webContents,wc);assert.equal(process.pid,pid);assert.equal(await evaluate(wc,mandatoryActive),true,'mandatory builtins active after native publication');
  assert.deepEqual(await evaluate(wc,'DKDSKernel.call("project.list")'),beforeTabs);
  for(let i=0;i<seeded.length;i++)assert.deepEqual(await readCurrent(seeded[i]),before[i]);
  if(connectedProof){const row=await evaluate(wc,`DKDSCapabilities.invoke('network.tcp.interactive','current',{})`);assert.equal(row.owner,id);assert.equal(row.sessionId,connectedProof.sessionId);assert.equal(connectedProof.count(),1);assert.deepEqual(connectedProof.unexpected,[]);assert.ok(await evaluate(wc,connectedProof.identified),'actual DKTS connected state after publication');}
  const result=await evaluate(wc,action);trace('PACKAGED DKTS FINAL CHECK: '+result);assert.match(result,/已热更新，无需重启|applied without restart/);
  const installed=await evaluate(wc,'electronAPI.pluginOverrideList()');assert.ok(installed.packages.some(p=>p.manifest.id===id&&p.manifest.version===version));
 }
 await applyVersion('0.8.265');
 if(connectedProof){
  // Only a disposable local proof catalog advances; same application, same
  // signed native selector and genuinely retained loopback TCP session.
  fs.writeFileSync(path.join(profile,'fixture-catalog-phase'),'266',{flag:'wx'});await sleep(450);
  await applyVersion('0.8.266');
 }
 assert.equal(fs.readFileSync(sentinel,'utf8'),saved);
 if(connectedProof){assert.equal(connectedProof.count(),1);assert.deepEqual(connectedProof.unexpected,[]);for(const peer of connectedProof.peers)peer.destroy();connectedProof.server.close();confirm('WINDOWS ELECTRON PACKAGED ACTUAL DKTS CONNECTED REPEAT HOT UI PASS: real production signed preflight, .264→.265→.266 same native loopback session and process/window, two original tabs/artifacts, no reconnect or real device.');}
 else confirm('WINDOWS ELECTRON PACKAGED ACTUAL DKTS SIGNED HOT UI PASS: real production preflight adapter, exact .264/.265 package, native signed check/install, same process/window, two original tabs/artifacts, no restart and no real device.');
 clearTimeout(timeout);app.exit(0);
}).catch(fail);
