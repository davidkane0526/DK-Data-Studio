'use strict';
// Read/drive only the exact immutable app's isolated hosted loopback CDP target.
// Native DPI/size is adjusted on its actual HWND, not emulated DevTools metrics.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_REPOSITORY!=='davidkane0526/DK-Data-Studio'||!process.env.RUNNER_TEMP)throw Error('Disposable hosted Windows only.');
const [kind,portText,ownerText,out]=process.argv.slice(2),port=Number(portText),pid=Number(ownerText);
if(!['electron','tauri'].includes(kind)||!Number.isInteger(port)||port<49152||port>65535||!Number.isInteger(pid)||pid<=0||!path.isAbsolute(out)||!path.resolve(out).toLowerCase().startsWith(path.resolve(process.env.RUNNER_TEMP).toLowerCase()+path.sep))throw Error('Exact disposable target/profile required');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(label,fn,ms=40000){const end=Date.now()+ms;let last;while(Date.now()<end){try{const x=await fn();if(x)return x;}catch(e){last=e;}await sleep(180);}throw Error(label+' timed out '+String(last||''));}
function pagePath(raw){
 const u=new URL(raw);const p=decodeURIComponent(u.pathname);
 if(kind==='electron')return u.protocol==='file:'&&/\/src\/(index\.html|plugin-window\/index\.html)$/.test(p)?p.endsWith('/plugin-window/index.html')?'child':'main':null;
 return ['http:','https:','tauri:'].includes(u.protocol)&&['tauri.localhost','localhost'].includes(u.hostname)&&['/src/index.html','/src/plugin-window/index.html'].includes(p)?p.endsWith('/plugin-window/index.html')?'child':'main':null;
}
async function pages(){
 const response=await fetch('http://127.0.0.1:'+port+'/json/list',{redirect:'error',signal:AbortSignal.timeout(2500)});
 if(!response.ok)throw Error('Exact native page query unavailable');
 return (await response.json()).filter(row=>row.type==='page'&&pagePath(row.url));
}
async function connect(page){
 const u=new URL(page.webSocketDebuggerUrl);if(u.protocol!=='ws:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||Number(u.port)!==port||!u.pathname.startsWith('/devtools/page/'))throw Error('CDP target not exact loopback');
 const ws=new WebSocket(u);await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('CDP connect timeout')),6000);ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('CDP connect failed'));},{once:true});});
 let sequence=0;const pending=new Map();
 ws.addEventListener('message',event=>{const row=JSON.parse(event.data);if(!row.id)return;const done=pending.get(row.id);if(!done)return;pending.delete(row.id);clearTimeout(done.timer);if(row.error)done.reject(Error(row.error.message));else done.resolve(row.result);});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP '+method+' timeout'));},15000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const row=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(row.exceptionDetails)throw Error(row.exceptionDetails.exception?.description||row.exceptionDetails.text);return row.result.value;};
 return {page,send,evaluate,close:()=>ws.close()};
}
const visible=n=>!!n; // used only as a host-side boolean; actual DOM witness below.
const sels={caption:'.topbar',brand:'.topbar .brand',projectTabs:'#projectTabs',save:'#saveProjectBtn',minimize:'#windowMinimizeBtn',maximize:'#windowMaximizeBtn',close:'#windowCloseBtn',workspace:'#primaryActivityBar',dataCenter:'#dataCenterSystemBtn',status:'#statusBar',manage:'#manageMenuBtn',manageMenu:'#manageMenu',pluginManager:'#pluginManagerBtn',update:'#updateBtn',version:'#appVersionBtn',updatePanel:'#updatePanel',managerPage:'#pluginManagerPage',managerList:'#pluginManagerList',dataBody:'.data-center-body',artifactSample:'.dc-artifact-item[data-artifact-id="signed-visual-iv"]',selected:'#dcActiveName',table:'#dcTablePreview',workflow:'#dcWorkflowTab',workflowBody:'#dcWorkflowPane',analysis:'#resonanceDedicatedPage .resonance-parity-host',analysisPanel:'#resonanceDedicatedPage .respar-inspector-section'};
const snapshot=()=>`(()=>{const selectors=${JSON.stringify(sels)}; const read=node=>{if(!node)return {visible:false};const r=node.getBoundingClientRect(),s=getComputedStyle(node);if(r.width===0||r.height===0||s.visibility==='hidden'||node.closest('[hidden],.hidden'))return {visible:false};return {visible:true,box:[r.x,r.y,r.width,r.height].map(n=>Math.round(n*10)/10),label:(node.getAttribute('aria-label')||node.innerText||'').replace(/\\s+/g,' ').trim().slice(0,180),color:s.color,background:s.backgroundColor,disabled:!!node.disabled};};return {viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,lang:document.documentElement.lang,darkSystem:matchMedia('(prefers-color-scheme: dark)').matches,focus:document.hasFocus(),controls:Object.fromEntries(Object.entries(selectors).map(([name,sel])=>[name,read(document.querySelector(sel))]))};})()`;
const geometryExpr=sel=>`(()=>{const n=document.querySelector(${JSON.stringify(sel)});if(!n||n.disabled||n.closest('[hidden],.hidden'))return null;const r=n.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return r.width>0&&r.height>0&&x>0&&y>0&&x<innerWidth&&y<innerHeight&&n.contains(document.elementFromPoint(x,y))?{x,y}:null;})()`;
async function click(session,sel){
 const point=await until('visible actual '+sel,()=>session.evaluate(geometryExpr(sel)));
 for(const type of ['mousePressed','mouseReleased'])await session.send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
}
let mainHwnd='';
async function exactViewport(session,main=false){
 const file=path.join(__dirname,'MatchNativeVisualSize.ps1');let native=null;
 for(let i=0;i<5;i++){
  let row=await session.evaluate(snapshot());const [w,h]=row.viewport;
  if(!Number.isFinite(row.dpr)||row.dpr<.75||row.dpr>2)throw Error('Unexpected native DPI');
  const result=spawnSync('pwsh',['-NoLogo','-NoProfile','-File',file,'-OwnerPid',String(pid),'-PhysicalWidth',String(Math.round(1200*row.dpr)),'-PhysicalHeight',String(Math.round(760*row.dpr)),...(main?['-Main',...(mainHwnd?['-MainHwnd',mainHwnd]:[])]:[])],{encoding:'utf8',timeout:15000});
  if(result.status!==0||result.error)throw Error('Native HWND size proof failed '+result.stderr);
  native=JSON.parse(result.stdout.trim());if(main){if(mainHwnd&&native.owner!==mainHwnd)throw Error('Native main HWND was changed');mainHwnd=native.owner;}delete native.owner;await sleep(250);
  row=await session.evaluate(snapshot());
  if(row.viewport[0]===1200&&row.viewport[1]===760)return native;
  if(w===1200&&h===760)throw Error('Viewport changed after native size');
 }
 throw Error('Exact native 1200x760 client geometry unavailable');
}
async function capture(session,stage,native,records){
 await session.evaluate('(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return true;})()');
 const row=await session.evaluate(snapshot());assert.deepEqual(row.viewport,[1200,760]);assert.equal(row.lang.length>0,true);
 const img=Buffer.from((await session.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true})).data,'base64');
 assert.equal(img.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 const pngSize=[img.readUInt32BE(16),img.readUInt32BE(20)];
 fs.writeFileSync(path.join(out,kind+'-'+stage+'.png'),img,{flag:'wx'});
 records.push({stage,window:pagePath(session.page.url),native,pngSize,...row});
 fs.writeFileSync(path.join(out,kind+'-partial.json'),JSON.stringify({host:kind,stages:records},null,2));
 console.log('CAPTURE actual '+kind+'/'+stage+' viewport='+row.viewport.join('x')+' dpi='+native.dpi+' lang='+row.lang);
}
async function findView(selector){
 return until('actual active '+selector,async()=>{
  for(const page of await pages()){
   const sc=await connect(page);
   try{const ok=await sc.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});return !!el&&document.hasFocus()&&document.visibilityState==='visible'&&!el.closest('[hidden],.hidden')&&el.getBoundingClientRect().width>0&&el.getBoundingClientRect().height>0;})()`);if(ok)return sc;}catch{}
   sc.close();
  }
  return null;
 });
}
(async()=>{
 const mainPage=await until('ordinary signed main renderer',async()=>{const rows=(await pages()).filter(p=>pagePath(p.url)==='main');return rows.length===1?rows[0]:null;});
 const main=await connect(mainPage),records=[];
 try{
  await until('root startup ready',()=>main.evaluate('!!window.DKDSPlugins?.manager&&window.DKDSPlugins.startupState?.().deferredPending===false&&!!document.querySelector("#projectTabs .project-tab.selected")'));
  const native=await exactViewport(main,true);
  await capture(main,'shell',native,records);
  for(const key of ['caption','brand','projectTabs','save','minimize','maximize','close','status','dataCenter','manage'])assert.ok(records[0].controls[key]?.visible,'Missing installed shell anchor '+key);
  await click(main,sels.manage);await until('actual management menu',async()=>{const x=await main.evaluate(snapshot());return x.controls.manageMenu.visible;});
  await capture(main,'manage',native,records);
  await click(main,sels.pluginManager);await until('actual plugin manager',async()=>{const x=await main.evaluate(snapshot());return x.controls.managerList.visible;});
  await capture(main,'plugins',native,records);
  const source=`(async()=>{const id='signed-visual-iv';const call=(name,args)=>DKDSKernel.call(name,args,{source:'view'});if(await call('data.artifacts.get',{id}))throw Error('Nonfresh synthetic project');await call('data.artifacts.upsert',{artifact:DKDSData.createTable({id,name:'Synthetic IV',semanticType:'science.transport.iv',metadata:{synthetic:true},columns:[{id:'vd',name:'Vd',unit:'V',role:'x',values:[-2,-1,0,1,2]},{id:'id',name:'Id',unit:'A',role:'y',values:[-4,-2,0,2,4]}]})});return true;})()`;
  await main.evaluate(source);
  await click(main,sels.dataCenter);
  const data=await findView(sels.dataBody);
  try{
   const n=await exactViewport(data,pagePath(data.page.url)==='main');
   await click(data,sels.artifactSample);
   await until('actual synthetic table',()=>data.evaluate(`(()=>{const name=document.querySelector('#dcActiveName');const table=document.querySelector('#dcTablePreview');return name?.textContent==='Synthetic IV'&&table?.querySelectorAll('tbody tr').length===5;})()`));
   const cells=await data.evaluate(`Array.from(document.querySelectorAll('#dcTablePreview tbody tr')).map(row=>row.innerText.trim().split(/\\s+/))`);
   assert.deepEqual(cells,[['1','-2','-4'],['2','-1','-2'],['3','0','0'],['4','1','2'],['5','2','4']]);
   await click(data,sels.workflow);await until('actual workflow pane',async()=>{const x=await data.evaluate(snapshot());return x.controls.workflowBody.visible;});
   await capture(data,'data-center',n,records);
  }finally{data.close();}
  // Select the same ordinary analysis workspace in both disposable products.
  // Allow the actual host to use its default embedded or detached route.
  await exactViewport(main,true);
  await main.evaluate('DKDSKernel.call("ui.activity.activate",{id:"resonance"},{source:"view"})');
  const workbench=await findView(sels.analysis);
  try{
   const n=await exactViewport(workbench,pagePath(workbench.page.url)==='main');
   await capture(workbench,'workbench',n,records);
   const stored=await main.evaluate('DKDSKernel.call("data.artifacts.get",{id:"signed-visual-iv"},{source:"view"})');
   assert.equal(stored?.rowCount,5);assert.equal(stored?.columns?.[1]?.values?.[4],4);
  }finally{workbench.close();}
  fs.writeFileSync(path.join(out,kind+'.json'),JSON.stringify({host:kind,stages:records},null,2),{flag:'wx'});
  console.log('PASS actual signed '+kind+' measured client screenshot stages '+records.map(x=>x.stage+':'+x.window).join(', '));
 }finally{main.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
