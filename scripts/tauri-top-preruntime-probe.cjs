'use strict';
// Hosted observer for the exact stamped TOP entry. This adds no links, scripts,
// requests, waits or CSP exceptions. Shared assets retain their original
// URLs; appended marks are inert in the main renderer.
const path=require('node:path');
const ROOT='/src/plugin-window/index.html';
function local(base,raw){
 if(typeof raw!=='string'||!/^[.\/a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(raw)||raw.startsWith('/'))throw Error('Nonlocal TOP resource reference');
 const value=path.posix.normalize(path.posix.join(path.posix.dirname(base),raw));
 if(!/^\/(?:src|sdk)\/[a-zA-Z0-9_./-]+$/.test(value)||value.split('/').includes('..'))throw Error('Unbounded TOP resource reference');
 return value;
}
function planResources(html,css){
 const scripts=[...html.matchAll(/<script\b[^>]*?\bsrc="([^"]+)"[^>]*>/g)].map(m=>local(ROOT,m[1]));
 const links=[...html.matchAll(/<link\b[^>]*?\brel="stylesheet"[^>]*?\bhref="([^"]+)"[^>]*>/g)].map(m=>local(ROOT,m[1]));
 const imports=[...css.matchAll(/@import\s+url\("([^"]+)"\)\s+layer\([^)]*\);/g)].map(m=>local('/src/core.css',m[1]));
 const assets=[...links,...imports,...scripts];
 if(scripts.length!==53||scripts[0]!=='/src/plugin-window/tauri-bootstrap-1.js'||scripts.at(-5)!=='/src/plugin-window/hot-update-owner.js'||scripts.at(-4)!=='/src/plugin-window/hot-update-candidate.js'||scripts.at(-3)!=='/src/plugin-window/artifact-checkpoint-policy.js'||scripts.at(-2)!=='/src/plugin-window/package-loader.js'||scripts.at(-1)!=='/src/plugin-window/runtime.js'||
    !html.includes('<script defer src="./runtime.js"></script>')||links.join('|')!=='/src/core.css|/src/plugin-window/style.css'||
    imports.length!==37||[...css.matchAll(/@import\b/g)].length!==imports.length||
    assets.length!==92||new Set(assets).size!==assets.length)throw Error('Unexpected TOP parser asset contract; review observer allowlist');
 return Object.freeze({scripts,styles:links,imports,assets});
}
function probeSource(plan){
 if(plan.scripts.length!==53||plan.assets.length!==92)throw Error('Unexpected observer plan');
 return `(()=>{
 const paths=${JSON.stringify(plan.assets)},stylePaths=paths.slice(0,2),scriptsDone=[],styles=[null,null],probeStart=Math.round(performance.now());
 let capturing=true,cutoff=0,controlStateReads=0,unexpectedControlCalls=0,dclSeen=false;
 const ipcNames=['appearance','state','bootstrap','ready'],ipcTimes=ipcNames.flatMap(()=>[null,null]),ipcVisibility=ipcNames.map(()=>null);
 const trackIpc=(kind,run)=>{
   const i=ipcNames.indexOf(kind)*2;
   if(i<0||ipcTimes[i]!==null)return run();
   ipcTimes[i]=good(performance.now());
   ipcVisibility[i/2]=[document.visibilityState==='visible'?1:document.visibilityState==='hidden'?0:2,document.hasFocus()?1:0];
   const promise=run();
   const finish=()=>{ipcTimes[i+1]=good(performance.now());};
   void Promise.resolve(promise).then(finish,finish);
   return promise;
 };
 document.addEventListener('DOMContentLoaded',()=>{dclSeen=true;},{once:true});
 performance.setResourceTimingBufferSize?.(512);
 const good=v=>Number.isFinite(v)&&v>=0&&v<=120000?Math.round(v):0;
 const bytes=v=>Number.isFinite(v)&&v>=0&&v<=67108864?Math.round(v):0;
 const indexOf=raw=>{try{const u=new URL(raw,location.href);return u.origin===location.origin&&!u.search&&!u.hash?paths.indexOf(u.pathname):-1;}catch{return -1;}};
 // The packaged Windows native CSP explicitly authorizes Tauri IPC. Only
 // appearance read and the witnessed window-state read are expected before
 // runtime; every other origin/path remains unknown; no request name is logged.
 const isAppearanceIpc=raw=>{try{return new URL(raw,location.href).href==='http://ipc.localhost/appearance_get';}catch{return false;}};
 const isControlIpc=raw=>{try{return new URL(raw,location.href).href==='http://ipc.localhost/activity_window_control';}catch{return false;}};
 const markControl=action=>{if(!capturing)return;if(action==='state')controlStateReads++;else unexpectedControlCalls++;};
 document.addEventListener('load',event=>{
   if(!capturing)return;
   const target=event.target;
   if(target?.tagName!=='LINK'||target.rel!=='stylesheet')return;
   const index=indexOf(target.href);
   if(index>=0&&index<2&&stylePaths[index]===paths[index]&&styles[index]===null)styles[index]=good(performance.now());
 },true);
 const complete=index=>{if(!capturing)return;if(!Number.isInteger(index)||index!==scriptsDone.length||index<0||index>=52)throw Error('Unexpected static script order');scriptsDone.push(good(performance.now()));};
 const domWitness=()=>{
   const scriptIds=Array.from(document.querySelectorAll('script[src]'),s=>indexOf(s.src)).filter(id=>id>=0);
   const links=Array.from(document.querySelectorAll('link[rel="stylesheet"]')).filter(s=>indexOf(s.href)>=0);
   const linkIds=links.map(s=>indexOf(s.href));
   let importIds=[];
   const core=links.find(s=>indexOf(s.href)===0);
   if(core){try{importIds=Array.from(core.sheet.cssRules).filter(r=>r.type===3).map(r=>indexOf(new URL(r.href,core.href).href));}catch{importIds=[];}}
   const inlineStyles=Array.from(document.querySelectorAll('style[data-dkds-fixture-style]'),s=>Number(s.getAttribute('data-dkds-fixture-style')));
   const moduleRuntime=document.querySelectorAll('script[type="module"][data-dkds-fixture-runtime="1"]').length;
   const readyState=['loading','interactive','complete'].indexOf(document.readyState);
   return {scriptIds,linkIds,importIds,inlineStyles,moduleRuntime,readyState,dclSeen,bodyPresent:!!document.body};
 };
 const snapshot=()=>{
   if(!capturing||scriptsDone.length!==52)throw Error('Missing static script completion witness');
   capturing=false;cutoff=performance.now();
   const nav=performance.getEntriesByType('navigation')[0]||{};
   const resources=[];let externalHttpEntries=0,otherSameOriginEntries=0,nativeAppearanceEntries=0,nativeControlEntries=0;
   for(const p of performance.getEntriesByType('resource')){
     const id=indexOf(p.name);
     if(id<0){
       if(isAppearanceIpc(p.name)){nativeAppearanceEntries++;continue;}
       if(isControlIpc(p.name)){nativeControlEntries++;continue;}
       try{const u=new URL(p.name,location.href);if(/^https?:$/.test(u.protocol)){if(u.origin===location.origin)otherSameOriginEntries++;else externalHttpEntries++;}}catch{}
       continue;
     }
     if(resources.length>=128)throw Error('TOP resource observer limit');
     resources.push([id,good(p.startTime),good(p.fetchStart),good(p.requestStart),good(p.responseStart),good(p.responseEnd),bytes(p.transferSize)]);
   }
   const dom=domWitness(),snapshotAt=good(performance.now());
   return {probeStart,snapshotAt,settledAt:snapshotAt,latePublishedIds:[],dom,nav:[good(nav.fetchStart),good(nav.requestStart),good(nav.responseStart),good(nav.responseEnd),good(nav.domInteractive)],
     scripts:scriptsDone.slice(),styles:styles.slice(),resources,assetCount:paths.length,externalHttpEntries,otherSameOriginEntries,nativeAppearanceEntries,nativeControlEntries,controlStateReads,unexpectedControlCalls,ipcTimes:ipcTimes.slice(),ipcVisibility:ipcVisibility.slice(),ipcResources:[]};
 };
 // Resource timing publication can trail script execution. Re-read once at
 // the real visible-frame witness, without sleeping or broadening the cutoff.
 // Later acquisition/activation requests are never included.
 const finalize=pre=>{
   if(capturing||!pre||pre.settledAt!==pre.snapshotAt)throw Error('Invalid timing settlement');
   const resources=pre.resources.slice(),seen=new Set(resources.map(r=>r[0])),latePublishedIds=[];
   let externalHttpEntries=0,otherSameOriginEntries=0,nativeAppearanceEntries=0,nativeControlEntries=0;
   for(const p of performance.getEntriesByType('resource')){
     if(!Number.isFinite(p.startTime)||p.startTime>cutoff)continue;
     const id=indexOf(p.name);
     if(id<0){
       if(isAppearanceIpc(p.name)){nativeAppearanceEntries++;continue;}
       if(isControlIpc(p.name)){nativeControlEntries++;continue;}
       try{const u=new URL(p.name,location.href);if(/^https?:$/.test(u.protocol)){if(u.origin===location.origin)otherSameOriginEntries++;else externalHttpEntries++;}}catch{}
       continue;
     }
     if(seen.has(id)||!Number.isFinite(p.responseEnd)||p.responseEnd<=0||p.responseEnd>cutoff+3)continue;
     if(resources.length>=128)throw Error('TOP resource observer limit');
     resources.push([id,good(p.startTime),good(p.fetchStart),good(p.requestStart),good(p.responseStart),good(p.responseEnd),bytes(p.transferSize)]);
     seen.add(id);latePublishedIds.push(id);
   }
   const ipcResources=[],ipcUrls=['http://ipc.localhost/appearance_get','http://ipc.localhost/activity_window_control','http://ipc.localhost/activity_window_bootstrap','http://ipc.localhost/activity_window_ready'];
   for(const p of performance.getEntriesByType('resource')){
     let id=-1;try{id=ipcUrls.indexOf(new URL(p.name,location.href).href);}catch{}
     if(id<0||ipcTimes[id*2]===null||!Number.isFinite(p.startTime)||p.startTime<ipcTimes[id*2]-2||
        p.startTime>(ipcTimes[id*2+1]??performance.now())+2)continue;
     if(ipcResources.length>=16)throw Error('IPC timing witness limit');
     ipcResources.push([id,good(p.startTime),good(p.fetchStart),good(p.requestStart),good(p.responseStart),good(p.responseEnd)]);
   }
   return {...pre,resources,latePublishedIds,ipcTimes:ipcTimes.slice(),ipcVisibility:ipcVisibility.slice(),ipcResources,settledAt:good(performance.now()),
      externalHttpEntries:Math.max(pre.externalHttpEntries,externalHttpEntries),
      otherSameOriginEntries:Math.max(pre.otherSameOriginEntries,otherSameOriginEntries),
      nativeAppearanceEntries:Math.max(pre.nativeAppearanceEntries,nativeAppearanceEntries),
      nativeControlEntries:Math.max(pre.nativeControlEntries,nativeControlEntries)};
 };
 Object.defineProperty(window,'__DKDSTopPreRuntimeProbe',{value:Object.freeze({complete,snapshot,finalize,markControl,trackIpc}),configurable:false});
 })();\n`;
}
function patchScript(source,index,plan){
 if(typeof source!=='string'||!Number.isInteger(index)||index<0||index>=52)throw Error('Invalid static script patch');
 // Bootstrap is staged from the only inline initial host-kind script.
 // Do not prepend a statement to any shared script's strict-mode prologue.
 if(index===0){
   if(!/^\s*\(\(\)\s*=>\s*\{/.test(source)||!source.includes("root.dataset.dkdsHost='desktop'"))throw Error('Bootstrap marker seam drift');
   source=probeSource(plan)+source;
 }
 return source+"\n;window.__DKDSTopPreRuntimeProbe?.complete("+index+");\n";
}
function instrumentStaged(fs,root){
 const get=p=>path.join(root,p.slice(1));
 const plan=planResources(fs.readFileSync(get(ROOT),'utf8'),fs.readFileSync(get('/src/core.css'),'utf8'));
 for(const [index,file] of plan.scripts.slice(0,-1).entries()){
   const target=get(file);fs.writeFileSync(target,patchScript(fs.readFileSync(target,'utf8'),index,plan),'utf8');
 }
 return plan;
}
// Data consists only of 92 fixed authored asset ordinals, bounded monotonic
// timestamps and transfer sizes. Zero timing/size can mean unavailable, not cache.
function checkSample(pre,runtimeEntry){
 if(!pre||pre.assetCount!==92||![pre.externalHttpEntries,pre.otherSameOriginEntries,pre.nativeAppearanceEntries,pre.nativeControlEntries,pre.controlStateReads,pre.unexpectedControlCalls].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=1024)||!Number.isSafeInteger(runtimeEntry)||runtimeEntry<0||runtimeEntry>120000||
    !Array.isArray(pre.nav)||pre.nav.length!==5||!Array.isArray(pre.scripts)||pre.scripts.length!==52||
    !Array.isArray(pre.styles)||pre.styles.length!==2||!Array.isArray(pre.resources)||pre.resources.length>128||
    !Number.isSafeInteger(pre.settledAt)||pre.settledAt<pre.snapshotAt||pre.settledAt>120000||
    !pre.dom||!Array.isArray(pre.dom.scriptIds)||pre.dom.scriptIds.length>53||!Array.isArray(pre.dom.linkIds)||pre.dom.linkIds.length>2||
    !Array.isArray(pre.dom.importIds)||pre.dom.importIds.length>37||!Array.isArray(pre.dom.inlineStyles)||pre.dom.inlineStyles.length>2||
    !Array.isArray(pre.latePublishedIds)||pre.latePublishedIds.length>92||
    !Array.isArray(pre.ipcTimes)||pre.ipcTimes.length!==8||!Array.isArray(pre.ipcVisibility)||pre.ipcVisibility.length!==4||
    pre.ipcVisibility.some(v=>v!==null&&(!Array.isArray(v)||v.length!==2||!Number.isSafeInteger(v[0])||v[0]<0||v[0]>2||!Number.isSafeInteger(v[1])||v[1]<0||v[1]>1))||!Array.isArray(pre.ipcResources)||pre.ipcResources.length>16||
    !Number.isSafeInteger(pre.dom.moduleRuntime)||pre.dom.moduleRuntime<0||pre.dom.moduleRuntime>1||
    !Number.isSafeInteger(pre.dom.readyState)||pre.dom.readyState<0||pre.dom.readyState>2||typeof pre.dom.dclSeen!=='boolean'||typeof pre.dom.bodyPresent!=='boolean')throw Error('Invalid pre-runtime observer sample');
 if(!Number.isSafeInteger(pre.snapshotAt)||pre.snapshotAt<runtimeEntry||pre.snapshotAt>runtimeEntry+1000)throw Error('Invalid probe overhead');
 const bounded=v=>Number.isSafeInteger(v)&&v>=0&&v<=pre.snapshotAt+3;
 const ipcBound=v=>Number.isSafeInteger(v)&&v>=0&&v<=pre.settledAt+3;
 if(pre.ipcTimes.some((v,i)=>v!==null&&(!ipcBound(v)||(i%2===1&&(pre.ipcTimes[i-1]===null||v<pre.ipcTimes[i-1]))))||
    pre.ipcResources.some(r=>!Array.isArray(r)||r.length!==6||!Number.isSafeInteger(r[0])||r[0]<0||r[0]>3||!r.slice(1).every(ipcBound)))throw Error('Invalid IPC timing witness');
 const ids=(v,min,max)=>v.every(x=>Number.isSafeInteger(x)&&x>=min&&x<=max)&&new Set(v).size===v.length;
 if(!ids(pre.dom.scriptIds,39,91)||!ids(pre.dom.linkIds,0,1)||!ids(pre.dom.importIds,2,38)||!ids(pre.dom.inlineStyles,0,1)||!ids(pre.latePublishedIds,0,91)||pre.latePublishedIds.some(id=>!pre.resources.some(r=>r[0]===id)))throw Error('Invalid fixed resource witness');
 if(!bounded(pre.probeStart)||!pre.nav.every(bounded)||!pre.scripts.every(bounded)||
    !pre.styles.every(v=>v===null||bounded(v))||pre.scripts.some((v,i)=>v<(i?pre.scripts[i-1]:pre.probeStart))||
    pre.resources.some(r=>!Array.isArray(r)||r.length!==7||!Number.isSafeInteger(r[0])||r[0]<0||r[0]>=92||
      !r.slice(1,6).every(bounded)||!Number.isSafeInteger(r[6])||r[6]<0||r[6]>67108864))throw Error('Invalid pre-runtime observer timing');
 return pre;
}
function diagnose(pre,runtimeEntry){
 checkSample(pre,runtimeEntry);
 const gap=pre.scripts.map((end,index)=>({script:index,ms:end-(index?pre.scripts[index-1]:pre.probeStart)})).sort((a,b)=>b.ms-a.ms);
 const timed=pre.resources.filter(r=>r[5]>0&&r[5]>=r[1]);
 const css=timed.filter(r=>r[0]<39).sort((a,b)=>b[5]-a[5]);
 const slow=timed.map(r=>({asset:r[0],ms:r[5]-r[1],endMs:r[5]})).sort((a,b)=>b.ms-a.ms);
 return {runtimeEntryMs:runtimeEntry,probeSnapshotMs:pre.snapshotAt-runtimeEntry,probeStartMs:pre.probeStart,documentResponseEndMs:pre.nav[3]||null,
   firstBlockingScriptDoneMs:pre.scripts[1],firstBlockingScriptGapMs:pre.scripts[1]-pre.scripts[0],
   coreStyleLoadEventMs:pre.styles[0],pluginStyleLoadEventMs:pre.styles[1],
   coreCssImportLastResponseMs:css.find(r=>r[0]>=2)?.[5]??null,knownCssLastResponseMs:css[0]?.[5]??null,
   lastStaticScriptDoneMs:pre.scripts.at(-1),runtimeEntryAfterStaticMs:runtimeEntry-pre.scripts.at(-1),
   maxScriptGaps:gap.slice(0,3),slowAssets:slow.slice(0,5),resourceRows:pre.resources.length,
   distinctAssets:new Set(pre.resources.map(r=>r[0])).size,resourceSettlementMs:pre.settledAt-pre.snapshotAt,latePublishedIds:pre.latePublishedIds,dom:pre.dom,externalHttpEntries:pre.externalHttpEntries,otherSameOriginEntries:pre.otherSameOriginEntries,nativeAppearanceEntries:pre.nativeAppearanceEntries,nativeControlEntries:pre.nativeControlEntries,controlStateReads:pre.controlStateReads,unexpectedControlCalls:pre.unexpectedControlCalls};
}
module.exports={planResources,probeSource,patchScript,instrumentStaged,checkSample,diagnose};
