'use strict';
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Disposable hosted proof only');
const root=path.resolve(__dirname,'../..'),profile=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'pulse34-bundle-'));
app.setPath('userData',profile);app.setPath('sessionData',profile);app.setAppPath(root);
const sentinel=path.join(profile,'raw-fixture.json'),original='{"rows":[-7,0,29],"synthetic":true}';fs.writeFileSync(sentinel,original,{flag:'wx'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(label,fn,ms=45000){const stop=Date.now()+ms;let last;while(Date.now()<stop){try{let a=await fn();if(a)return a;}catch(e){last=e;}await sleep(180);}throw Error(label+' timed out '+String(last||''));}
const evalWC=(wc,code)=>wc.executeJavaScript(code,true);
const fail=e=>{console.error('PULSE34 PRODUCT FAILURE',e);app.exit(1);};
const timeout=setTimeout(()=>fail(Error('Pulse product timeout')),118000);
process.on('unhandledRejection',fail);process.on('uncaughtException',fail);
app.whenReady().then(async()=>{
 const main=await wait('actual main renderer',()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/src/index.html')));
 const wc=main.webContents,id='com.dkds.tools.pulse-sampler';
 await wait('actual Pulse registry',()=>evalWC(wc,'window.DKDSPlugins?.startupState?.().deferredPending===false&&!!window.DKDSPlugins.manager.get("com.dkds.tools.pulse-sampler")?.active'));
 const evidence=await evalWC(wc,`(async()=>{
   const id='com.dkds.tools.pulse-sampler', plugin=DKDSPlugins.manager.get(id),version=plugin.manifest?.version||plugin.version;
   if(version!=='1.9.34')throw Error('Expected exact built-in Pulse source; got '+version);
   const scope=DKDSServices.createScope('hosted.pulse.bundle-proof',{dependencies:[id]});
   const domain=scope.domain.connect(id+'/live');
   const base={voltageMax:4,voltageStep:.5,voltageRead:0,pulseTime:.05,readTime:.05,timeShift:0,ratio:1};
   const saved=()=>JSON.stringify(DKDSPlugins.project.serialize({}, {onlyPlugin:id,strict:true})[id]?.['pulse-sampler-tool']?.channels?.Vd?.segments);
   const legacy=await domain.invoke('generate',{channel:'Vd',parameters:{...base,cycle:4}});
   if(legacy.time.length!==241||!await domain.invoke('addSegment',{channel:'Vd'}))throw Error('Synthetic stored segment fixture missing');
   const before=saved();const rows=[];
   for(const [voltageMax,voltageStep,sign] of [[4,.5,1],[-4,.5,2],[4,-.5,3],[-4,-.5,4],[2,4,5]]){
     const make=cycle=>domain.invoke('generate',{channel:'Vd',parameters:{...base,voltageMax,voltageStep,cycle}});
     const one=await make(1),two=await make(2),three=await make(3),four=await make(4),long=await make(128);
     for(const [c,row] of [[3,three],[4,four],[128,long]]){
       const expect=one.time.length+(c-1)*(two.time.length-one.time.length),duration=one.time.at(-1)+(c-1)*(two.time.at(-1)-one.time.at(-1));
       if(row.typeSign!==sign||row.time.length!==row.voltage.length||row.time.length!==expect||Math.abs(row.time.at(-1)-duration)>1e-7||!row.time.every((v,i)=>Number.isFinite(v)&&(!i||v>=row.time[i-1]))||!row.voltage.every(Number.isFinite))throw Error('Invalid waveform '+sign+'/'+c);
     }
     rows.push([sign,three.time.length,three.time.at(-1),four.time.length,long.time.length]);
   }
   if(JSON.parse(before).length!==1||saved()!==before)throw Error('New preview modified saved synthetic segment');
   // Open the real built-in Pulse workspace through the ordinary activity API.
   // It may be a dedicated owner depending on current shell preference.
   const activation=await DKDSPlugins.activities.set('pulse-sampler-tool');
   if(activation===false)throw Error('Pulse workspace unavailable');
   return {version,rows,activation};
 })()`);
 assert.equal(evidence.version,'1.9.34');assert.deepEqual(evidence.rows,[[1,181,9.05,241,7681],[2,181,9.05,241,7681],[3,183,9.15,243,7683],[4,183,9.15,243,7683],[5,25,1.25,33,1025]]);
 console.log('PASS REAL ORDINARY RENDERER GENERATION',JSON.stringify(evidence));
 const hit=await wait('actual Pulse workspace visible',async()=>{
   for(const win of BrowserWindow.getAllWindows()){
     if(win.isDestroyed()||!win.isVisible())continue;
     const page=await evalWC(win.webContents,`(()=>{const node=document.querySelector('#pulseSamplerToolPage');if(!node)return null;
       const r=node.getBoundingClientRect(),style=getComputedStyle(node);
       return r.width>0&&r.height>0&&style.visibility!=='hidden'&&!node.closest('[hidden],.hidden')&&node.textContent.includes('三路合并波形')?{page:node.id,title:document.title}:null;})()`).catch(()=>null);
     if(page)return {win,page};
   }
   return false;
 });
 // Parameters Prime is deliberately collapsed by default; reveal using the
 // actual ordinary unit's visible button, then observe the Generate surface.
 const button=await evalWC(hit.win.webContents,`(()=>{const visible=n=>n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0&&!n.closest('[hidden],.hidden');
   const list=[...document.querySelectorAll('button')];
   const generate=list.find(b=>visible(b)&&!b.disabled&&['生成预览','Preview','Generate Preview'].includes(b.textContent.trim()));
   if(generate)return true;
   const params=list.filter(b=>visible(b)&&!b.disabled&&[b.textContent.trim(),b.getAttribute('aria-label'),b.getAttribute('title'),b.getAttribute('data-dkds-tooltip')].some(v=>['参数','Parameters'].includes(v)));
   if(params.length!==1)return {params:params.length,buttons:list.filter(visible).map(b=>[b.textContent.trim().slice(0,40),b.getAttribute('aria-label'),b.getAttribute('title')]).slice(0,48)};
   params[0].click();return true;
 })()`);
 if(button!==true)throw Error('Ordinary Pulse Parameters anchor '+JSON.stringify(button));
 await wait('actual Pulse Generate button',()=>evalWC(hit.win.webContents,`(()=>[...document.querySelectorAll('button')].some(b=>['生成预览','Preview','Generate Preview'].includes(b.textContent.trim())&&b.getBoundingClientRect().width>0&&b.getBoundingClientRect().height>0&&!b.disabled))()`));
 assert.equal(fs.readFileSync(sentinel,'utf8'),original);
 console.log('PASS ACTUAL ELECTRON PULSE34 BUNDLE',JSON.stringify(evidence));clearTimeout(timeout);app.exit(0);
}).catch(fail);
require(path.join(root,'desktop','main.js'));
