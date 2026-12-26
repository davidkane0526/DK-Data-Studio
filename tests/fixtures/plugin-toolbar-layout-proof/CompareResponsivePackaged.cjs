'use strict';
// Disposable hosted Windows only. Compare the actual previously signed app
// and the ordinary candidate at the same native client size. No project,
// external plugin, updater, network control, or instrument is operated.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict'),{spawn,spawnSync}=require('node:child_process');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_REPOSITORY!=='davidkane0526/DK-Data-Studio'||!process.env.RUNNER_TEMP)throw Error('Hosted Windows proof only.');
const [prior,candidate,out]=process.argv.slice(2),temp=path.resolve(process.env.RUNNER_TEMP).toLowerCase()+path.sep;
for(const f of [prior,candidate,out])assert(path.isAbsolute(f)&&path.resolve(f).toLowerCase().startsWith(temp),'disposable path required');
assert(fs.existsSync(prior)&&fs.existsSync(candidate));fs.mkdirSync(out,{recursive:false});
const resizeScript=path.join(__dirname,'MatchNativeVisualSize.ps1'),sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(label,fn,ms=45000){let end=Date.now()+ms,last;while(Date.now()<end){try{const ret=await fn();if(ret)return ret}catch(e){last=e}await sleep(180)}throw Error(label+' timed out '+String(last||''));}
async function allocatePort(){const server=net.createServer();await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r)});const q=server.address().port;await new Promise(r=>server.close(r));return q;}
async function connect(port,exit){
 const target=await wait('exact actual Electron main renderer',async()=>{if(exit())throw Error('owner exited');const r=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(1500),redirect:'error'});const candidates=(await r.json()).filter(x=>x.type==='page'&&/^file:\/\/.*\/src\/index\.html(?:$|\?)/.test(x.url));return candidates.length===1?candidates[0]:null;});
 const u=new URL(target.webSocketDebuggerUrl);assert(u.protocol==='ws:'&&['127.0.0.1','localhost'].includes(u.hostname)&&Number(u.port)===port&&u.pathname.startsWith('/devtools/page/'));
 const ws=new WebSocket(u);await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})});
 let seq=0;const pending=new Map();
 ws.addEventListener('message',event=>{const row=JSON.parse(event.data),hold=pending.get(row.id);if(!hold)return;pending.delete(row.id);clearTimeout(hold.timer);row.error?hold.reject(Error(row.error.message)):hold.resolve(row.result)});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timeout'))},10000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))});
 const evalJs=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result?.value};
 return {send,eval:evalJs,close:()=>ws.close()};
}
async function click(c,sel){
 const p=await wait('actual visible ordinary action '+sel,()=>c.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e||e.closest('[hidden],.hidden')||e.disabled)return null;const r=e.getBoundingClientRect();return r.width>1&&r.height>1?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`));
 for(const type of ['mousePressed','mouseReleased'])await c.send('Input.dispatchMouseEvent',{type,...p,button:'left',clickCount:1});
}
function readToolbar(){
 const card=document.querySelector('.plugin-manager-toolbar-card'),filter=card?.querySelector('.plugin-manager-filter-group'),actions=card?.querySelector('.plugin-manager-action-group');
 const r=n=>{if(!n)return null;const x=n.getBoundingClientRect();return {x:x.x,y:x.y,w:x.width,h:x.height};};
 const visible=n=>{const a=r(n),s=getComputedStyle(n);return a&&a.w>1&&a.h>1&&s.display!=='none'&&s.visibility!=='hidden'&&!n.closest('[hidden],.hidden')};
 const controls=[...card.querySelectorAll('input,select,button')].filter(visible),ids=controls.map(n=>n.id);
 const focus=controls.filter(n=>!n.disabled);let keyboard=true;
 for(const n of focus){n.focus({preventScroll:true});if(document.activeElement!==n||n.tabIndex<0)keyboard=false}
 if(document.activeElement?.blur)document.activeElement.blur();
 const box=r(card),rects=controls.map(n=>({id:n.id,rect:r(n),disabled:!!n.disabled})),overlap=[],outside=[];
 for(let i=0;i<rects.length;i++){const a=rects[i].rect;if(a.x<box.x-1||a.x+a.w>box.x+box.w+1||a.y<box.y-1||a.y+a.h>box.y+box.h+1)outside.push(rects[i].id);
 for(let j=i+1;j<rects.length;j++){const b=rects[j].rect;if(Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>1&&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>1)overlap.push([rects[i].id,rects[j].id]);}}
 const buttonRows=[];for(const n of controls.filter(x=>x.tagName==='BUTTON')){const rect=r(n),row=buttonRows.find(a=>Math.abs(a.y-rect.y)<3);if(row)row.ids.push(n.id);else buttonRows.push({y:rect.y,ids:[n.id]});}
 return {version:document.querySelector('.version')?.textContent,viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,layout:getComputedStyle(card).display,card:box,filter:r(filter),actions:r(actions),groupDisplay:actions?getComputedStyle(actions).display:null,ids,rects,overlap,outside,buttonRows,keyboard,scroll:[card.scrollWidth,card.clientWidth]};
}
async function measure(exe,kind,version){
 const profile=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'responsive-'+kind+'-'));const port=await allocatePort();
 const env={...process.env,ELECTRON_ENABLE_LOGGING:'1'};for(const n of ['ELECTRON_RUN_AS_NODE','ELECTRON_NO_ASAR','ELECTRON_OVERRIDE_DIST_PATH'])delete env[n];
 const child=spawn(exe,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--user-data-dir='+profile,'--enable-logging=stderr'],{cwd:path.dirname(exe),env,windowsHide:false,stdio:['ignore','pipe','pipe']});
 let exit=null,logs='';const ended=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>{exit={code,signal};resolve(exit)})});for(const s of [child.stdout,child.stderr])s.on('data',b=>{logs=(logs+b.toString()).slice(-5000)});
 let c=null;
 try{
  c=await connect(port,()=>exit);
  await wait('actual host ordinary plugin registry',()=>c.eval('!!window.DKDSPlugins?.manager&&window.DKDSPlugins.startupState?.().deferredPending===false&&!!document.querySelector("#projectTabs .project-tab.selected")'));
  await c.send('Page.bringToFront');
  await wait('unique exact ordinary renderer visibly focused',()=>c.eval('document.visibilityState==="visible"&&document.hasFocus()&&!document.body.inert'));
  console.log('PASS exact main CDP renderer visible and focused '+kind+' pid='+child.pid);
  let native=null,hwnd='';
  let lastResizeError="";
  for(let i=0;i<12;i++){
   const geom=await c.eval('({viewport:[innerWidth,innerHeight],dpr:devicePixelRatio})');assert(geom.dpr>=.75&&geom.dpr<=2);
   if(!await c.eval('document.hasFocus()&&document.visibilityState==="visible"')){await c.send('Page.bringToFront');await sleep(350);continue;}
   const x=spawnSync('pwsh',['-NoLogo','-NoProfile','-File',resizeScript,'-OwnerPid',String(child.pid),'-PhysicalWidth',String(Math.round(1008*geom.dpr)),'-PhysicalHeight',String(Math.round(704*geom.dpr)),'-Main','-AttestedFocusedMain',...(hwnd?['-MainHwnd',hwnd]:[])],{encoding:'utf8',timeout:15000});
   if(x.status!==0||x.error){lastResizeError=x.stderr||String(x.error);console.warn('Waiting exact native main HWND '+kind+': '+lastResizeError);await sleep(300);continue;}
   native=JSON.parse(x.stdout.trim());if(hwnd&&native.owner!==hwnd)throw Error('Native owner changed');hwnd=native.owner;await sleep(250);
   const v=await c.eval('[innerWidth,innerHeight]');if(v[0]===1008&&v[1]===704)break;
  }
  assert.deepEqual(await c.eval('[innerWidth,innerHeight]'),[1008,704],'Actual native main HWND geometry: '+lastResizeError);
  await click(c,'#manageMenuBtn');await click(c,'#pluginManagerBtn');
  await wait('actual Plugin Manager controls',()=>c.eval("!!document.querySelector('#pluginManagerList .plugin-manager-card')&&!document.querySelector('#pluginManagerPage').classList.contains('hidden')"));
  await c.eval('(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return true;})()');
  const row=await c.eval('('+readToolbar.toString()+')()');assert.equal(row.version,'v'+version);assert.deepEqual(row.viewport,[1008,704]);
  assert(row.ids.includes('pluginManagerInstallBtn')&&row.ids.includes('pluginManagerOpenFolderBtn')&&row.ids.includes('pluginManagerSearch'));
  const screenshot=Buffer.from((await c.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true})).data,'base64');assert.equal(screenshot.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  fs.writeFileSync(path.join(out,kind+'.png'),screenshot,{flag:'wx'});fs.writeFileSync(path.join(out,kind+'.json'),JSON.stringify({...row,native},null,2));
  // Normal empty-project shutdown; no user project is open.
  try{await c.eval('window.electronAPI?.closeCurrentWindow?.()')}catch{}
  const finished=await Promise.race([ended,sleep(15000).then(()=>null)]);assert(finished&&finished.code===0,'ordinary native app must close normally');
  console.log('PASS actual packaged '+kind+' '+JSON.stringify({layout:row.layout,ids:row.ids,rows:row.buttonRows.map(r=>r.ids.length),scroll:row.scroll,viewport:row.viewport,dpi:native.dpi}));
  return row;
 }catch(e){console.error(logs);throw e}finally{c?.close();if(!exit)child.kill();}
}
(async()=>{const old=await measure(prior,'signed-107','3.72.107'),now=await measure(candidate,'ordinary-108','3.72.108');assert.equal(old.layout,'grid');assert.equal(now.layout,'flex');assert.equal(now.groupDisplay,'flex');assert.deepEqual(old.ids,now.ids);assert.equal(now.overlap.length,0);assert.equal(now.outside.length,0);assert(now.scroll[0]<=now.scroll[1]+1&&now.keyboard);assert(now.buttonRows.length===1,'complete desktop action group in matched window');assert(now.card.y>=0&&now.card.x>=0&&now.card.y+now.card.h<=704&&now.card.x+now.card.w<=1008+1,'toolbar outside physical matched client');console.log('PASS signed previous and actual ordinary responsive candidate: same 1008x704 client, same controls; candidate uses dynamic groups without overlap or lost keyboard focus.');})().catch(e=>{console.error(e);process.exitCode=1});
