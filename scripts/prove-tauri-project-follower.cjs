'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn,spawnSync}=require('node:child_process');
const APP_ID='com.dk.datastudio.lanfollowerproof';
const APP_URL='http://tauri.localhost/src/index.html?dkdsNativeOwner=1';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ports=new Set();
async function freePort(){
 for(let i=0;i<10;i++){
  const p=await new Promise((resolve,reject)=>{
   const s=net.createServer();s.once('error',reject);
   s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(e=>e?reject(e):resolve(p));});
  });
  if(p>=49152&&!ports.has(p)){ports.add(p);return p;}
 }
 throw Error('No fresh bounded loopback port');
}
async function until(fn,ms,label){
 const t=Date.now()+ms;
 do{const value=await fn();if(value)return value;await sleep(200);}while(Date.now()<t);
 throw Error(label+' timed out');
}
async function targets(port){
 try{
  const r=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(800)});
  if(!r.ok)return [];
  return (await r.json()).filter(t=>t.type==='page'&&typeof t.url==='string'&&
    new RegExp('^ws://127\\.0\\.0\\.1:'+port+'/devtools/page/[a-zA-Z0-9-]+$').test(t.webSocketDebuggerUrl||''));
 }catch{return [];}
}
async function session(target){
 let id=0;
 const ws=new WebSocket(target.webSocketDebuggerUrl),pending=new Map();
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{ws.close();reject(Error('Owned CDP socket timeout'));},3500);
  ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});
  ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Owned CDP connect error'));},{once:true});
 });
 const listeners=new Set();
 ws.addEventListener('message',event=>{
  const data=JSON.parse(event.data);
  if(data.id){const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);
   if(data.error)p.reject(Error('Owned CDP method failed'));else p.resolve(data.result);}
  else for(const listen of listeners)listen(data);
 });
 const send=(method,params={})=>new Promise((resolve,reject)=>{
  const mid=++id,timer=setTimeout(()=>{pending.delete(mid);reject(Error('Owned CDP '+method+' timeout'));},4000);
  pending.set(mid,{resolve,reject,timer});ws.send(JSON.stringify({id:mid,method,params}));
 });
 return {send,listeners,close:()=>ws.close(),async value(expression){
  const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(r.exceptionDetails)throw Error('Controlled renderer expression failed');
  return r.result.value;
 }};
}
function native(pid,action,rect={}){
 const args=['-NoProfile','-File',path.join(__dirname,'tauri-project-follower-native-input.ps1'),'-OwnerPid',String(pid),'-Action',action];
 for(const k of ['X','Y','Width','Height','Scale','Port','Profile'])if(rect[k]!==undefined)args.push('-'+k,String(rect[k]));
 const child=spawnSync('pwsh',args,{encoding:'utf8',timeout:20000});
 if(child.status!==0)throw Error('Owned native input '+action+' failed: '+String(child.stderr||child.error?.message||'').slice(-480));
}
async function click(c,pid,selector){
 const rect=await until(()=>c.value(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return null;
 const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
 if(r.width<10||r.height<10||!e.contains(document.elementFromPoint(x,y)))return null;
 return {X:x,Y:y,Width:innerWidth,Height:innerHeight,Scale:devicePixelRatio};})()`),12000,'Visible owned control '+selector);
 native(pid,'Click',rect);
}
function freshDir(r,name){const child=path.join(r,name);fs.mkdirSync(child,{recursive:false});return child;}
async function main(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')
  throw Error('Hosted Windows only');
 const temp=fs.realpathSync(process.env.RUNNER_TEMP),root=fs.mkdtempSync(path.join(temp,'dkds-lan-owned-'));
 const exe=fs.realpathSync(process.argv[2]);
 if(!exe.toLowerCase().startsWith(temp.toLowerCase()+path.sep)||path.basename(exe)!=='dkds-tauri-desktop.exe')throw Error('Expected fresh Cargo host beneath disposable runner temp');
 for(const key of ['APPDATA','LOCALAPPDATA']){
  if(fs.existsSync(path.join(process.env[key],APP_ID)))throw Error('Fixture application data existed before proof');
 }
 const edgeExe=path.join(process.env['ProgramFiles(x86)'],'Microsoft','Edge','Application','msedge.exe');
 if(!fs.existsSync(edgeExe))throw Error('Windows Edge unavailable');
 // Do not inspect or change the default user's browser or any OS association.
 const edgeProfile=freshDir(root,'edge'),webviewProfile=freshDir(root,'wv2'),appRoam=freshDir(root,'roaming'),appLocal=freshDir(root,'local');
 const wvDebug=await freePort(),edgeDebug=await freePort(),lan=await freePort();
 let host,edge,owned,browser,view,viewKey='';
 try{
  edge=spawn(edgeExe,['--no-first-run','--no-default-browser-check','--disable-extensions','--remote-debugging-address=127.0.0.1',
   '--remote-debugging-port='+edgeDebug,'--user-data-dir='+edgeProfile,'about:blank'],{stdio:'ignore',windowsHide:false});
  const blank=await until(async()=>{const rows=await targets(edgeDebug);return rows.find(t=>t.url==='about:blank');},
   18000,'Owned isolated Edge debug target');
  native(edge.pid,'VerifyDebugListener',{Port:edgeDebug,Profile:edgeProfile});
  browser=await session(blank);
  host=spawn(exe,['--experimental-lan-current-project','--experimental-lan-committed-mirror','--experimental-lan-project-index','--diagnose-startup'],{
   stdio:'ignore',windowsHide:false,env:{...process.env,APPDATA:appRoam,LOCALAPPDATA:appLocal,WEBVIEW2_USER_DATA_FOLDER:webviewProfile,DKDS_FIXTURE_EDGE_PROFILE:edgeProfile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port='+wvDebug}
  });
  const app=await until(async()=>{if(host.exitCode!==null)throw Error('Actual native host exited');
    const rows=(await targets(wvDebug)).filter(t=>t.url===APP_URL&&t.title==='DK Data Studio');
    if(rows.length>1)throw Error('Ambiguous owned WebView');return rows[0];
  },54000,'Actual opt-in owner page');
  native(host.pid,'VerifyDebugListener',{Port:wvDebug,Profile:webviewProfile});
  owned=await session(app);
  await until(()=>owned.value('!!window.__dkdsLanProofFixture&&document.readyState==="complete"'),15000,'Real Core Store fixture ready');
  const sample=()=>owned.value('window.__dkdsLanProofFixture.snapshot()');
  const seed=await sample();
  assert.ok(seed?.privateIntact&&seed.tables.length===9&&seed.last===8102,'Owned current Store seed incorrect');
  await click(owned,host.pid,'#manageMenuBtn');
  await click(owned,host.pid,'#lanWebBtn');
  await until(()=>owned.value('window.__dkdsLanProofFixture.settings('+lan+')'),9000,'Configure disposable LAN controls');
  await click(owned,host.pid,'#lanWebApplyBtn');
  const pairKey=await until(()=>owned.value('(()=>{const k=document.querySelector("#lanWebKey")?.textContent?.trim();return /^\\d{4}$/.test(k)?k:null;})()'),12000,'Real public pair code');
  const base='http://127.0.0.1:'+lan;
  await browser.send('Page.navigate',{url:base+'/?key='+pairKey});
  await until(async()=>{const r=await browser.send('Network.getCookies',{urls:[base]});
   return r.cookies.filter(c=>c.name==='dkds_pair'&&c.httpOnly&&c.domain==='127.0.0.1').length===1;
  },12000,'Native browser HTTP-only pairing cookie');
  await click(owned,host.pid,'#lanWebSharePublicTablesBtn');
  native(host.pid,'CancelShare');
  await sleep(500);
  assert.deepEqual(await sample(),seed,'Cancel changed the owner Store');
  assert.equal((await targets(edgeDebug)).some(t=>t.url.startsWith(base+'/desktop-project')),false,'Cancel must not launch follower');
  assert.equal(await owned.value('document.getElementById("lanWebStopCurrentBtn").classList.contains("hidden")'),true);
  await click(owned,host.pid,'#lanWebSharePublicTablesBtn');
  native(host.pid,'ConfirmShare');
  const follower=async(exclude='')=>until(async()=>{const rows=(await targets(edgeDebug)).filter(t=>t.id!==exclude&&t.url.startsWith(base+'/desktop-project'));
    if(rows.length>1)throw Error('Multiple follower browser targets');return rows[0];
  },20000,'Real isolated Edge follower reached by hosted-only approved URL launcher');
  const landing=await follower();
  view=await session(landing);
  await view.send('Network.enable');
  view.listeners.add(({method,params})=>{
   if(method!=='Network.requestWillBeSent'||!params?.request?.url?.startsWith(base+'/api/desktop-project'))return;
   const h=Object.entries(params.request.headers||{}).find(([k])=>k.toLowerCase()==='x-dkds-project-view')?.[1];
   if(/^[a-f0-9]{48}$/.test(h||''))viewKey=h;
  });
  const actualText=(s)=>view.value('document.body.innerText.includes('+JSON.stringify(s)+')');
  await until(()=>actualText('Fixture test 0 · smu-list-pulse'),15000,'Actual Core DKTS workflow and type');
  assert.equal(await view.value('location.hash'),'', 'View secret must be removed from address');
  // Chromium-generated click sends trusted browser input to the browser viewer;
  // the desktop share and native consent above used verified Win32 input.
  async function browserClick(selector) {
   const rect=await until(()=>view.value(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return null;
    e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
    return e.contains(document.elementFromPoint(x,y))?{x,y}:null;})()`),10000,'Viewer action '+selector);
   await view.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...rect});
   await view.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...rect});
  }
  await browserClick('#workflows-next');
  await until(()=>actualText('Fixture test 34 · pmu-smu-hybrid'),12000,'Second bounded workflow page');
  await browserClick('#tables-next');
  await until(()=>view.value('Array.from(document.querySelector("#choose-table").options).length===1&&document.querySelector("#choose-table option")?.textContent.includes("103 行（9）")'),12000,'Second committed table group');
  await browserClick('#next');
  await until(()=>actualText('8102'),12000,'Historical numeric page two, real Core Store');
  assert.equal(await actualText('663919'),false,'Private table column must be omitted');
  assert.deepEqual(await sample(),seed,'Share or read changed the owner Store');
  assert.equal(await owned.value('window.__dkdsLanProofFixture.advance()'),true);
  const advanced=await sample();
  assert.ok(advanced?.revision===seed.revision+2&&advanced?.privateIntact&&advanced?.last===987654&&advanced?.tables.length===10,
    'Only fixture-owned advance should cause two sanctioned commits');
  assert.deepEqual(advanced.tables.slice(0,8),seed.tables.slice(0,8),'Unselected source tables changed');
  assert.equal(advanced.tables[8].count,seed.tables[8].count,'Fixture in-place edit changed source row count');
  assert.equal(advanced.tables[8].lifetime,seed.tables[8].lifetime,'Fixture in-place edit unexpectedly replaced source table');
  await until(()=>actualText('候选表 10'),15000,'Future committed table, same grant');
  await browserClick('#tables-next');
  await until(()=>view.value('Array.from(document.querySelector("#choose-table").options).length===2'),12000,'Second group shows added table');
  await browserClick('#next');
  await until(()=>actualText('987654'),12000,'In-place actual measurement changed; no new consent');
  await until(()=>viewKey,12000,'Observe real granted browser request (not logged)');
  await click(owned,host.pid,'#lanWebStopCurrentBtn');
  await until(()=>actualText('工程共享已停止或浏览器配对已失效。'),12000,'Real Stop clears browser');
  const after=await view.value(`fetch('/api/desktop-project/index?offset=0',{headers:{'X-DKDS-Project-View':${JSON.stringify(viewKey)}}}).then(r=>r.status)`);
  assert.equal(after,403,'Old view grant must be denied after Stop');
  assert.equal(await actualText('987654'),false,'Revoked browser must clear old records');
  assert.deepEqual(await sample(),advanced,'Stop changed the owner Store');
  // Independent rotation scenario: start a fresh grant after explicit Stop.
  await click(owned,host.pid,'#lanWebSharePublicTablesBtn');
  native(host.pid,'ConfirmShare');
  const renewed=await follower(landing.id);
  view.close();
  view=await session(renewed);
  let renewedKey='';
  await view.send('Network.enable');
  view.listeners.add(({method,params})=>{
   if(method!=='Network.requestWillBeSent'||!params?.request?.url?.startsWith(base+'/api/desktop-project'))return;
   const h=Object.entries(params.request.headers||{}).find(([k])=>k.toLowerCase()==='x-dkds-project-view')?.[1];
   if(/^[a-f0-9]{48}$/.test(h||''))renewedKey=h;
  });
  await until(()=>actualText('Fixture test 0 · smu-list-pulse'),12000,'Fresh actual view before active Key rotation');
  await until(()=>renewedKey,12000,'Observe renewed browser grant in memory only');
  assert.ok(renewedKey!==viewKey,'Explicit re-share needs an independent view grant');
  await click(owned,host.pid,'#lanWebNewKeyBtn');
  await until(()=>actualText('工程共享已停止或浏览器配对已失效。'),12000,'Active Key rotation clears renewed view');
  assert.equal(await view.value(`fetch('/api/desktop-project/index?offset=0',{headers:{'X-DKDS-Project-View':${JSON.stringify(renewedKey)}}}).then(r=>r.status)`),403,'Key rotation rejects the previous pair and grant');
  renewedKey='';
  assert.deepEqual(await sample(),advanced,'Active Rotation changed the owner Store');
  assert.equal(await view.value('document.querySelectorAll("input[type=text],textarea,[contenteditable=true]").length'),0,'Follower must not expose write controls');
  console.log('PASS actual Windows production host: native trusted Share, owned Cancel/OK, exact paired disposable Edge, real Core committed rows and revoke (OS default ShellExecute covered separately)');
 }finally{
  viewKey='';for(const s of [view,browser,owned])s?.close();
  for(const p of [host,edge])if(p?.pid&&p.exitCode===null)spawnSync('taskkill',['/pid',String(p.pid),'/t','/f'],{stdio:'ignore'});
 }
}
main().catch(err=>{
 const s=String(err?.message||'Proof failed').replace(/(?:view|key)=[A-Za-z0-9]+/gi,'[redacted]').replace(/\b[a-f0-9]{48}\b/gi,'[redacted]');
 console.error(s.slice(0,700));process.exitCode=1;
});
