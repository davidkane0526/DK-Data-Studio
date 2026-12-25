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
const bootStages=['rust-entry','before-tauri-run','tauri-builder-returned','host-setup',
 'native-project-owner-observer-installed','native-project-mirror-bootstrap-registered',
 'native-project-owner-document-attested','entry-navigation','web-js-entry','web-project-mounted',
 'web-workspace-ready','workspace-ready','custom-frame-shown',
 'fixture-follower-grant-approved','fixture-follower-launch-entered','fixture-follower-launch-refused',
 'fixture-follower-launch-validated','fixture-follower-edge-spawned',
 'workflow-native-busy','workflow-native-owner-rejected','workflow-native-command-entered','workflow-native-bridge-rejected','workflow-native-dispatch-stale','workflow-native-dispatch-unavailable','workflow-native-document-rejected','workflow-native-callback-error','workflow-native-callback-stale','workflow-native-result-too-large','workflow-native-result-null','workflow-native-result-present','workflow-native-dispatch-error','workflow-native-result-verified','workflow-native-parser-rejected','workflow-native-envelope-rejected','workflow-native-schema-rejected','workflow-native-scope-rejected','workflow-native-cursor-rejected','workflow-native-row-rejected','workflow-bridge-missing','workflow-projection-null','workflow-projection-exception'];
