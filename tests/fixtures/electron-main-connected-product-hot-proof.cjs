'use strict';
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),net=require('node:net');
const root=path.resolve(__dirname,'../..'),mode=process.argv.includes('--rollback')?'rollback':'success';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||process.platform!=='win32')throw Error('Hosted Electron product proof only.');
const profile=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-electron-main-product-'));
app.setAppPath(root);app.setPath('userData',profile);
const format=require('../../desktop/plugin-package-reader'),{generation}=require('../../desktop/main-modules/plugin-hot-runtime');
const sample=format.readPluginPackageBytes(Buffer.from(fs.readFileSync(path.join(__dirname,'electron-main-product-sample.b64'),'utf8').trim(),'base64'));
// Synthetic package only under exact official identity for the real Core's
// native allowlist. No production signing or actual instrument protocol.
const id='com.dkts.keithley-4200',activity='fixture-main-hot';
function packageFor(version){
 const manifest={...sample.manifest,requiresCore:[...new Set([...sample.manifest.requiresCore,'capabilities'])],id,name:'Disposable Electron Main Hot QA',version,workspace:{...sample.manifest.workspace,activity,title:'Disposable Main Hot QA',defaultSuper:true},window:{...sample.manifest.window,activity,title:'Disposable Main Hot QA',prewarm:false}};
 let body=sample.files[manifest.entry],start=body.indexOf(',async ctx=>{');
 assert.ok(start>0);
 body='DKDSPlugins.define('+JSON.stringify(manifest)+body.slice(start);
 body=body.replaceAll('fixture-native-top',activity).replaceAll('fixtureNativeTopPage','fixtureMainHotPage');
 const seam='  let hotCalls=0,hotHeld=false,hotReleases=0;';assert.equal(body.split(seam).length,2);
 body=body.slice(0,body.indexOf(seam))+[
 '  const version='+JSON.stringify(version)+';let held=false,connected=null,bound=null;',
 '  const native=()=>ctx.runtime.hotUpdateConnectionReceipt;',
 '  const invoke=(method,args)=>ctx.capabilities.invoke("network.tcp.interactive",method,args);',
 '  const current=()=>ctx.project.current();',
 '  globalThis.__dkdsMainProduct=Object.freeze({',
 '    seed(reading,transient){if(held)throw Error("Fixture lease held");value=reading;ctx.project.capture();const base=ctx.data.model.createSeries({id:"main-hot-"+reading,x:[0,1],y:[reading,reading+1]});ctx.data.artifacts.add({...base,transient});},',
 '    read(){const scope=current(),a=ctx.data.artifacts.get("main-hot-"+value);return {version,tabId:scope?.id,projectId:scope?.projectId,value,reading:a?.y?.[0],transient:a?.transient===true};},',
 '    async connect(port){if(held)throw Error("lease held");connected=await invoke("open",{settings:{host:"127.0.0.1",port,localAddress:"127.0.0.1"},owner:'+JSON.stringify(id)+'});return connected.sessionId;},',
 '    async exchange(value){if(held)throw Error("lease held");const row=await invoke("current",{});if(!row||row.owner!=='+JSON.stringify(id)+')throw Error("exact retained local provider unavailable");const response=await invoke("exchange",{sessionId:row.sessionId,owner:'+JSON.stringify(id)+',base64:btoa(value),idleTimeoutMs:20,readTimeoutMs:500});return {sessionId:row.sessionId,text:atob(response.base64)};}',
 '  });',
 '  const readyOwner=owner=>owner.pluginId==='+JSON.stringify(id)+'&&owner.version===version;',
 '  return {prepareMainHotUpdate(owner){if(held||!readyOwner(owner)||!connected)return {ready:false};const host=native(),grant=host?.canLease?.(owner,connected.sessionId),leaseId=host?.nonce?.();if(!grant||!leaseId)return {ready:false};held=true;',
 '    const connectionAdoption={schema:1,owner,leaseId,state:{phase:"connected",connection:{...connected},identity:{synthetic:"loopback"},settings:connected.settings,inventory:[]},runtimeState:{sharedSessionIds:[connected.sessionId]},nativeGrant:grant};',
 '    return {ready:true,owner,connectionAdoption,verify(){const next=native()?.canLease?.(owner,connected.sessionId);return held&&next?.token===grant.token;},release(){if(native()?.canRelease?.(connectionAdoption)!==true)return false;held=false;return true;}};},',
 '   hotUpdateReady({owner,checkpointReceipt}){const receipt=native()?.readCandidate?.();if(!readyOwner(owner)||!receipt||receipt.checkpointReceipt!==checkpointReceipt||receipt.owner.version!==version||receipt.nativeGrant.sessionId!==receipt.state.connection.sessionId)return false;bound=receipt;connected=receipt.state.connection;return true;},commitHotUpdate({owner}){return readyOwner(owner)&&!!bound;},publishHotUpdate({owner}){return '+(version==='2.0.0'&&mode==='rollback'?'false':'readyOwner(owner)&&!!bound')+';},rollbackHotUpdate({owner}){return readyOwner(owner);},deactivate(){workbench.dispose?.();}};',
 '});'].join('\n');
 return format.readValidatedPluginPackageBytes(format.writePluginPackage({...sample,manifest,files:{...sample.files,[manifest.entry]:body}}));
}
let connectedCount=0,received=[],peers=new Set();const server=net.createServer(socket=>{connectedCount++;peers.add(socket);socket.on('close',()=>peers.delete(socket));socket.on('data',data=>{const text=data.toString();received.push(text);socket.write('echo:'+text);});});server.listen(0,'127.0.0.1');
const old=packageFor('1.0.0'),next=packageFor('2.0.0');
const product=require('../../desktop/main').enableOfflineMainHotProof(new Set([generation(old),generation(next)]),{targetId:id,connectedRemotePort:()=>server.address()?.port});
product.install(old);
const sentinel=path.join(profile,'raw-existing.json'),sentinelBytes='{"rows":[-7,29],"protected":true}';fs.writeFileSync(sentinel,sentinelBytes,{flag:'wx'});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,ms=45000){let last;const end=Date.now()+ms;while(Date.now()<end){try{const r=await fn();if(r)return r;}catch(e){last=e;}await sleep(150);}throw Error(label+' timed out '+String(last||''));}
async function evaluate(wc,source){const result=await wc.executeJavaScript('(async()=>{try{return {value:await ('+source+')}}catch(error){return {error:String(error),stack:error?.stack}}})()');assert.equal(Object.hasOwn(result,'value'),true,JSON.stringify(result));return result.value;}
let finished=false;
const fail=e=>{console.error('REAL MAIN PRODUCT PROOF FAILURE',e);process.exitCode=1;app.exit(1);};
const timeout=setTimeout(()=>fail(Error('Real main product proof timeout')),115000);
process.on('unhandledRejection',fail);process.on('uncaughtException',fail);
app.whenReady().then(async()=>{
 const main=await wait('actual primary BrowserWindow',()=>product.primary()),wc=main.webContents,pid=process.pid;
 wc.on('console-message',(_event,details)=>{if(details?.level==='error')console.error('renderer:',details.message);});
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
 const port=await wait('native loopback peer',()=>server.address()?.port);const sessionId=await evaluate(wc,'window.__dkdsMainProduct.connect('+port+')');assert.equal(typeof sessionId,'string');assert.deepEqual(await evaluate(wc,'window.__dkdsMainProduct.exchange("before")'),{sessionId,text:'echo:before'});assert.equal(connectedCount,1);
 let response;for(let attempt=0;attempt<12;attempt++){response=await product.apply({pluginId:id,projectId:second.projectId,tabId:second.tabId,activityId:activity,sessionId},next);console.log('CONNECTED MAIN ATTEMPT:',response.state,response.reason||'',response.error||'');if(!(response.state==='deferred-active'&&response.providerId==='builtin.status-monitor'&&response.providerReason==='STATUS_POLL_INFLIGHT'&&response.providerRetryable===true))break;await sleep(300+(attempt*137)%800);}
 assert.equal(response.state,mode==='rollback'?'rollback':'applied',JSON.stringify(response));
 assert.equal(main.webContents,wc);assert.equal(process.pid,pid);assert.equal(BrowserWindow.getAllWindows().length,1);
 await wait('native live publication',()=>evaluate(wc,'window.electronAPI.isMainHotUpdateLive()&&document.body.inert===false'));
 const expected=mode==='rollback'?'1.0.0':'2.0.0';
 assert.deepEqual(await evaluate(wc,'DKDSKernel.call("project.list")'),beforeTabs);
 for(const view of [first,second]){
  await evaluate(wc,`(()=>{const el=[...document.querySelectorAll('#projectTabs [data-tab-id]')].find(el=>el.dataset.tabId===${JSON.stringify(view.tabId)});if(!el)throw Error('Original tab missing');el.click();return true;})()`);
  const actual=await wait('restore exact original tab',async()=>{const row=await evaluate(wc,'window.__dkdsMainProduct.read()');return row.tabId===view.tabId?row:null;});
  assert.deepEqual(actual,{...view,version:expected});
 }
 assert.deepEqual(await evaluate(wc,'window.__dkdsMainProduct.exchange("after")'),{sessionId,text:'echo:after'});assert.equal(connectedCount,1);assert.deepEqual(received,['before','after']);
 assert.equal(fs.readFileSync(sentinel,'utf8'),sentinelBytes);
 const installed=await evaluate(wc,'electronAPI.pluginExternalList()'); // actual native list after live authority
 assert.ok(installed.packages.some(p=>p.manifest.id===id&&p.manifest.version===expected));
 console.log('WINDOWS ELECTRON REAL CONNECTED MAIN PRODUCT HOT PROOF PASS: '+mode+' exact real Core project SDK, same native loopback socket/no reconnect, installed package, two tabs, same main WebContents and protected sentinel.');
 finished=true;clearTimeout(timeout);for(const peer of peers)peer.destroy();server.close();app.exit(0);
}).catch(fail);
app.on('will-quit',()=>{try{fs.rmSync(profile,{recursive:true,force:true});}catch{}});
