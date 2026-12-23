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
 if(scripts.length!==47||scripts[0]!=='/src/plugin-window/tauri-bootstrap-1.js'||scripts.at(-2)!=='/src/plugin-window/hot-update-owner.js'||scripts.at(-1)!=='/src/plugin-window/runtime.js'||
    !html.includes('<script defer src="./runtime.js"></script>')||links.join('|')!=='/src/core.css|/src/plugin-window/style.css'||
    imports.length!==37||[...css.matchAll(/@import\b/g)].length!==imports.length||
    assets.length!==86||new Set(assets).size!==assets.length)throw Error('Unexpected TOP parser asset contract; review observer allowlist');
 return Object.freeze({scripts,styles:links,imports,assets});
}
function probeSource(plan){
 if(plan.scripts.length!==47||plan.assets.length!==86)throw Error('Unexpected observer plan');
 return `(()=>{
 const paths=${JSON.stringify(plan.assets)},stylePaths=paths.slice(0,2),scriptsDone=[],styles=[null,null],probeStart=Math.round(performance.now());
 let capturing=true;
 const good=v=>Number.isFinite(v)&&v>=0&&v<=120000?Math.round(v):0;
 const bytes=v=>Number.isFinite(v)&&v>=0&&v<=67108864?Math.round(v):0;
 const indexOf=raw=>{try{const u=new URL(raw,location.href);return u.origin===location.origin&&!u.search&&!u.hash?paths.indexOf(u.pathname):-1;}catch{return -1;}};
 document.addEventListener('load',event=>{
   if(!capturing)return;
   const target=event.target;
   if(target?.tagName!=='LINK'||target.rel!=='stylesheet')return;
   const index=indexOf(target.href);
   if(index>=0&&index<2&&stylePaths[index]===paths[index]&&styles[index]===null)styles[index]=good(performance.now());
 },true);
 const complete=index=>{if(!capturing)return;if(!Number.isInteger(index)||index!==scriptsDone.length||index<0||index>=46)throw Error('Unexpected static script order');scriptsDone.push(good(performance.now()));};
 const snapshot=()=>{
   if(!capturing||scriptsDone.length!==46)throw Error('Missing static script completion witness');
   capturing=false;
   const nav=performance.getEntriesByType('navigation')[0]||{};
   const resources=[];let externalHttpEntries=0,otherSameOriginEntries=0;
   for(const p of performance.getEntriesByType('resource')){
     const id=indexOf(p.name);
     if(id<0){
       try{const u=new URL(p.name,location.href);if(/^https?:$/.test(u.protocol)){if(u.origin===location.origin)otherSameOriginEntries++;else externalHttpEntries++;}}catch{}
       continue;
     }
     if(resources.length>=128)throw Error('TOP resource observer limit');
     resources.push([id,good(p.startTime),good(p.fetchStart),good(p.requestStart),good(p.responseStart),good(p.responseEnd),bytes(p.transferSize)]);
   }
   return {probeStart,snapshotAt:good(performance.now()),nav:[good(nav.fetchStart),good(nav.requestStart),good(nav.responseStart),good(nav.responseEnd),good(nav.domInteractive)],
     scripts:scriptsDone.slice(),styles:styles.slice(),resources,assetCount:paths.length,externalHttpEntries,otherSameOriginEntries};
 };
 Object.defineProperty(window,'__DKDSTopPreRuntimeProbe',{value:Object.freeze({complete,snapshot}),configurable:false});
 })();\n`;
}
function patchScript(source,index,plan){
 if(typeof source!=='string'||!Number.isInteger(index)||index<0||index>=46)throw Error('Invalid static script patch');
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
// Data consists only of 86 fixed authored asset ordinals, bounded monotonic
// timestamps and transfer sizes. Zero timing/size can mean unavailable, not cache.
function checkSample(pre,runtimeEntry){
 if(!pre||pre.assetCount!==86||![pre.externalHttpEntries,pre.otherSameOriginEntries].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=1024)||!Number.isSafeInteger(runtimeEntry)||runtimeEntry<0||runtimeEntry>120000||
    !Array.isArray(pre.nav)||pre.nav.length!==5||!Array.isArray(pre.scripts)||pre.scripts.length!==46||
    !Array.isArray(pre.styles)||pre.styles.length!==2||!Array.isArray(pre.resources)||pre.resources.length>128)throw Error('Invalid pre-runtime observer sample');
 if(!Number.isSafeInteger(pre.snapshotAt)||pre.snapshotAt<runtimeEntry||pre.snapshotAt>runtimeEntry+1000)throw Error('Invalid probe overhead');
 const bounded=v=>Number.isSafeInteger(v)&&v>=0&&v<=pre.snapshotAt+3;
 if(!bounded(pre.probeStart)||!pre.nav.every(bounded)||!pre.scripts.every(bounded)||
    !pre.styles.every(v=>v===null||bounded(v))||pre.scripts.some((v,i)=>v<(i?pre.scripts[i-1]:pre.probeStart))||
    pre.resources.some(r=>!Array.isArray(r)||r.length!==7||!Number.isSafeInteger(r[0])||r[0]<0||r[0]>=86||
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
   distinctAssets:new Set(pre.resources.map(r=>r[0])).size,externalHttpEntries:pre.externalHttpEntries,otherSameOriginEntries:pre.otherSameOriginEntries};
}
module.exports={planResources,probeSource,patchScript,instrumentStaged,checkSample,diagnose};
