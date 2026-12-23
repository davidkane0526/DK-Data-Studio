'use strict';
// Hosted only: actual full Electron/Core product, disposable synthetic ID
// package and generated signer. No official private key, public feed, physical
// device, or existing project files. Each case kills and restarts a process.
const {app,BrowserWindow}=require('electron'),{spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||process.platform!=='win32')throw Error('Hosted actual signed startup proof only.');
const worker=process.argv.indexOf('--signed-startup-worker');
if(worker<0){
 const profiles=[];
 function run(profile,phase){
  return new Promise((resolve,reject)=>{
   const child=spawn(process.execPath,[__filename,'--signed-startup-worker',profile,phase],{stdio:['ignore','pipe','pipe'],windowsHide:true,env:process.env});
   let output='',errors='';child.stdout.on('data',b=>{output+=b.toString();process.stdout.write(b);});child.stderr.on('data',b=>{errors+=b.toString();process.stderr.write(b);});
   const timer=setTimeout(()=>{child.kill();reject(Error('Worker timed out: '+phase));},145000);
   child.once('error',error=>{clearTimeout(timer);reject(error);});child.once('close',(code,signal)=>{clearTimeout(timer);resolve({code,signal,output,errors});});
  });
 }
 async function main(){
  for(const higher of [false,true])for(const phase of ['reserved','published']){
   const profile=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-electron-main-product-'));profiles.push(profile);
   const killed=await run(profile,phase);assert.notEqual(killed.code,0,'old Electron process must actually die');assert.ok(killed.output.includes('WINDOWS ELECTRON SIGNED GLOBAL CRASH '+phase.toUpperCase()),'old exact journal phase marker required');
   const resumed=await run(profile,(higher?'recover-higher-':'recover-')+phase);assert.equal(resumed.code,0,resumed.errors);assert.ok(resumed.output.includes('WINDOWS ELECTRON SIGNED GLOBAL '+(higher?'HIGHER APP ':'')+'RECOVER '+phase.toUpperCase()+' PASS'),'fresh actual recovery marker required');
   if(higher){const promoted=await run(profile,'promote-higher');assert.equal(promoted.code,0,promoted.errors);assert.ok(promoted.output.includes('WINDOWS ELECTRON HIGHER APP BASELINE PROMOTION PASS:'),'fresh acknowledged higher baseline marker required');}
  }
  console.log('WINDOWS ELECTRON SIGNED GLOBAL HIGHER APP MIGRATION PROOF PASS: old/new exact historical signed checkpoint after actual process death, new baseline only after native recovery ACK, immutable project snapshot preserved.');
  console.log('WINDOWS ELECTRON SIGNED GLOBAL STARTUP RECOVERY PROOF PASS: two actual process deaths before/after publication; fresh exact owner, signed old/new archive, two original tabs, raw/transient data and protected sentinel, real native live ACK.');
 }
 const finish=(code,error)=>{if(error)console.error(error);for(const profile of profiles)try{fs.rmSync(profile,{recursive:true,force:true});}catch{}app.exit(code);};main().then(()=>finish(0),error=>finish(1,error));
}else{
 const profile=process.argv[worker+1],phase=process.argv[worker+2],recovering=phase.startsWith('recover-'),higher=phase.includes('higher'),promoting=phase==='promote-higher',selectedOld=phase.endsWith('reserved');
 assert.ok(/^dkds-electron-main-product-[A-Za-z0-9]+$/.test(path.relative(process.env.RUNNER_TEMP,profile)));app.setAppPath(root);app.setPath('userData',profile);
 const format=require('../../desktop/plugin-package-reader'),{generation}=require('../../desktop/main-modules/plugin-hot-runtime');
const sample=format.readPluginPackageBytes(Buffer.from(fs.readFileSync(path.join(__dirname,'electron-main-product-sample.b64'),'utf8').trim(),'base64'));
const id='com.dkts.keithley-4200',activity='dkts-keithley-4200';
function packageFor(version){
 const manifest={...sample.manifest,id,name:'Disposable Electron Main Hot QA',version,workspace:{...sample.manifest.workspace,activity,title:'Disposable Main Hot QA',defaultSuper:true},window:{...sample.manifest.window,activity,title:'Disposable Main Hot QA',prewarm:false}};
 let body=sample.files[manifest.entry],start=body.indexOf(',async ctx=>{');
 assert.ok(start>0);
 body='DKDSPlugins.define('+JSON.stringify(manifest)+body.slice(start);
 body=body.replaceAll('fixture-native-top',activity).replaceAll('fixtureNativeTopPage','fixtureMainHotPage');
 const seam='  let hotCalls=0,hotHeld=false,hotReleases=0;';assert.equal(body.split(seam).length,2);
 body=body.slice(0,body.indexOf(seam))+[
 '  const version='+JSON.stringify(version)+';let held=false;',
 '  const current=()=>ctx.project.current();',
 '  globalThis.__dkdsMainProduct=Object.freeze({',
 '    seed(reading,transient){if(held)throw Error("Fixture lease held");value=reading;ctx.project.capture();const base=ctx.data.model.createSeries({id:"main-hot-"+reading,x:[0,1],y:[reading,reading+1]});ctx.data.artifacts.add({...base,transient});},',
 '    read(){const scope=current(),a=ctx.data.artifacts.get("main-hot-"+value);return {version,tabId:scope?.id,projectId:scope?.projectId,value,reading:a?.y?.[0],transient:a?.transient===true};}',
 '  });',
 '  const readyOwner=owner=>owner.pluginId==='+JSON.stringify(id)+'&&owner.version===version;',
 '  return {prepareMainHotUpdate(owner){if(held||!readyOwner(owner))return {ready:false};held=true;return {ready:true,owner,release(){held=false;return true;}};},',
 '   hotUpdateReady({owner}){return readyOwner(owner);},commitHotUpdate({owner}){return readyOwner(owner);},publishHotUpdate({owner}){return '+'readyOwner(owner)'+';},rollbackHotUpdate({owner}){return readyOwner(owner);},deactivate(){workbench.dispose?.();}};',
 '});'].join('\n');
 return format.readValidatedPluginPackageBytes(format.writePluginPackage({...sample,manifest,files:{...sample.files,[manifest.entry]:body}}));
}

 const old=packageFor('0.8.264'),next=packageFor('0.8.265'),baseline=format.writePluginPackage(old),candidate=format.writePluginPackage(next),higherBaseline=format.writePluginPackage(packageFor('0.8.266')),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),b64=x=>Buffer.from(x).toString('base64');
 const {digest:blake2b}=require('../../desktop/main-modules/official-blake2b');
 // Independent RFC7693 test vector in the actual Electron/BoringSSL runtime.
 assert.equal(blake2b(Buffer.from('abc')).toString('hex'),'ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923');
 const {verifyMinisign}=require('../../desktop/main-modules/official-dkts-plugin-verifier');
 const refPub=b64(['untrusted comment: upstream reference','RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3',''].join('\n'));
 const refSig=b64(['untrusted comment: reference signature','RUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=','trusted comment: timestamp:1556193335\tfile:test','y/rUw2y8/hOUYjZU71eHp/Wo1KZ40fGy2VJEDl34XMJM+TX48Ss/17u3IvIfbVR1FkZZSNCisQbuQY+bHwhEBg==',''].join('\n'));
 assert.equal(verifyMinisign(Buffer.from('test'),refSig,refPub),true);
 console.log('ACTUAL ELECTRON RFC7693 AND UPSTREAM MINISIGN REFERENCE PASS');
 const {create:makeChannel}=require('../../desktop/main-modules/official-dkts-plugin-channel'),{verifyCheckpoint}=require('../../desktop/main-modules/official-dkts-main-publication'),{acquire}=require('../../desktop/main-modules/official-selector-process-lock'),URL='https://davidkane0526.github.io/DK-Test-Studio/plugin-2/';
 const configPath=path.join(profile,'disposable-signed-catalog.json'),sentinel=path.join(profile,'raw-existing.json'),sentinelBytes='{"rows":[-7,29],"protected":true}',expectedPath=path.join(profile,'proof-expected.json');
 let config;
 if(!recovering&&!promoting){
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519'),kid=crypto.randomBytes(8),key=b64('untrusted comment: disposable signer\n'+b64(Buffer.concat([Buffer.from('Ed'),kid,publicKey.export({type:'spki',format:'der'}).subarray(-32)]))+'\n');
  const file='DKTS-4200A-native-v0.8.265.dkplugin',index={schema:'dkts-plugin-channel-v1',id,version:'0.8.265',apiVersion:'1.19.0',minimumCoreVersion:'3.72.93',packageFormat:2,bytes:candidate.length,sha256:sha(candidate),file,url:URL+file,commit:'a'.repeat(40),publishedAt:'2026-12-23T00:00:00.000Z'};
  const raw=Buffer.from(JSON.stringify(index,null,2)+'\n'),sig=crypto.sign(null,blake2b(raw),privateKey),comment='disposable fixture only';
  config={key,index,raw:b64(raw),signature:b64('untrusted comment: disposable signing fixture\n'+b64(Buffer.concat([Buffer.from('ED'),kid,sig]))+'\ntrusted comment: '+comment+'\n'+b64(crypto.sign(null,Buffer.concat([sig,Buffer.from(comment)]),privateKey))+'\n')};
  // Only the public fixture signer and signed catalog survive process death.
  fs.writeFileSync(configPath,JSON.stringify(config),{flag:'wx'});fs.writeFileSync(sentinel,sentinelBytes,{flag:'wx'});
 }else config=JSON.parse(fs.readFileSync(configPath,'utf8'));
 assert.equal(config.index.sha256,sha(candidate));const map=new Map([[URL+'latest-recovery.json',Buffer.from(config.raw,'base64')],[URL+'latest-recovery.json.sig',Buffer.from(config.signature)],[config.index.url,candidate]]);
 const channelPromise=acquire(profile).then(lease=>{if(!lease?.held())throw Error('Disposable signed native writer lock unavailable.');
  const channel=makeChannel({directory:path.join(profile,'official-signed-global-proof'),encodedPublicKey:config.key,expectedKeySha256:sha(config.key),coreVersion:'3.72.93',baselineVersion:higher?'0.8.266':'0.8.264',baselineArchive:higher?higherBaseline:baseline,baselineArchiveSha256:sha(higher?higherBaseline:baseline),historicalBaselines:higher?[{version:'0.8.264',sha256:sha(baseline)}]:[],readPackage:format.readValidatedPluginPackageBytes,compatibleTop:p=>p.manifest.window.activity===activity,verifyCheckpoint,proveExclusiveNativeProcess:()=>lease.held(),fetcher:async(url,opts)=>{assert.equal(opts.redirect,'error');const b=map.get(url);assert.ok(b);return {ok:true,url,redirected:false,headers:{get:()=>String(b.length)},body:new ReadableStream({start(controller){controller.enqueue(new Uint8Array(b));controller.close();}})};}});
  if(higher&&recovering){const r=channel.recover();assert.equal(r.state,'recovery-required');const hashes={checkpoint:sha(r.checkpoint),old:r.row.transaction.old.digest,candidate:r.row.transaction.candidate.digest};fs.writeFileSync(path.join(profile,'proof-migration-expected.json'),JSON.stringify(hashes),{flag:'wx'});}
  return channel;
 });
 if(promoting){channelPromise.then(channel=>{const r=channel.recover(),expected=JSON.parse(fs.readFileSync(path.join(profile,'proof-migration-expected.json'),'utf8')),dir=path.join(profile,'official-signed-global-proof');assert.equal(r.state,'ready');assert.equal(r.selected.version,'0.8.266');assert.equal(r.row.transaction,null);for(const [kind,digest] of [['recovery',expected.checkpoint],['package',expected.old],['package',expected.candidate]]){const file=path.join(dir,kind+'-'+digest+(kind==='package'?'.dkplugin':'.checkpoint'));assert.equal(sha(fs.readFileSync(file)),digest);}assert.ok(fs.readdirSync(dir).some(name=>/^journal-[a-f0-9]{64}\.checkpoint$/.test(name)));assert.equal(fs.readFileSync(sentinel,'utf8'),sentinelBytes);console.log('WINDOWS ELECTRON HIGHER APP BASELINE PROMOTION PASS: exact .266 only after acknowledged historical restore; immutable old archives and recovery checkpoint intact.');app.exit(0);}).catch(error=>{console.error(error);app.exit(1);});}
 else{
 let stage=null;
 const product=require('../../desktop/main').enableOfflineMainHotProof(new Set([generation(old),generation(next)]),{targetId:id,officialFixture:{recovering,crashPhase:recovering?null:phase,channel:()=>channelPromise,staged:()=>stage}});
 if(!recovering)product.install(old);
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,ms=45000){let last;const end=Date.now()+ms;while(Date.now()<end){try{const r=await fn();if(r)return r;}catch(e){last=e;}await sleep(150);}throw Error(label+' timed out '+String(last||''));}
async function evaluate(wc,source){const result=await wc.executeJavaScript('(async()=>{try{return {value:await ('+source+')}}catch(error){return {error:String(error),stack:error?.stack}}})()');assert.equal(Object.hasOwn(result,'value'),true,JSON.stringify(result));return result.value;}

 const fail=e=>{console.error('SIGNED ACTUAL PRODUCT PROOF FAILURE',e);process.exitCode=1;app.exit(1);};const timeout=setTimeout(()=>fail(Error('Signed actual product proof timeout')),135000);process.on('unhandledRejection',fail);process.on('uncaughtException',fail);
 app.whenReady().then(async()=>{
 const main=await wait('actual primary BrowserWindow',()=>product.primary()),wc=main.webContents,pid=process.pid,channel=await channelPromise;
 if(!recovering){
   await wait('complete real Core registry and external plugin',()=>evaluate(wc,'!!window.__dkdsMainProduct&&!!DKDSPlugins.manager.get('+JSON.stringify(id)+')?.active&&!DKDSPlugins.startupState().deferredPending'));
 // Ordinary user preferences: disable prewarm, not mandatory runtime providers.
 await evaluate(wc,`(async()=>{for(const row of DKDSPlugins.manager.list())if(row.manifest?.window?.activity||row.window?.activity)await DKDSPlugins.manager.setPrewarm(row.id||row.manifest?.id,false);return true;})()`);
 const superScope=await evaluate(wc,'DKDSPlugins.workspace.setSuper('+JSON.stringify(id)+')');
 assert.equal(superScope.pluginId,id);assert.equal(superScope.activityId,activity);
 await wait('primary only after normal prewarm reconciliation',()=>BrowserWindow.getAllWindows().length===1);
 const first=await evaluate(wc,'(()=>{window.__dkdsMainProduct.seed(31,false);return window.__dkdsMainProduct.read()})()');assert.equal(first.reading,31);
 await evaluate(wc,'(()=>{document.querySelector("#newProjectTabBtn").click();return true})()');
 await wait('second actual project tab',()=>evaluate(wc,'window.__dkdsMainProduct.read().tabId!=='+JSON.stringify(first.tabId)));
 const second=await evaluate(wc,'(()=>{window.__dkdsMainProduct.seed(41,true);return window.__dkdsMainProduct.read()})()');assert.equal(second.reading,41);assert.notEqual(first.projectId,second.projectId);
 const beforeTabs=await wait('dirty project metadata',async()=>{const rows=await evaluate(wc,'DKDSKernel.call("project.list")');return rows.length===2&&rows.some(t=>t.dirty===true)?rows:null;});

  fs.writeFileSync(expectedPath,JSON.stringify({pid,views:[first,second],beforeTabs}),{flag:'wx'});
  stage=await channel.stage({version:config.index.version,sha256:config.index.sha256},()=>true);assert.equal(stage.revision.version,'0.8.265');
  let response;for(let i=0;i<12;i++){response=await product.apply({pluginId:id,projectId:second.projectId,tabId:second.tabId,activityId:activity},next);if(!(response?.state==='deferred-active'&&response.providerId==='builtin.status-monitor'&&response.providerReason==='STATUS_POLL_INFLIGHT'&&response.providerRetryable===true))break;await sleep(400+i*37);}
  throw Error('Expected native process death, got '+JSON.stringify(response));
 }
 const expected=JSON.parse(fs.readFileSync(expectedPath,'utf8'));assert.notEqual(pid,expected.pid);
 await wait('native fresh live startup and signed recovery ACK',async()=>{try{return await evaluate(wc,'!!window.__dkdsMainProduct&&electronAPI.isMainHotUpdateLive()&&!document.body.inert')&&channel.recover().state==='ready'&&product.recoveryResult()?.state==='recovered';}catch{return false;}});
 const version=selectedOld?'0.8.264':'0.8.265',recovery=channel.recover(),owner=product.recoveryResult().owner;
 assert.equal(owner.version,version);assert.equal(recovery.selected.version,version);assert.notEqual(owner.documentGeneration,recovery.row.transaction.checkpointWitness.owner.documentGeneration);assert.notEqual(owner.sessionId,recovery.row.transaction.checkpointWitness.owner.sessionId);
 assert.deepEqual(await evaluate(wc,'DKDSKernel.call("project.list")'),expected.beforeTabs);
 for(const view of expected.views){
  await evaluate(wc,`(()=>{const el=[...document.querySelectorAll('#projectTabs [data-tab-id]')].find(el=>el.dataset.tabId===${JSON.stringify(view.tabId)});if(!el)throw Error('Original tab missing');el.click();return true;})()`);
  const actual=await wait('exact recovered tab',async()=>{const row=await evaluate(wc,'window.__dkdsMainProduct.read()');return row.tabId===view.tabId?row:null;});assert.deepEqual(actual,{...view,version});
 }
 assert.equal(fs.readFileSync(sentinel,'utf8'),sentinelBytes);assert.ok((await evaluate(wc,'electronAPI.pluginExternalList()')).packages.some(p=>p.manifest.id===id&&p.manifest.version===version));
 console.log('WINDOWS ELECTRON SIGNED GLOBAL '+(higher?'HIGHER APP ':'')+'RECOVER '+(selectedOld?'RESERVED':'PUBLISHED')+' PASS: fresh process, new exact owner, signed archive and original project state.');
 clearTimeout(timeout);app.exit(0);
 }).catch(fail);
 }
}
