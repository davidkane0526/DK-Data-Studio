'use strict';
// Ordinary unmodified production DKDS ASAR smoke. Hosted Windows profile only;
// no DKTS seal, no synthetic in-app proof driver or actual instrument.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Hosted ordinary packaged proof only.');
const root=path.resolve(__dirname,'../..'),exe=path.join(root,'dist/win-unpacked/DK Data Studio.exe'),profile=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'dkds-ordinary-packed-'));
assert.ok(fs.existsSync(exe));const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const {asarEntries}=require('../../tools/quality/production-package-policy');
const names=new Set(asarEntries(path.join(path.dirname(exe),'resources/app.asar')).map(row=>row.path));
assert.equal(names.has('desktop/main-modules/main-hot-product-adapter.js'),false);
assert.equal(names.has('config/dkts-official-plugin-seal.json'),false);
assert.equal(names.has('src/generated/dkts-official-baseline.dkplugin'),false);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(label,fn,timeout=45000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const result=await fn();if(result)return result;}catch(e){last=e;}await sleep(150);}throw Error(label+' timeout '+String(last||''));}
async function allocatePort(){const server=net.createServer();await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});const port=server.address().port;await new Promise(r=>server.close(r));return port;}
async function main(){
 const port=await allocatePort(),env={...process.env,ELECTRON_ENABLE_LOGGING:'1'};for(const name of ['ELECTRON_RUN_AS_NODE','ELECTRON_NO_ASAR','ELECTRON_OVERRIDE_DIST_PATH'])delete env[name];
 const child=spawn(exe,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--user-data-dir='+profile,'--enable-logging=stderr'],{env,cwd:path.dirname(exe),windowsHide:true,stdio:['ignore','pipe','pipe']});
 let logs='',exit=null;const ended=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>{exit={code,signal};resolve(exit);});});
 for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{logs=(logs+b.toString()).slice(-8000);});
 let ws=null;try{
  const target=await wait('ordinary packaged CDP main page',async()=>{if(exit)throw Error('ordinary app exited '+JSON.stringify(exit));const r=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(1000)});return (await r.json()).find(row=>row.type==='page'&&/\/src\/index\.html(?:$|\?)/.test(row.url));});
  ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});let seq=0;
  function call(method,params={}){return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{ws.removeEventListener('message',receive);reject(Error(method+' timeout'));},5000);function receive(event){const row=JSON.parse(event.data);if(row.id!==id)return;clearTimeout(timer);ws.removeEventListener('message',receive);row.error?reject(Error(row.error.message)):resolve(row.result);}ws.addEventListener('message',receive);ws.send(JSON.stringify({id,method,params}));});}
  const ready=await wait('ordinary DKDS foundation ready',async()=>{if(exit)throw Error('ordinary app exited '+JSON.stringify(exit));const r=await call('Runtime.evaluate',{expression:"(()=>({ready:!!window.DKDSPlugins?.manager?.get('builtin.data-center')?.active&&!window.DKDSPlugins?.startupState?.()?.deferredPending,dkts:!!window.DKDSPlugins?.manager?.get('com.dkts.keithley-4200'),official:window.electronAPI?.officialDktsUpdateAvailable?.(),inert:document.body.inert,version:document.querySelector('.version')?.textContent}))()",returnByValue:true});return r.result?.value?.ready?r.result.value:null;});
  // The stock host intentionally advertises its signed-channel route as of
  // 3.72.106. Availability is not authorization, and this empty host has
  // neither a selected external package nor any signed selection.
  assert.equal(ready.dkts,false);assert.equal(ready.official,true);assert.equal(ready.inert,false);assert.equal(ready.version,'v'+pkg.version);
  const id='com.dkts.keithley-4200',digest=require('node:crypto').createHash('sha256').update(id).digest('hex');
  const installed=path.join(profile,'plugins',id+'.dkplugin'),selected=path.join(profile,'signed-external-'+digest+'-v1','selection.json');
  assert.equal(fs.existsSync(installed),false);assert.equal(fs.existsSync(selected),false);
  const denied=await call('Runtime.evaluate',{expression:"(async()=>{try{await window.electronAPI.officialDktsUpdate({operation:'check',scope:{pluginId:'com.dkts.keithley-4200',activityId:'dkts-keithley-4200',version:'0.8.272',projectId:'missing',tabId:'missing'}});return {denied:false}}catch(error){return {denied:true,message:String(error?.message||error)}}})()",awaitPromise:true,returnByValue:true});
  assert.equal(denied.result?.value?.denied,true);
  assert.match(denied.result.value.message,/Signed external update identity or transaction changed\./);
  assert.equal(fs.existsSync(installed),false);assert.equal(fs.existsSync(selected),false);
  console.log('WINDOWS ORDINARY PACKAGED DKDS HOT ROUTE ISOLATION PASS: real unmodified ASAR native window, ordinary foundation active, stock route present but actual check without installed owner denied, no package or selection record, no hosted adapter in package.');
  // Disposable empty app, no user project or device. Ordinary native close.
  try{await call('Runtime.evaluate',{expression:"window.electronAPI?.closeCurrentWindow?.()",awaitPromise:true,returnByValue:true});}catch{}
  const result=await Promise.race([ended,sleep(15000).then(()=>null)]);assert.ok(result&&result.code===0,'ordinary packaged application should close normally');
 }catch(e){console.error(logs);throw e;}finally{try{ws?.close();}catch{}if(!exit)child.kill();}
}
main().then(()=>{fs.rmSync(profile,{recursive:true,force:true});},error=>{console.error(error);process.exitCode=1;});