function readBoot(traceFile){
 try{
  const f=fs.openSync(traceFile,'r');
  let text;
  try{
   const bytes=Buffer.alloc(32768);
   text=bytes.subarray(0,fs.readSync(f,bytes,0,bytes.length,0)).toString('utf8');
  }finally{fs.closeSync(f);}
  const times={};
  for(const line of text.split(/\r?\n/)){
   const [stage,ms]=line.split('\t');
   if(bootStages.includes(stage)&&/^\d{1,7}$/.test(ms||'')&&!(stage in times))times[stage]=Number(ms);
  }
  return {trace:true,times};
 }catch{return {trace:false,times:{}};}
}
function targetSocket(target,port){
 if(!target||typeof target.webSocketDebuggerUrl!=='string'||target.webSocketDebuggerUrl.length>256)return null;
 try{
  const ws=new URL(target.webSocketDebuggerUrl);
  if(ws.protocol!=='ws:'||!['127.0.0.1','localhost','[::1]'].includes(ws.hostname)||ws.port!==String(port)||
     ws.username||ws.password||ws.search||ws.hash||!/^\/devtools\/page\/[A-Za-z0-9-]{1,128}$/.test(ws.pathname))return null;
  return 'ws://127.0.0.1:'+port+ws.pathname;
 }catch{return null;}
}
function originClass(value){
 if(value===APP_URL)return 'expectedOwner';
 if(value==='about:blank')return 'inert';
 try{
  const u=new URL(value);
  if(u.hostname==='tauri.localhost'||(u.protocol==='tauri:'&&u.hostname==='localhost'))return 'otherAppDocument';
  if(['127.0.0.1','localhost','[::1]'].includes(u.hostname))return 'otherLoopback';
  return 'other';
 }catch{return 'invalid';}
}
function summarizeDescriptors(rows,port){
 const summary={total:rows.length,expectedOwner:0,inert:0,otherAppDocument:0,otherLoopback:0,other:0,invalid:0,
  page:0,webview:0,otherType:0,acceptedWs:0,rejectedWs:0,exactTitle:0};
 for(const t of rows){
  summary[originClass(typeof t?.url==='string'?t.url:'')]++;
  summary[t?.type==='page'?'page':t?.type==='webview'?'webview':'otherType']++;
  summary[targetSocket(t,port)?'acceptedWs':'rejectedWs']++;
  if(t?.title==='DK Data Studio')summary.exactTitle++;
 }
 return summary;
}
function descriptorsToTargets(rows,port,allowWebview=false){
 return rows.flatMap(t=>{
  if(!t||typeof t.url!=='string'||(t.type!=='page'&&!(allowWebview&&t.type==='webview')))return [];
  const socket=targetSocket(t,port);return socket?[{...t,webSocketDebuggerUrl:socket}]:[];
 });
}
async function inspectTargets(port){
 try{
  const r=await fetch('http://127.0.0.1:'+port+'/json/list',{redirect:'error',signal:AbortSignal.timeout(800)});
  if(!r.ok||!r.body)return {probe:'http-error',rows:[]};
  const reader=r.body.getReader();const chunks=[];let size=0;
  while(true){
   const {done,value}=await reader.read();if(done)break;
   size+=value.length;
   if(size>128*1024){void reader.cancel().catch(()=>{});return {probe:'too-large',rows:[]};}
   chunks.push(Buffer.from(value));
  }
  const rows=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  return Array.isArray(rows)&&rows.length<=32?{probe:'ok',rows}:{probe:'bad-shape',rows:[]};
 }catch{return {probe:'unreachable-or-invalid',rows:[]};}
}
async function targets(port){
 return descriptorsToTargets((await inspectTargets(port)).rows,port);
}
function followerTarget(row,base,debugPort){
 if(!row||typeof row.id!=='string'||!/^[A-Za-z0-9-]{1,128}$/.test(row.id)||row.type!=='page')return false;
 if(targetSocket(row,debugPort)!=='ws://127.0.0.1:'+debugPort+'/devtools/page/'+row.id)return false;
 try{
  const u=new URL(row.url);
  return u.origin===base&&u.pathname==='/desktop-project'&&!u.username&&!u.password&&!u.search&&
   (!u.hash||/^#view=[a-f0-9]{48}&mode=project$/.test(u.hash));
 }catch{return false;}
}

// This expression returns only fixed classes, booleans and capped numeric counts.
// Resource timing survives a CDP attach which follows the initial real navigation.
function followerBootProbe(expectedOrigin,expectedWorkflow) {
 return `(()=>{
  const origin=${JSON.stringify(expectedOrigin)}, expected=${JSON.stringify(expectedWorkflow)};
  const route=location.origin===origin&&location.pathname==='/desktop-project';
  if(!route)return {route:false};
  const paths={'/api/desktop-project':'catalog','/api/desktop-project/index':'index',
   '/api/desktop-project/workflows':'workflows','/api/desktop-project/rows':'rows',
   '/desktop-project-view.js':'script'};
  const requests={};
  for(const x of performance.getEntriesByType('resource').slice(-96)){
   try{
    const u=new URL(x.name);
    if(u.origin!==origin||!Object.hasOwn(paths,u.pathname))continue;
    const key=paths[u.pathname],code=x.responseStatus;
    const status=Number.isInteger(code)&&code>=100&&code<=599?code:0;
    requests[key]={count:Math.min((requests[key]?.count||0)+1,96),status};
   }catch{}
  }
  const status=document.getElementById('status')?.textContent||'';
  const statusClass=status.includes('请先在 DKDS')?'missing-launch-grant':
   status.includes('已停止')?'revoked-or-unpaired':status.includes('已连接')?'connected':
   status.includes('没有公开')?'no-public-tables':status.includes('正在重试')?'retry':
   status.includes('正在重新核对')?'checking':status?'other':'absent';
  const flow=document.getElementById('flows'),nav=document.getElementById('workflow-nav');
  const items=flow?Array.from(flow.querySelectorAll('li')).slice(0,32):[];
  return {route:true,ready:document.readyState,fragmentPresent:Boolean(location.hash),
   documentStatus:performance.getEntriesByType('navigation')[0]?.responseStatus||0,
   status:statusClass,workflowNavigation:Boolean(nav&&!nav.hidden),
   workflowUnavailable:Boolean(flow?.querySelector('p')?.textContent.includes('流程目录暂时不可用')),
   workflowRows:items.length,fixtureWorkflowPresent:items.some(row=>row.textContent===expected),
   tableOptions:Math.min(document.getElementById('choose-table')?.options.length||0,128),requests};
 })()`;
}
async function awaitFollowerWorkflow(view,base,expected,timeout,label,traceFile) {
 const probe=followerBootProbe(base,expected);
 let state=null;
 try {
  return await until(async()=>{state=await view.value(probe);return state?.fixtureWorkflowPresent;},timeout,label);
 }catch(error){
  console.error('Follower workflow diagnostics '+JSON.stringify({state,trace:readBoot(traceFile)}));
  throw error;
 }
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
function buildFollowerNativeInput(base,ownedConfirm,frameworkConfirm){
 const normalize=s=>s.replaceAll('\r\n','\n');
 base=normalize(base);ownedConfirm=normalize(ownedConfirm);frameworkConfirm=normalize(frameworkConfirm);
 const classSeam='  private const int MaxDepth=5,MaxRows=32;';
 const tailSeam='$deadline=[DateTime]::UtcNow.AddSeconds(10)';
 if(base.split(classSeam).length!==2||base.split(tailSeam).length!==2)throw Error('Native follower confirmation seam changed');
 if(!base.includes("Roots([uint32]$OwnerPid,'共享当前工程',$root)"))throw Error('Expected superseded native confirmation seam');
 // Keep exact native owner and trusted button mechanics; use the current
 // framework-owned WebView2 confirmation, never the legacy TaskDialog.
 return base.slice(0,base.indexOf(tailSeam)).replace(classSeam,()=>ownedConfirm+'\n'+classSeam)+frameworkConfirm+"\nthrow 'Unsupported hosted follower input.'\n";
}
let nativeInputPath=null;
function native(pid,action,rect={}){
 if(!nativeInputPath)throw Error('Owned input fixture not staged');
 const args=['-NoProfile','-File',nativeInputPath,'-OwnerPid',String(pid),'-Action',action];
 for(const k of ['X','Y','Width','Height','Scale','Port','Profile'])if(rect[k]!==undefined)args.push('-'+k,String(rect[k]));
 const child=spawnSync('pwsh',args,{encoding:'utf8',timeout:25000});
 if(['ConfirmShare','CancelShare'].includes(action)){
  const marker=/^DKDS_LAN_CONFIRM_(?:EVENT=trusted-framework-click|FAILURE=[a-z-]+);[a-zA-Z0-9;=_-]{1,260}$/;
  const observed=String(child.stdout||'').split(/\r?\n/).filter(line=>marker.test(line)).slice(0,1);
  for(const line of observed)console.log(line);
  if(child.status===0&&!observed.some(line=>line.startsWith('DKDS_LAN_CONFIRM_EVENT=')))throw Error('Missing trusted framework consent witness');
 }
 if(child.status!==0){
  const shape=/^DKDS_MODAL_SHAPE [NU]:[a-zA-Z0-9,;_-]{0,1200}$/;
  for(const line of String(child.stdout||'').split(/\r?\n/).filter(line=>shape.test(line)).slice(0,2))console.error(line);
  throw Error('Owned native input '+action+' failed: '+String(child.stderr||child.error?.message||'').slice(-480));
 }
}
const deskControls=Object.freeze({
 '#manageMenuBtn':'manage','#lanWebBtn':'lan-panel','#lanWebApplyBtn':'apply','#lanWebSharePublicTablesBtn':'share-public',
 '#lanWebStopCurrentBtn':'stop-current','#lanWebNewKeyBtn':'rotate',
});
function nativeMailbox(host,dir) {
 let sequence=0, busy=false;
 const retained=new Set();
 return {async query(operation,control){
   if(busy||++sequence>512||host.exitCode!==null)throw Error('Owned native witness is unavailable');
   busy=true;
   const req=path.join(dir,'req-'+sequence+'.json'),temp=req+'.new',res=path.join(dir,'res-'+sequence+'.json');
   retained.add(req);retained.add(temp);retained.add(res);retained.add(res+'.new');
   try{
     fs.writeFileSync(temp,JSON.stringify(control?{operation,control}:{operation}),{flag:'wx'});
     fs.renameSync(temp,req);
     const result=await until(()=>{
       if(host.exitCode!==null)throw Error('Actual native host exited during witness');
       let f;try{f=fs.openSync(res,'r');}catch(e){if(e.code==='ENOENT')return null;throw Error('Could not open proof response');}
       try{
         const bytes=Buffer.alloc(4225),n=fs.readSync(f,bytes,0,bytes.length,0);
         if(n===0||n>=bytes.length)throw Error('Invalid proof response size');
         return JSON.parse(bytes.subarray(0,n).toString('utf8'));
       }finally{fs.closeSync(f);}
     },8000,'Owned native witness '+operation);
     if(result?.pid!==host.pid||result?.sequence!==sequence)throw Error('Native witness process or ordinal mismatch');
     if(result.error){
       const valid=['not-attested','owner-replaced','profile-mismatch','no-core','wrong-source','stale-completion','script-failed',
        'invalid-result','script-dispatch','webview-dispatch','webview-timeout','invalid-request'];
       throw Error('Owned native witness '+operation+' rejected: '+(valid.includes(result.error)?result.error:'unknown'));
     }
     if(!Object.hasOwn(result,'value'))throw Error('Missing native witness payload');
     return result.value;
   }finally{
     busy=false;
     if(fs.existsSync(res))fs.unlinkSync(res);
     for(const f of [req,temp,res,res+'.new'])if(!fs.existsSync(f))retained.delete(f);
   }
  },close(){
   for(const f of retained)try{fs.unlinkSync(f);}catch{}
  }};
}
async function click(c,pid,selector){
 const control=deskControls[selector];
 if(!control)throw Error('Only fixed proof controls may be clicked');
 try{
  native(pid,'FocusOwner');
  const rect=await until(()=>c.query('geometry',control),12000,'Visible owned control '+control);
  native(pid,'Click',rect);
 }catch(error){
  throw Error('Owned control '+control+': '+String(error.message).slice(0,650));
 }
}
function freshDir(r,name){const child=path.join(r,name);fs.mkdirSync(child,{recursive:false});return child;}
async function main(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')
  throw Error('Hosted Windows only');
 const temp=fs.realpathSync(process.env.RUNNER_TEMP),root=fs.mkdtempSync(path.join(temp,'dkds-lan-owned-'));
 const read=name=>fs.readFileSync(path.join(__dirname,'../../../scripts',name),'utf8');
 nativeInputPath=path.join(root,'follower-input.ps1');
 fs.writeFileSync(nativeInputPath,buildFollowerNativeInput(read('tauri-project-follower-native-input.ps1'),read('tauri-route-proof-confirm.cs'),read('tauri-lan-proof-confirm.ps1')),{flag:'wx'});
 const exe=fs.realpathSync(process.argv[2]);
 if(!exe.toLowerCase().startsWith(temp.toLowerCase()+path.sep)||path.basename(exe)!=='dkds-tauri-desktop.exe')throw Error('Expected fresh Cargo host beneath disposable runner temp');
 for(const key of ['APPDATA','LOCALAPPDATA']){
  if(fs.existsSync(path.join(process.env[key],APP_ID)))throw Error('Fixture application data existed before proof');
 }
 const edgeExe=path.join(process.env['ProgramFiles(x86)'],'Microsoft','Edge','Application','msedge.exe');
 if(!fs.existsSync(edgeExe))throw Error('Windows Edge unavailable');
 // Do not inspect or change the default user's browser or any OS association.
 const edgeProfile=freshDir(root,'edge'),webviewProfile=freshDir(root,'wv2'),appRoam=freshDir(root,'roaming'),appLocal=freshDir(root,'local'),traceDir=freshDir(root,'trace'),mailboxDir=freshDir(root,'mailbox');
 const edgeRoam=freshDir(root,'edge-roaming'),edgeLocal=freshDir(root,'edge-local'),edgeTemp=freshDir(root,'edge-temp');
 const edgeEnv={...process.env,APPDATA:edgeRoam,LOCALAPPDATA:edgeLocal,TEMP:edgeTemp,TMP:edgeTemp};
 const edgeDebug=await freePort(),lan=await freePort();
 let host,edge,owned,browser,view,viewKey='';
 try{
  // Only timing diagnostics, never a sharing-mode opt-in.
  host=spawn(exe,['--diagnose-startup'],{
   stdio:'ignore',windowsHide:false,env:{...process.env,APPDATA:appRoam,LOCALAPPDATA:appLocal,
    TEMP:traceDir,TMP:traceDir,WEBVIEW2_USER_DATA_FOLDER:webviewProfile,DKDS_FIXTURE_EDGE_PROFILE:edgeProfile,
    DKDS_FIXTURE_EDGE_ROAM:edgeRoam,DKDS_FIXTURE_EDGE_LOCAL:edgeLocal,DKDS_FIXTURE_EDGE_TEMP:edgeTemp,
    DKDS_FIXTURE_NATIVE_MAILBOX:mailboxDir,DKDS_FIXTURE_LAN_PORT:String(lan),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:''}
  });
  const traceFile=path.join(traceDir,'dkds-startup-'+host.pid+'.tsv');
  let witnessReady=false;
  const diagnostics=()=>console.log('Native owner startup diagnostics '+JSON.stringify({
   processExited:host.exitCode!==null,trace:readBoot(traceFile),nativeWitnessReady:witnessReady
  }));
  try{
   await until(()=>{
     if(host.exitCode!==null)throw Error('Actual native host exited before owner attestation');
     const boot=readBoot(traceFile).times;
     return ['native-project-owner-observer-installed','native-project-mirror-bootstrap-registered',
       'native-project-owner-document-attested','workspace-ready'].every(key=>key in boot);
   },90000,'Attested opt-in owner document and workspace readiness');
   owned=nativeMailbox(host,mailboxDir);
   await until(()=>owned.query('ready'),15000,'Real Core Store and exact native COM profile/document');
   witnessReady=true;diagnostics();
  }catch(error){diagnostics();throw error;}
  const sample=()=>owned.query('snapshot');
  const seed=await sample();
  assert.ok(seed?.privateIntact&&seed.tables.length===9&&seed.last===8102,'Owned current Store seed incorrect');
  await click(owned,host.pid,'#manageMenuBtn');
  await click(owned,host.pid,'#lanWebBtn');
  const base='http://127.0.0.1:'+lan;
  let pairKey;
  try{
   await until(()=>owned.query('prepare-settings'),12000,'Settled real LAN panel and disposable controls');
   await click(owned,host.pid,'#lanWebApplyBtn');
   pairKey=await until(()=>owned.query('pair-code'),12000,'Real public pair code');
  }catch(error){
   let pairDiagnostic=null, loopback='unreachable';
   try{pairDiagnostic=await owned.query('pair-diagnostic');}catch{}
   try{
    const response=await fetch(base+'/',{redirect:'manual',signal:AbortSignal.timeout(800)});
    loopback=response.status===200?'http-200':response.status>=300&&response.status<400?'redirect':'other-http';
    if(response.body)await response.body.cancel();
   }catch{}
   console.error('Public pair diagnostics '+JSON.stringify({beforeEdgeNavigation:true,pairDiagnostic,loopback}));
   throw error;
  }
  // The first trusted owner actions run before the competing owned Edge
  // window exists. Launch the browser only after a real pair code exists.
  edge=spawn(edgeExe,['--no-first-run','--no-default-browser-check','--disable-extensions','--remote-debugging-address=127.0.0.1',
   '--remote-debugging-port='+edgeDebug,'--user-data-dir='+edgeProfile,'about:blank'],{stdio:'ignore',windowsHide:false,env:edgeEnv});
  const blank=await until(async()=>{const rows=await targets(edgeDebug);return rows.find(t=>t.url==='about:blank');},
   18000,'Owned isolated Edge debug target');
  native(edge.pid,'VerifyDebugListener',{Port:edgeDebug,Profile:edgeProfile});
  browser=await session(blank);
  await browser.send('Page.navigate',{url:base+'/?key='+pairKey});
  await until(async()=>{const r=await browser.send('Network.getCookies',{urls:[base]});
   return r.cookies.filter(c=>c.name==='dkds_pair'&&c.httpOnly&&c.domain==='127.0.0.1').length===1;
  },12000,'Native browser HTTP-only pairing cookie');
  await until(()=>browser.value(`location.pathname==='/project-pair-ready'&&document.body.innerText.includes('配对完成')&&document.querySelector('a[href="/app/"]')!==null`),
    12000,'Scoped pairing must wait for desktop sharing rather than opening an independent blank project');
  assert.equal(await browser.value("fetch('/api/desktop-project/workflows?offset=0').then(r=>r.status)"),403,'Pairing alone grants no workflow or project data');
  await click(owned,host.pid,'#lanWebSharePublicTablesBtn');
  native(host.pid,'CancelShare');
  await sleep(500);
  assert.deepEqual(await sample(),seed,'Cancel changed the owner Store');
  assert.equal((await targets(edgeDebug)).some(t=>t.url.startsWith(base+'/desktop-project')),false,'Cancel must not launch follower');
  assert.equal(await owned.query('sharing-stopped'),true);
  await click(owned,host.pid,'#lanWebSharePublicTablesBtn');
  native(host.pid,'ConfirmShare');
  const follower=async(exclude='')=>{
   let observed=null;
   try{
    const found=await until(async()=>{
     observed=await inspectTargets(edgeDebug);
     const rows=descriptorsToTargets(observed.rows,edgeDebug).filter(t=>t.id!==exclude&&followerTarget(t,base,edgeDebug));
     if(rows.length>1)throw Error('Multiple follower browser targets');
     return rows[0];
    },20000,'Real isolated Edge follower reached by hosted-only approved URL launcher');
    native(edge.pid,'VerifyDebugListener',{Port:edgeDebug,Profile:edgeProfile});
    return found;
   }catch(error){
    let sharingStopped=null;
    try{sharingStopped=await owned.query('sharing-stopped');}catch{}
    const probe=observed||{probe:'not-attempted',rows:[]};
    console.error('Follower launch diagnostics '+JSON.stringify({trace:readBoot(traceFile),
     edgeExited:edge.exitCode!==null,sharingStopped,probe:probe.probe,targets:summarizeDescriptors(probe.rows,edgeDebug)}));
    throw error;
   }
  };
  const landing=await follower();
  view=await session(landing);
  view.listeners.add(({method,params})=>{
   if(method!=='Network.requestWillBeSent'||!params?.request?.url?.startsWith(base+'/api/desktop-project'))return;
   const h=Object.entries(params.request.headers||{}).find(([k])=>k.toLowerCase()==='x-dkds-project-view')?.[1];
   if(/^[a-f0-9]{48}$/.test(h||''))viewKey=h;
  });
  await view.send('Network.enable');
  const actualText=(s)=>view.value('document.body.innerText.includes('+JSON.stringify(s)+')');
  await awaitFollowerWorkflow(view,base,'Fixture test 0 · smu-list-pulse',15000,'Actual Core DKTS workflow and type',traceFile);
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
  await awaitFollowerWorkflow(view,base,'Fixture test 34 · pmu-smu-hybrid',12000,'Second bounded workflow page',traceFile);
  await browserClick('#tables-next');
  await until(()=>view.value('Array.from(document.querySelector("#choose-table").options).length===1&&document.querySelector("#choose-table option")?.textContent.includes("103 行（9）")'),12000,'Second committed table group');
  await until(()=>view.value('document.querySelector("#samples h3")?.textContent==="Fixture workflow · Fixture test 34 · 4200A"'),12000,
    'Exact current workflow/test label on committed DKTS-shaped fixture');
  assert.equal(await actualText('PRIVATE_CAPTURED_NAME'),false,'Never expose captured acquisition label');
  assert.equal(await actualText('PRIVATE_CAPTURED_SETTINGS'),false,'Never expose captured settings');
  await browserClick('#next');
  await until(()=>actualText('8102'),12000,'Historical numeric page two, real Core Store');
  assert.equal(await actualText('663919'),false,'Private table column must be omitted');
  assert.deepEqual(await sample(),seed,'Share or read changed the owner Store');
  assert.equal(await owned.query('advance-synthetic-store'),true);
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
  await awaitFollowerWorkflow(view,base,'Fixture test 0 · smu-list-pulse',12000,'Fresh actual view before active Key rotation',traceFile);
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
  viewKey='';for(const s of [view,browser])s?.close();
  for(const p of [host,edge])if(p?.pid&&p.exitCode===null)spawnSync('taskkill',['/pid',String(p.pid),'/t','/f'],{stdio:'ignore'});
  owned?.close();
 }
}
if(require.main===module)main().catch(err=>{
 const s=String(err?.message||'Proof failed').replace(/(?:view|key)=[A-Za-z0-9]+/gi,'[redacted]').replace(/\b[a-f0-9]{48}\b/gi,'[redacted]');
 console.error(s.slice(0,700));process.exitCode=1;
});

module.exports={buildFollowerNativeInput,targetSocket,originClass,summarizeDescriptors,descriptorsToTargets,followerTarget,readBoot,nativeMailbox,followerBootProbe};
