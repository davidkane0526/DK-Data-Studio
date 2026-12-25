'use strict';
// Repeated same-treatment fresh WebView profiles; no treatment, no prefetch, no OS reboot.
const fs=require('node:fs'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process');
const {diagnose}=require('./tauri-top-preruntime-probe.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const median=values=>{const rows=values.slice().sort((a,b)=>a-b),i=Math.floor(rows.length/2);return rows.length%2?rows[i]:(rows[i-1]+rows[i])/2;};
function workingSet(pid){
 if(!Number.isSafeInteger(pid)||pid<=0)throw Error('Invalid fixture pid');
 const script='$rootPid='+pid+';$ids=@($rootPid);$front=@($rootPid);$webview=0;$readable=0;$roots=0;$flagged=0;$flaggedRoots=0;for($depth=0;$depth -lt 8 -and $front.Count;$depth++){ $next=@();foreach($p in $front){foreach($row in @(Get-CimInstance Win32_Process -Filter ("ParentProcessId="+$p) -ErrorAction SilentlyContinue)){if($null -ne $row -and $ids -notcontains [int]$row.ProcessId){$ids += [int]$row.ProcessId;$next += [int]$row.ProcessId;if($row.Name -ieq "msedgewebview2.exe"){$webview++;if($row.CommandLine){$readable++;$tokens=@($row.CommandLine -split "\\s+" | ForEach-Object {$_.Trim([char]34)});$isRoot=-not ($tokens -match "^--type=");$hasFlag=$tokens -contains "--disable-backgrounding-occluded-windows";if($isRoot){$roots++;if($hasFlag){$flaggedRoots++}};if($hasFlag){$flagged++}}}}}};$front=$next};$sum=0L;$count=0;foreach($p in $ids){$item=Get-Process -Id $p -ErrorAction SilentlyContinue;if($null -ne $item){$sum+=$item.WorkingSet64;$count++}};[pscustomobject]@{bytes=$sum;processes=$count;webview=$webview;readable=$readable;roots=$roots;flagged=$flagged;flaggedRoots=$flaggedRoots}|ConvertTo-Json -Compress';
 const r=spawnSync('pwsh',['-NoProfile','-Command',script],{encoding:'utf8',timeout:10000});
 if(r.status!==0)return null;
 try{const x=JSON.parse(r.stdout);return Number.isSafeInteger(x.bytes)&&x.bytes>=0&&Number.isSafeInteger(x.processes)&&x.processes>=1?x:null;}catch{return null;}
}
const OCCLUSION_ARG='--disable-backgrounding-occluded-windows';
function validateFlagWitness(w,mode){
 if(!w||!['A','B'].includes(mode)||!['webview','readable','roots','flagged','flaggedRoots'].every(k=>Number.isSafeInteger(w[k])&&w[k]>=0&&w[k]<=1024)||
    w.webview===0||w.readable===0||w.roots===0||w.readable>w.webview||w.roots>w.readable||w.flagged>w.readable||w.flaggedRoots>w.roots||w.flaggedRoots>w.flagged||
    (mode==='A'?(w.flagged!==0||w.flaggedRoots!==0):(w.flaggedRoots!==w.roots)))throw Error('WebView2 occlusion argument witness missing or inconsistent');
 return {webview:w.webview,readable:w.readable,roots:w.roots,flagged:w.flagged,flaggedRoots:w.flaggedRoots};
}
const MARKS=Object.freeze(['open-entry','session-begin','session-stored','builder-begin','builder-end','nav-accepted','bootstrap-entry','bootstrap-start','bootstrap-cloned','ready-entry','ready-lock','ready-accepted','ready-window-visible']);
function parseNativeTrace(raw){
 if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>262144)throw Error('Invalid phase trace size');
 const marks={},epochs=new Set();
 for(const row of raw.trim().split(/\r?\n/)){
  if(!row.startsWith('top-probe-'))continue;
  const match=/^top-probe-([a-z-]+)\t([0-9]{1,9})\t([0-9]{1,16})$/.exec(row);
  if(!match||!MARKS.includes(match[1])||Object.hasOwn(marks,match[1]))throw Error('Unexpected or duplicate TOP phase');
  const ms=Number(match[2]),epoch=Number(match[3]);
  if(!Number.isSafeInteger(ms)||ms>180000||!Number.isSafeInteger(epoch)||epoch<1)throw Error('Invalid phase clock');
  marks[match[1]]=ms;epochs.add(epoch);
 }
 if(epochs.size!==1||MARKS.some(k=>!Object.hasOwn(marks,k)))throw Error('Missing TOP phase marks');
 // Navigation is allowed to precede or follow builder return. Bootstrap can
 // also enter before builder return. Do not add overlapping subintervals.
 for(const chain of [
  ['open-entry','session-begin','session-stored','builder-begin','builder-end'],
  ['builder-begin','nav-accepted','bootstrap-entry','bootstrap-start','bootstrap-cloned','ready-entry','ready-lock','ready-accepted','ready-window-visible']
 ])for(let i=1;i<chain.length;i++)if(marks[chain[i]]<marks[chain[i-1]])throw Error('Nonmonotone TOP phase');
 if(marks['ready-accepted']-marks['open-entry']>120000)throw Error('TOP phase duration exceeds bound');
 return Object.freeze(marks);
}
// Main native stages share the Rust process clock. The web-* trace entries
// are document-relative and intentionally excluded from these measurements.
// Native hook fires once Tauri has a response; it does not instrument the
// start of its asset lookup. Keep this distinction explicit.
const IPC_NATIVE_MARKS=['appearance-entry','appearance-auth','appearance-reply','state-entry','state-auth','state-lock','state-query','state-reply','bootstrap-command','ready-command','reconcile-enqueue','reconcile-enter','reconcile-exit','reconcile-enqueued'];
const CHILD_WRY_ROUTES=['appearance','state','bootstrap','ready'];
const WRY_ROUTES=[...CHILD_WRY_ROUTES,'main-chrome','main-mode'];
const WRY_MARKS=WRY_ROUTES.flatMap(k=>['event','prepared','return'].map(p=>'top-wry-'+k+'-'+p));
function parseWryTrace(raw,native,ipc,resource,pre,mainPoll=null,workspaceNative=null,modeFirst=null){
 const marks=Object.fromEntries(WRY_ROUTES.map(k=>[k,{event:[],prepared:[],return:[]}]));
 for(const row of raw.split(/\r?\n/)){
  if(!row.startsWith('top-wry-'))continue;
  const m=/^top-wry-(appearance|state|bootstrap|ready|main-chrome|main-mode)-(event|prepared|return)\t([0-9]{1,9})\t([0-9]{1,16})$/.exec(row);
  if(!m||Number(m[3])>180000)throw Error('Invalid fixed Wry phase mark');
  const ms=Number(m[3]),main=m[1].startsWith('main-');
  if(main?(ms>native['open-entry']):(ms<native['nav-accepted']||ms>native['ready-window-visible']+100))continue;
  const slot=marks[m[1]][m[2]];if(slot.length>=(m[1]==='main-chrome'?64:16))throw Error('Wry phase mark count exceeded');slot.push(ms);
 }
 const rows=[];
 for(const kind of CHILD_WRY_ROUTES){
   const group=marks[kind];for(const k of Object.keys(group))group[k].sort((a,b)=>a-b);
   const phase=ipc.rows.find(x=>x.kind===kind),paired=group.event.length===group.prepared.length&&group.event.every((v,i)=>group.prepared[i]>=v)
       &&group.prepared.every((v,i)=>i+1===group.event.length||v<=group.event[i+1]);
   const pairs=paired?group.event.map((e,i)=>({event:e,prepared:group.prepared[i],prepareMs:group.prepared[i]-e})):[];
   // Wry spans do not carry HTTP method. A preflight and a POST may share
   // an exact URL, so keep all fixed events. Nearest callback before the
   // command entry is an association to inspect, not proof of POST identity.
   const candidate=pairs.filter(p=>Number.isFinite(phase?.nativeEntryMs)&&p.prepared<=phase.nativeEntryMs).at(-1);
   const nativeEventFromDoc=candidate&&Number.isFinite(resource.nativeResourceDocumentMs)?candidate.event-resource.nativeResourceDocumentMs:null;
   const jsFromDoc=Number.isFinite(phase?.jsBeginMs)&&pre.nav[3]>0?phase.jsBeginMs-pre.nav[3]:null;
   rows.push({kind,...group,pairs,nearestPreparedToEntryMs:candidate?phase.nativeEntryMs-candidate.prepared:null,
     nearestPrepareMs:candidate?.prepareMs??null,anchoredJsToEventMs:Number.isFinite(nativeEventFromDoc)&&Number.isFinite(jsFromDoc)?nativeEventFromDoc-jsFromDoc:null});
 }
 const mainRoutes={};
 for(const kind of ['main-chrome','main-mode']){
   const group=marks[kind];for(const k of Object.keys(group))group[k].sort((a,b)=>a-b);
   const paired=group.event.length===group.prepared.length&&group.event.every((v,i)=>group.prepared[i]>=v)
      &&group.prepared.every((v,i)=>i+1===group.event.length||v<=group.event[i+1]);
   mainRoutes[kind]={...group,pairs:paired?group.event.map((e,i)=>({event:e,prepared:group.prepared[i],prepareMs:group.prepared[i]-e})):[]};
 }
 const stateMarks={entry:[],auth:[],reply:[]};
 for(const line of raw.split(/\r?\n/)){
   if(!line.startsWith('top-main-state-'))continue;
   const m=/^top-main-state-(entry|auth|reply)\t([0-9]{1,9})\t([0-9]{1,16})$/.exec(line);
   if(!m||Number(m[2])>180000)throw Error('Invalid fixed main state mark');
   const ms=Number(m[2]);if(ms>native['open-entry'])continue;
   if(stateMarks[m[1]].length>=160)throw Error('Main state trace exceeds bound');stateMarks[m[1]].push(ms);
 }
 const delta=(end,start)=>Number.isFinite(end)&&Number.isFinite(start)&&end>=start?end-start:null;
 const mainPairs=stateMarks.entry.length===stateMarks.auth.length&&stateMarks.entry.length===stateMarks.reply.length?
   stateMarks.entry.map((entry,i)=>({entry,auth:stateMarks.auth[i],reply:stateMarks.reply[i],authMs:delta(stateMarks.auth[i],entry),handlerMs:delta(stateMarks.reply[i],entry)})):[];
 const modePair=mainRoutes['main-mode'].pairs.filter(p=>Number.isFinite(modeFirst)&&p.prepared<=modeFirst).at(-1);
 return {child:rows,main:{routes:mainRoutes,stateMarks,mainPairs,poll:mainPoll,
   rendererStatePollMs:mainPoll?delta(mainPoll.lastStateEnd,mainPoll.firstStateBegin):null,
   rendererFirstStateMs:mainPoll?delta(mainPoll.firstStateEnd,mainPoll.firstStateBegin):null,
   rendererLastStateMs:mainPoll?delta(mainPoll.lastStateEnd,mainPoll.lastStateBegin):null,
   rendererModeMs:mainPoll?delta(mainPoll.modeEnd,mainPoll.modeBegin):null,
   nativeWorkspaceToModeEntryMs:delta(modeFirst,workspaceNative),
   nativeWorkspaceToModeEventMs:modePair?delta(modePair.event,workspaceNative):null,
   modeNearestPrepareMs:modePair?.prepareMs??null,
   modePreparedToEntryMs:modePair?delta(modeFirst,modePair.prepared):null}};
}
const VIS_VALUES={controller:['visible','hidden','unknown'],hwnd:['visible','hidden','unknown'],foreground:['yes','no','unknown'],minimized:['yes','no','unknown']};
function parseVisibilityTrace(raw){
 const state={},times={};let modeFirst=null;
 for(const line of raw.split(/\r?\n/)){
   if(line.startsWith('top-fixture-mode-enter\t')&&modeFirst===null){const m=/^top-fixture-mode-enter\t([0-9]{1,9})\t([0-9]{1,16})$/.exec(line);if(m&&Number(m[1])<=180000)modeFirst=Number(m[1]);}
   if(!line.startsWith('top-vis-'))continue;
   const m=/^top-vis-(controller|hwnd|foreground|minimized)-([a-z]+)\t([0-9]{1,9})\t([0-9]{1,16})$/.exec(line);
   if(!m||!VIS_VALUES[m[1]].includes(m[2])||Object.hasOwn(state,m[1])||Number(m[3])>180000)throw Error('Invalid fixed native visibility witness');
   state[m[1]]=m[2];times[m[1]]=Number(m[3]);
 }
 return {state,times,modeFirst};
}
function parseIpcTrace(raw,native,pre,resource){
 const marks={},counts={},epochs=new Set();
 for(const row of raw.trim().split(/\r?\n/)){
   if(!row.startsWith('top-ipc-'))continue;
   const m=/^top-ipc-([a-z-]+)\t([0-9]{1,9})\t([0-9]{1,16})$/.exec(row);
   if(!m||!IPC_NATIVE_MARKS.includes(m[1])||Number(m[2])>180000)throw Error('Invalid fixed native IPC mark');
   counts[m[1]]=(counts[m[1]]||0)+1;if(!Object.hasOwn(marks,m[1]))marks[m[1]]=Number(m[2]);epochs.add(m[3]);
 }
 if(epochs.size>1)throw Error('Incoherent native IPC trace');
 const delta=(end,start)=>Number.isFinite(end)&&Number.isFinite(start)&&end>=start?end-start:null;
 const chains=[['appearance-entry','appearance-auth','appearance-reply'],['state-entry','state-auth','state-lock','state-query','state-reply'],['reconcile-enqueue','reconcile-enter','reconcile-exit'],['reconcile-enqueue','reconcile-enqueued']];
 for(const chain of chains)for(let i=1;i<chain.length;i++)if(Object.hasOwn(marks,chain[i-1])&&Object.hasOwn(marks,chain[i])&&marks[chain[i]]<marks[chain[i-1]])throw Error('Nonmonotone native IPC trace');
 const pairs=[['appearance',marks['appearance-entry'],marks['appearance-auth'],marks['appearance-reply']],
 ['state',marks['state-entry'],marks['state-auth'],marks['state-reply']],
 ['bootstrap',marks['bootstrap-command'],native['bootstrap-entry'],native['bootstrap-cloned']],
 ['ready',marks['ready-command'],native['ready-entry'],native['ready-accepted']]];
 const docNative=resource.nativeResourceDocumentMs,docBrowser=pre.nav[3],rows=[];
 for(const [i,[kind,entry,auth,reply]] of pairs.entries()){
   const begin=pre.ipcTimes[i*2],end=pre.ipcTimes[i*2+1];
   const timings=pre.ipcResources.filter(row=>row[0]===i);
   const requestStart=timings.find(row=>row[3]>0)?.[3]??null;
   const responseStart=timings.find(row=>row[4]>0)?.[4]??null;
   const nativeFromDocument=delta(entry,docNative),browserFromDocument=delta(begin,docBrowser);
   rows.push({kind,rendererVisibility:pre.ipcVisibility?.[i]??null,jsBeginMs:begin,jsReplyMs:end,jsRoundTripMs:delta(end,begin),requestStartMs:requestStart,responseStartMs:responseStart,
     jsToBrowserRequestMs:delta(requestStart,begin),browserRequestToResponseMs:delta(responseStart,requestStart),
     nativeEntryMs:entry??null,nativeAuthMs:delta(auth,entry),nativeAfterAuthMs:delta(reply,auth),nativeHandlerMs:delta(reply,entry),
     nativeFromDocumentMs:nativeFromDocument,jsFromDocumentMs:browserFromDocument,
     // Approximate only: native response-ready and browser document response-end
     // differ by document handoff latency. NEVER subtract raw clock domains.
     anchoredEntryGapMs:Number.isFinite(nativeFromDocument)&&Number.isFinite(browserFromDocument)?nativeFromDocument-browserFromDocument:null});
 }
 return {rows,counts,marks,reconcileQueueMs:delta(marks['reconcile-enter'],marks['reconcile-enqueue']),
    reconcileWorkMs:delta(marks['reconcile-exit'],marks['reconcile-enter']),reconcileEnqueueReturnMs:delta(marks['reconcile-enqueued'],marks['reconcile-enqueue']),
    stateNativeLockMs:delta(marks['state-lock'],marks['state-auth']),stateNativeWindowQueryMs:delta(marks['state-reply'],marks['state-query'])};
}
function parseResourceTrace(raw,native,pre){
 const marks={},epochs=new Set();
 for(const row of raw.trim().split(/\r?\n/)){
   if(!row.startsWith('top-resource-'))continue;
   const m=/^top-resource-(document|runtime)\t([0-9]{1,9})\t([0-9]{1,16})$/.exec(row);
   if(!m||Object.hasOwn(marks,m[1])||Number(m[2])>180000)throw Error('Invalid native resource response mark');
   marks[m[1]]=Number(m[2]);epochs.add(m[3]);
 }
 if(epochs.size>1||marks.runtime!==undefined&&marks.document!==undefined&&marks.runtime<marks.document)throw Error('Nonmonotone resource response marks');
 const rt=pre.resources.find(r=>r[0]===91);
 const delta=(end,start)=>Number.isFinite(end)&&Number.isFinite(start)&&end>=start?end-start:null;
 return {nativeResourceDocumentMs:marks.document??null,nativeResourceRuntimeMs:marks.runtime??null,
    nativeDocumentFromNavigationMs:delta(marks.document,native['nav-accepted']),
    nativeRuntimeFromDocumentMs:delta(marks.runtime,marks.document),
    browserRuntimeFromDocumentMs:rt&&rt[4]>0&&pre.nav[3]>0?delta(rt[4],pre.nav[3]):null};
}
function parseMainTrace(raw){
 const keys=new Set(['rust-entry','before-tauri-run','host-setup','entry-navigation','custom-frame-shown','fallback-frame-shown','workspace-ready']);
 const marks={};
 for(const row of raw.trim().split(/\r?\n/)){
  const p=row.split('\t');if(!keys.has(p[0]))continue;
  const n=Number(p[1]);if(p.length!==3||!Number.isSafeInteger(n)||n<0||n>180000)throw Error('Invalid main native stage');
  if(!Object.hasOwn(marks,p[0]))marks[p[0]]=n;
 }
 const frame=marks['custom-frame-shown']??marks['fallback-frame-shown']??null;
 const diff=(end,start)=>marks[end]!==undefined&&marks[start]!==undefined&&marks[end]>=marks[start]?marks[end]-marks[start]:null;
 return {mainBeforeRunMs:marks['before-tauri-run']??null,mainHostSetupMs:marks['host-setup']??null,
   mainBeforeRunToHostSetupMs:diff('host-setup','before-tauri-run'),mainEntryNavigationMs:marks['entry-navigation']??null,
   mainHostSetupToNavigationMs:diff('entry-navigation','host-setup'),mainNativeFrameShownMs:frame,
   mainNativeWorkspaceReadyMs:marks['workspace-ready']??null};
}
function derivePhases(value,trace){
 const o=value.owner,c=value.child;
 const n=(end,start)=>trace[end]-trace[start];
 const fields={
  ownerCatalogMs:o.catalogEnd-o.catalogStart,ownerCaptureAllMs:o.captureEnd-o.captureStart,
  ownerSelectedStateMs:o.selectedStateEnd-o.captureEnd,ownerPayloadToIpcMs:o.ipcSend-o.payloadStart,
  ownerBeforeNativeIpcMs:o.ipcSend,ownerOpenReturnMs:value.ownerReturnMs,
  nativeCatalogAndGrantMs:n('session-begin','open-entry'),nativeSessionValidationMs:n('session-stored','session-begin'),
  nativeBuilderMs:n('builder-end','builder-begin'),nativeBuilderToNavigationMs:n('nav-accepted','builder-begin'),
  nativeNavigationToBootstrapMs:n('bootstrap-entry','nav-accepted'),nativeBootstrapLockMs:n('bootstrap-start','bootstrap-entry'),
  nativeBootstrapCloneMs:n('bootstrap-cloned','bootstrap-start'),nativeBootstrapToReadyMs:n('ready-entry','bootstrap-cloned'),
  nativeReadyLockMs:n('ready-lock','ready-entry'),nativeReadyValidationMs:n('ready-accepted','ready-lock'),
  nativeReadyVerifyVisibleMs:n('ready-window-visible','ready-accepted'),nativeOpenToAcceptedReadyMs:n('ready-accepted','open-entry'),
  childNavigationToRuntimeEntryMs:c.runtimeEntryFromNavigationMs,childJsProfileMs:c.jsProfileMs,childReadyIpcMs:c.readyIpcMs,
  childReadyFrameWaitMs:c.readyFrameWaitMs,childRuntimeToReadyFrameMs:c.readyFrameFromRuntimeMs,childBootstrapMs:c.bootstrapMs,
  childDependenciesMs:c.dependencyMs,childScriptsMs:c.scriptMs,childActivateMs:c.activateMs,childProjectRestoreMs:c.projectRestoreMs,
  childActivityOpenMs:c.activityOpenMs,firstOpenReadyFrameMs:value.firstOpenReadyFrameMs,mainWorkspaceMs:value.workspaceMs,mainFirstShownMs:value.firstShownMs
 };
 if(Object.values(fields).some(v=>!Number.isSafeInteger(v)||v<0||v>180000))throw Error('Invalid phase-derived duration');
 return fields;
}
function verifyValue(value,mode){
 if(value?.mode!==mode||!Number.isSafeInteger(value.firstOpenReadyFrameMs)||value.firstOpenReadyFrameMs<=0||
   !value.owner||!value.child||!Number.isSafeInteger(value.ownerReturnMs))throw Error('Missing benchmark sample');
}
// Both variants require exact fixed-ordinal parser plan and full expected
// ResourceTiming witness after bounded settlement. No omitted rows are accepted.
function verifyAggregateDelivery(mode,pre,inlinePair=false){
 const range=(min,max)=>Array.from({length:max-min+1},(_,i)=>min+i);
 if(mode!=='A'&&mode!=='B')throw Error('Invalid treatment mode');
 const expected=inlinePair?(mode==='A'?[91]:[]):mode==='A'?range(0,91):[91],ids=new Set(pre.resources.map(r=>r[0]));
 const missing=expected.filter(id=>!ids.has(id)),extra=[...ids].filter(id=>!expected.includes(id));
 const actualDom=pre.dom,expectedDom=inlinePair?{scriptIds:mode==='A'?[91]:[],linkIds:[],importIds:[],inlineStyles:[0,1]}:mode==='A'?{scriptIds:range(39,91),linkIds:[0,1],importIds:range(2,38),inlineStyles:[]}:
   {scriptIds:[91],linkIds:[],importIds:[],inlineStyles:[0,1]};
 const same=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((x,i)=>x===b[i]);
 const badDom=Object.keys(expectedDom).filter(k=>!same(actualDom[k],expectedDom[k]));
 if(inlinePair&&(actualDom.moduleRuntime!==(mode==='B'?1:0)||actualDom.readyState!==1||actualDom.dclSeen!==false||actualDom.bodyPresent!==true))badDom.push('deferredRuntimeSemantics');
 if(pre.externalHttpEntries!==0||pre.otherSameOriginEntries!==0||!Number.isSafeInteger(pre.nativeAppearanceEntries)||pre.nativeAppearanceEntries<0||pre.nativeAppearanceEntries>4||pre.controlStateReads!==1||pre.unexpectedControlCalls!==0||!Number.isSafeInteger(pre.nativeControlEntries)||pre.nativeControlEntries<0||pre.nativeControlEntries>2*pre.controlStateReads||missing.length||extra.length||badDom.length){
   throw Error('Unexpected control/treatment resource delivery '+JSON.stringify({mode,missing,extra,badDom,
      externalHttpEntries:pre.externalHttpEntries,otherSameOriginEntries:pre.otherSameOriginEntries,nativeAppearanceEntries:pre.nativeAppearanceEntries,nativeControlEntries:pre.nativeControlEntries,controlStateReads:pre.controlStateReads,unexpectedControlCalls:pre.unexpectedControlCalls,latePublishedIds:pre.latePublishedIds}));
 }
}
// Failure paths do not require a complete, monotone successful trace.
// Only fixed known stages and bounded numeric clocks leave the hosted fixture.
const FAILURE_TRACE_MARKS=new Set(['rust-entry','before-tauri-run','tauri-builder-returned','host-setup','entry-navigation','custom-frame-shown','fallback-frame-shown','workspace-ready',
 'web-js-entry','web-builtin-start','web-builtin-end','web-external-start','web-external-end','web-critical-activation-end','web-super-selection-end','web-activation-end','web-snapshot-end','web-project-mounted','web-first-render-start','web-first-render-end','web-workspace-ready',
 'top-resource-document','top-resource-runtime',...Object.entries(VIS_VALUES).flatMap(([k,v])=>v.map(x=>'top-vis-'+k+'-'+x)),...WRY_MARKS,'top-main-state-entry','top-main-state-auth','top-main-state-reply',...MARKS.map(k=>'top-probe-'+k),...IPC_NATIVE_MARKS.map(k=>'top-ipc-'+k),
 'top-fixture-mode-enter','top-fixture-mode-authorized','top-fixture-report-enter','top-fixture-report-validated','top-fixture-report-written',
 'top-fixture-failed-main-wait','top-fixture-failed-mode','top-fixture-failed-open','top-fixture-failed-child','top-fixture-failed-sample','top-fixture-failed-report']);
function partialFailureTrace(raw){
 const accepted=[];let ignored=0,overflow=0;
 for(const line of raw.split(/\r?\n/)){
   if(!line)continue;
   const m=/^([a-z-]+)\t([0-9]{1,9})\t([0-9]{1,16})$/.exec(line);
   if(!m||!FAILURE_TRACE_MARKS.has(m[1])||Number(m[2])>180000){ignored++;continue;}
   if(accepted.length>=256){overflow++;continue;}
   accepted.push([m[1],Number(m[2])]);
 }
 return {accepted,ignored,overflow};
}
function boundedTrace(file){
 let fd;
 try{
   fd=fs.openSync(file,'r');const stat=fs.fstatSync(fd),limit=Math.min(stat.size,65536),buf=Buffer.alloc(limit);
   const n=fs.readSync(fd,buf,0,limit,0);
   return {present:true,bytes:stat.size,truncated:stat.size>limit,...partialFailureTrace(buf.subarray(0,n).toString('utf8'))};
 }catch(e){return {present:false,code:['ENOENT','EACCES','EPERM'].includes(e.code)?e.code:'READ_ERROR'};}
 finally{if(fd!==undefined)fs.closeSync(fd);}
}
function outputFingerprint(buf){
 // Public CI logs must not print arbitrary renderer URLs, paths or payloads.
 // Retain actual bounded stream length and fixed error signatures for triage.
 const s=buf.toString('utf8'),classes=[];
 for(const [id,pattern] of [
   ['panic',/panic(?:ked)? at|thread .* panicked/i],['csp',/Content.Security.Policy|refused to execute|blocked by CSP/i],
   ['ipc',/IPC custom protocol failed|Invalid phase benchmark sample|Native appearance is limited/i],['fetch',/Failed to fetch|ERR_CONNECTION/i],
   ['js-error',/Uncaught|TypeError|ReferenceError|SyntaxError/i],['hot-fixture',/MAIN_HOT_SETUP|MAIN_HOT_LOAD/i],
   ['plugin-window-error',/DKDS plugin-window chrome|插件窗口启动失败/i],['permission',/permission denied|access denied/i]
 ])if(pattern.test(s))classes.push(id);
 return {tailBytes:buf.length,classes,sha256:require('node:crypto').createHash('sha256').update(buf).digest('hex')};
}
function verifyPostPair(mode,value,pre,raw){
 const p=value.mainPoll,mark=raw.split(/\r?\n/).filter(l=>/^top-post-message-treatment\t[0-9]{1,9}\t[0-9]{1,16}$/.test(l)).length;
 if(!p||!Array.isArray(p.negativeChecks)||p.negativeChecks.length!==3||p.negativeChecks.some(x=>x!==true)||
    !Number.isSafeInteger(p.negativeMs)||p.negativeMs<0||p.negativeMs>120000||!Number.isSafeInteger(pre.nativeWorkspaceToReadyMs)||
    pre.wry.main.stateMarks.entry.length<1||!pre.wry.main.poll||pre.ipc.rows.some(row=>row.nativeEntryMs===null||row.nativeAuthMs===null||row.jsRoundTripMs===null))throw Error('Incomplete transport/negative/native witness');
 if(mode==='A'){
   if(mark!==0||p.postStateCount!==0||p.postModeCount!==0||pre.wry.child.some(r=>!r.event.length||!r.prepared.length)||
      !pre.wry.main.routes['main-mode'].event.length||!pre.wry.main.routes['main-chrome'].event.length)throw Error('Control did not use expected native HTTP IPC');
 }else if(mode==='B'){
   if(mark!==1||!Number.isSafeInteger(p.postStateCount)||p.postStateCount<p.stateCalls||p.postStateCount>150||p.postModeCount!==1||
      pre.wry.child.some(r=>r.event.length||r.prepared.length||r.return.length)||pre.wry.main.routes['main-mode'].event.length||
      pre.nativeAppearanceEntries!==0||pre.nativeControlEntries!==0||pre.ipc.rows.some(r=>r.requestStartMs!==null||r.responseStartMs!==null))throw Error('Treatment did not use exact authenticated message-only child routes');
 }else throw Error('Invalid post transport mode');
}
function postPairSummary(rows){
 const byMode={};
 for(const mode of ['A','B']){const a=rows.filter(r=>r.mode===mode);byMode[mode]={wholeReadyMedianMs:median(a.map(r=>r.preRuntime.nativeWorkspaceToReadyMs)),processToReadyMedianMs:median(a.map(r=>r.preRuntime.nativeReadyFromProcessMs)),firstOpenFrameMedianMs:median(a.map(r=>r.phases.firstOpenReadyFrameMs)),mainWorkspaceMedianMs:median(a.map(r=>r.phases.mainWorkspaceMs)),mainHostSetupMedianMs:median(a.map(r=>r.preRuntime.mainHostSetupMs)),bootstrapJsMedianMs:median(a.map(r=>r.preRuntime.ipc.rows.find(v=>v.kind==='bootstrap').jsRoundTripMs))};}
 const pairs=Array.from({length:5},(_,i)=>{const a=rows.find(r=>r.pair===i+1&&r.mode==='A'),b=rows.find(r=>r.pair===i+1&&r.mode==='B');return {pair:i+1,order:i%2===0?'AB':'BA',wholeReadyDifferenceMs:a.preRuntime.nativeWorkspaceToReadyMs-b.preRuntime.nativeWorkspaceToReadyMs,processReadyDifferenceMs:a.preRuntime.nativeReadyFromProcessMs-b.preRuntime.nativeReadyFromProcessMs,hostSetupA:a.preRuntime.mainHostSetupMs,hostSetupB:b.preRuntime.mainHostSetupMs};});
 const diff=pairs.map(r=>r.wholeReadyDifferenceMs);
 return {byMode,pairs,medianWholeReadyDifferenceMs:median(diff),positivePairs:diff.filter(x=>x>0).length,excludingFirstPairMedianMs:median(diff.slice(1)),wallToSampleExcluded:'post-ready negative checks'};
}
function startActualUiClick(pid,traceDir){
 const proc=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(__dirname,'tauri-top-actual-ui-click.ps1'),'-TargetProcessId',String(pid),'-TracePath',path.join(traceDir,'dkds-startup-'+pid+'.tsv')],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 let bytes=0,data='',failed=false;
 proc.on('error',()=>{failed=true;});
 proc.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes<=4096)data+=chunk.toString('utf8');else failed=true;});
 proc.stderr.on('data',()=>{}); // Never publish arbitrary UIA/PowerShell text.
 const done=new Promise(resolve=>{proc.on('close',code=>{if(code!==0)failed=true;let value=null;try{value=JSON.parse(data.trim());}catch{}resolve({failed,value,code});});});
 const failureStage=()=>{try{const v=JSON.parse(data.trim()).failureStage;return ['init','trace-ready','window','foreground','uia','find-tool','click-tool','find-ter','click-ter'].includes(v)?v:null;}catch{return null;}};
 return {proc,done,failed:()=>failed,failureStage};
}
function verifyActualUiClick(value,raw,native,workspaceNative,witness){
 if(value.trustedUiClick!==true||!Number.isSafeInteger(value.menuClicks)||value.menuClicks<0||value.menuClicks>1||
   witness?.failed||witness?.code!==0||witness?.value?.ownerPidVerified!==true||witness?.value?.rootHitVerified!==true)throw Error('Missing actual Windows UI input witness');
 const w=witness.value;
 if(typeof w.focusRequested!=='boolean'||!Number.isSafeInteger(w.terClickUnixMs)||!Number.isSafeInteger(w.menuClickUnixMs)||
   (value.menuClicks===1)!==(w.menuClickUnixMs>0))throw Error('Native click/DOM click route mismatch');
 const rows=raw.split(/\r?\n/).filter(x=>/^workspace-ready\t[0-9]{1,9}\t[0-9]{1,16}$/.test(x));
 if(rows.length!==1||!Number.isSafeInteger(workspaceNative))throw Error('Missing coherent native workspace anchor');
 const [_,ms,epoch]=rows[0].split('\t');if(Number(ms)!==workspaceNative||!Number.isSafeInteger(Number(epoch)))throw Error('Invalid actual UI clock anchor');
 const anchor=Number(epoch),workspaceUnix=anchor+workspaceNative,openUnix=anchor+native['open-entry'],readyUnix=anchor+native['ready-window-visible'];
 const modeEntries=raw.split(/\r?\n/).filter(x=>/^top-fixture-mode-enter\t[0-9]{1,9}\t[0-9]{1,16}$/.test(x));
 if(modeEntries.length!==2||modeEntries.some(x=>Number(x.split('\t')[1])<native['ready-window-visible']))throw Error('Observer mode IPC ran before actual Ready');
 if(w.terClickUnixMs<workspaceUnix-3||w.terClickUnixMs>openUnix+3||w.terClickUnixMs>readyUnix||
   w.menuClickUnixMs>0&&(w.menuClickUnixMs<workspaceUnix-3||w.menuClickUnixMs>w.terClickUnixMs)||
   readyUnix-w.terClickUnixMs>120000)throw Error('Native input/Ready clock not monotone');
 return {workspaceToActualClickMs:w.terClickUnixMs-workspaceUnix,actualClickToNativeOpenMs:openUnix-w.terClickUnixMs,actualClickToNativeReadyMs:readyUnix-w.terClickUnixMs,menuClicks:value.menuClicks,menuToTerMs:w.menuClickUnixMs>0?w.terClickUnixMs-w.menuClickUnixMs:null,focusRequested:w.focusRequested,ownerPidVerified:true,rootHitVerified:true,trustedUiClick:true};
}
function actualUiSummary(rows){
 if(rows.length!==10)throw Error('Incomplete actual UI baseline');
 const fields={inputToReady:r=>r.actualUi.actualClickToNativeReadyMs,workspaceToInput:r=>r.actualUi.workspaceToActualClickMs,workspaceToReady:r=>r.preRuntime.nativeWorkspaceToReadyMs,nativeOpenToReady:r=>r.phases.nativeOpenToAcceptedReadyMs,domClickToFrame:r=>r.phases.firstOpenReadyFrameMs,processToReady:r=>r.preRuntime.nativeReadyFromProcessMs,mainHostSetup:r=>r.preRuntime.mainHostSetupMs};
 const report=items=>Object.fromEntries(Object.entries(fields).map(([k,f])=>{const v=items.map(f);return [k,{median:median(v),range:[Math.min(...v),Math.max(...v)]}];}));
 const diffs=Array.from({length:5},(_,i)=>{const a=rows.find(r=>r.pair===i+1&&r.mode==='A'),b=rows.find(r=>r.pair===i+1&&r.mode==='B');return a.actualUi.actualClickToNativeReadyMs-b.actualUi.actualClickToNativeReadyMs;});
 return {all:report(rows),excludingFirstProcess:report(rows.slice(1)),menuRouteCount:rows.filter(r=>r.actualUi.menuClicks===1).length,focusRequestedCount:rows.filter(r=>r.actualUi.focusRequested).length,pairedInputReadyNoiseMs:diffs,medianAbsolutePairedNoiseMs:median(diffs.map(Math.abs)),note:'Same binary and original transport in every profile; no intervention or claimed improvement.'};
}
async function sample(exe,temp,mode,pair,aggregate=false,inlinePair=false,ipcBaseline=false,occlusionPair=false,wryTrace=false,postPair=false,actualUiClick=false){
 const root=fs.mkdtempSync(path.join(temp,'dkds-top-benchmark-')),home=name=>{const p=path.join(root,name);fs.mkdirSync(p);return p;};
 const traceDir=home('trace');
 const spawnAt=Date.now();
 const proc=spawn(exe,['--diagnose-startup'],{windowsHide:false,
   env:{...process.env,APPDATA:home('roam'),LOCALAPPDATA:home('local'),WEBVIEW2_USER_DATA_FOLDER:home('webview'),
     TEMP:traceDir,TMP:traceDir,DKDS_TOP_BENCH_ROOT:root,DKDS_TOP_BENCH_MODE:mode,
     ...(occlusionPair&&mode==='B'?{WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:OCCLUSION_ARG}:{})},stdio:['ignore','pipe','pipe']});
 const ui=actualUiClick?startActualUiClick(proc.pid,traceDir):null;
 let failure=false,out=Buffer.alloc(0),err=Buffer.alloc(0),stdoutBytes=0,stderrBytes=0;proc.on('error',()=>{failure=true;});
 const tail=(prev,chunk)=>{const b=Buffer.concat([prev,chunk]);return b.subarray(Math.max(0,b.length-8192));};
 proc.stdout.on('data',c=>{stdoutBytes+=c.length;out=tail(out,c);});proc.stderr.on('data',c=>{stderrBytes+=c.length;err=tail(err,c);});
 try{
  let value=null;const until=Date.now()+120000;
  while(Date.now()<until){
   if(failure||ui?.failed()||proc.exitCode!==null||proc.signalCode!==null||fs.existsSync(path.join(root,'failed.flag')))throw Error('Fixture failed');
   try{value=JSON.parse(fs.readFileSync(path.join(root,'sample.json'),'utf8'));break;}catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
   await pause(50);
  }
  const wallToSampleMs=Date.now()-spawnAt;
  verifyValue(value,mode);
  if(!Number.isSafeInteger(proc.pid)||proc.pid<=0)throw Error('Invalid trace PID');
  const rawTrace=fs.readFileSync(path.join(traceDir,'dkds-startup-'+proc.pid+'.tsv'),'utf8');
  const native=parseNativeTrace(rawTrace);
  const mainNativeStartup=parseMainTrace(rawTrace);
  const phases=derivePhases(value,native);
  const resource=parseResourceTrace(rawTrace,native,value.child.preRuntime);
  const ipc=parseIpcTrace(rawTrace,native,value.child.preRuntime,resource);
  const visibility=parseVisibilityTrace(rawTrace);
  const wry=parseWryTrace(rawTrace,native,ipc,resource,value.child.preRuntime,value.mainPoll??null,mainNativeStartup.mainNativeWorkspaceReadyMs,visibility.modeFirst);
  const workspaceNative=mainNativeStartup.mainNativeWorkspaceReadyMs;
  const nativeWorkspaceToReadyMs=Number.isSafeInteger(workspaceNative)&&native['ready-window-visible']>=workspaceNative?native['ready-window-visible']-workspaceNative:null;
  const preRuntime={...diagnose(value.child.preRuntime,phases.childNavigationToRuntimeEntryMs),...mainNativeStartup,...resource,ipc,visibility,wry,nativeWorkspaceToReadyMs,nativeReadyFromProcessMs:native['ready-window-visible'],wallToSampleMs};
  console.log('TOP_PRERUNTIME_SAMPLE '+JSON.stringify({pair,mode,summary:preRuntime,timings:value.child.preRuntime}));
  const actualUi=actualUiClick?verifyActualUiClick(value,rawTrace,native,workspaceNative,await ui.done):null;
  if(actualUiClick)verifyAggregateDelivery('A',value.child.preRuntime,false);
  if(aggregate)verifyAggregateDelivery(mode,value.child.preRuntime,inlinePair);
  if(ipcBaseline){
    verifyAggregateDelivery('B',value.child.preRuntime,true);
    if(preRuntime.nativeResourceRuntimeMs!==null)throw Error('IPC inline baseline unexpectedly requested external runtime');
    if(IPC_NATIVE_MARKS.some(k=>!ipc.counts[k])||ipc.rows.some(row=>row.jsBeginMs===null||row.jsReplyMs===null||row.nativeAuthMs===null||row.nativeHandlerMs===null))throw Error('Incomplete IPC phase witness');
  }
  if(postPair)verifyPostPair(mode,value,preRuntime,rawTrace);
  if(wryTrace&&!postPair&&(wry.child.some(row=>!row.event.length||!row.prepared.length)||!wry.main.poll||!wry.main.routes['main-mode'].event.length||!wry.main.routes['main-mode'].prepared.length||!wry.main.routes['main-chrome'].event.length||!wry.main.stateMarks.entry.length))throw Error('Missing fixed Wry main/child dispatch witness');
  if(inlinePair&&mode==='B'&&preRuntime.nativeResourceRuntimeMs!==null)throw Error('Inline treatment unexpectedly requested native runtime asset');
  const memory=workingSet(proc.pid);
  let flagWitness=null;
  if(occlusionPair){
    console.log('TOP_OCCLUSION_FLAG_WITNESS '+JSON.stringify({mode,pair,webview:memory?.webview??null,readable:memory?.readable??null,roots:memory?.roots??null,flagged:memory?.flagged??null,flaggedRoots:memory?.flaggedRoots??null}));
    flagWitness=validateFlagWitness(memory,mode);
    if(Object.keys(visibility.state).length!==4||nativeWorkspaceToReadyMs===null||ipc.rows.some(row=>row.rendererVisibility===null))throw Error('Incomplete passive visibility or whole-startup timing witness');
  }
  const row={pair,mode,phases,preRuntime,workingSetBytes:memory?.bytes??null,processes:memory?.processes??null,flagWitness,actualUi};
  console.log('TOP_PHASE_SAMPLE '+JSON.stringify(row));
  return row;
 }catch(error){
  console.error('TOP_PHASE_FAILED '+mode+' pair '+pair);
  const trace=Number.isSafeInteger(proc.pid)&&proc.pid>0?boundedTrace(path.join(traceDir,'dkds-startup-'+proc.pid+'.tsv')):{present:false,code:'NO_PID'};
  console.error('TOP_PHASE_FAILURE_DIAGNOSTICS '+JSON.stringify({mode,pair,spawnFailed:failure,exitCode:proc.exitCode,signalPresent:proc.signalCode!==null,
     actualUiFailure:ui?{stage:ui.failureStage(),exitCode:ui.proc.exitCode}:null,
     failedFlag:fs.existsSync(path.join(root,'failed.flag')),sampleExists:fs.existsSync(path.join(root,'sample.json')),
     nativeTrace:trace,stdout:{totalBytes:stdoutBytes,...outputFingerprint(out)},stderr:{totalBytes:stderrBytes,...outputFingerprint(err)}}));throw error;
 }finally{
  if(ui&&ui.proc.exitCode===null)ui.proc.kill();
  if(proc.exitCode===null)spawnSync('taskkill.exe',['/PID',String(proc.pid),'/T','/F'],{timeout:8000,stdio:'ignore'});
  for(let i=0;i<60&&proc.exitCode===null;i++)await pause(100);
  if(proc.exitCode!==null&&path.dirname(root).toLowerCase()===temp.toLowerCase()){
   try{fs.rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}catch(e){if(!['EPERM','EBUSY','ENOTEMPTY'].includes(e.code))throw e;}
  }
 }
}
function summarize(rows){
 if(rows.length!==10)throw Error('Expected five pairs, no treatment');
 const keys=Object.keys(rows[0].phases);
 const phaseMedians=Object.fromEntries(keys.map(k=>[k,median(rows.map(r=>r.phases[k]))]));
 const phaseRanges=Object.fromEntries(keys.map(k=>[k,[Math.min(...rows.map(r=>r.phases[k])),Math.max(...rows.map(r=>r.phases[k]))]]));
 const pairs=[];
 for(let pair=1;pair<=5;pair++){
  const a=rows.filter(r=>r.pair===pair&&r.mode==='A'),b=rows.filter(r=>r.pair===pair&&r.mode==='B');
  if(a.length!==1||b.length!==1)throw Error('Incomplete baseline pair');
  pairs.push(a[0].phases.firstOpenReadyFrameMs-b[0].phases.firstOpenReadyFrameMs);
 }
 const medianFirst=phaseMedians.firstOpenReadyFrameMs;
 const preRuntimeGroups={};
 if(rows.every(r=>r.preRuntime)){
   const names=['runtimeEntryMs','probeSnapshotMs','probeStartMs','documentResponseEndMs','firstBlockingScriptDoneMs','firstBlockingScriptGapMs','coreStyleLoadEventMs','pluginStyleLoadEventMs','coreCssImportLastResponseMs','knownCssLastResponseMs','lastStaticScriptDoneMs','runtimeEntryAfterStaticMs','resourceRows','distinctAssets','externalHttpEntries','otherSameOriginEntries','mainBeforeRunMs','mainHostSetupMs','mainBeforeRunToHostSetupMs','mainEntryNavigationMs','mainHostSetupToNavigationMs','mainNativeFrameShownMs','mainNativeWorkspaceReadyMs'];
   for(const [group,accept] of [['fast',r=>r.preRuntime.runtimeEntryMs<=500],['mid',r=>r.preRuntime.runtimeEntryMs>500&&r.preRuntime.runtimeEntryMs<1000],['slow',r=>r.preRuntime.runtimeEntryMs>=1000]]){
     const selected=rows.filter(accept);
     preRuntimeGroups[group]={count:selected.length,medians:Object.fromEntries(names.map(k=>{
       const values=selected.map(r=>r.preRuntime[k]).filter(Number.isFinite);
       return [k,values.length?median(values):null];
     }))};
   }
 }
 return {profiles:rows.length,phaseMedians,phaseRanges,preRuntimeGroups,pairedFirstOpenDifferencesMs:pairs,
  medianPairedDifferenceMs:median(pairs),medianAbsolutePairedDifferenceMs:median(pairs.map(Math.abs)),
  relativeBaselineNoisePct:medianFirst>0?100*median(pairs.map(Math.abs))/medianFirst:null,
  workingSetMedianBytes:rows.every(r=>Number.isFinite(r.workingSetBytes))?median(rows.map(r=>r.workingSetBytes)):null};
}
async function main(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||![3,4,5].includes(process.argv.length)||process.argv.length===5&&process.argv[4]!=='--inline-runtime-pair')throw Error('Hosted Windows benchmark only');
 const temp=fs.realpathSync(process.env.RUNNER_TEMP),exe=fs.realpathSync(process.argv[2]),build=path.dirname(path.dirname(path.dirname(exe)));
 if(path.dirname(build).toLowerCase()!==temp.toLowerCase()||!/^dkds-top-benchmark-build-[a-f0-9]{32}$/i.test(path.basename(build))||
    path.relative(build,exe).toLowerCase()!==path.join('target','release','dkds-tauri-desktop.exe').toLowerCase())throw Error('Unexpected benchmark binary');
 const occlusionPair=process.argv.length===4&&process.argv[3]==='--occlusion-inline-pair';
 const actualUiClick=process.argv.length===4&&process.argv[3]==='--actual-ui-click';
 const postPair=process.argv.length===4&&process.argv[3]==='--post-message-inline-pair';
 const wryTrace=postPair||process.argv.length===4&&process.argv[3]==='--wry-inline-baseline';
 const ipcBaseline=occlusionPair||wryTrace||process.argv.length===4&&process.argv[3]==='--ipc-inline-baseline';
 if(occlusionPair&&process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS)throw Error('Pre-existing WebView2 additional arguments; refuse mixed treatment');
 const aggregate=process.argv.length>=4&&!ipcBaseline&&!actualUiClick,inlinePair=process.argv.length===5;
 const variant=aggregate?fs.realpathSync(process.argv[3]):exe;
 if(aggregate&&(path.relative(build,variant).toLowerCase()!==path.join('aggregate','release','dkds-tauri-desktop.exe').toLowerCase()||variant===exe))throw Error('Unexpected aggregate binary');
 const rows=[];
 // A is the unaltered phase benchmark; B is identical unless an explicit
 // separately compiled hosted aggregate binary is provided.
 for(let pair=1;pair<=5;pair++){
  for(const mode of pair%2?['A','B']:['B','A'])rows.push(await sample(mode==='A'?exe:variant,temp,mode,pair,aggregate,inlinePair,ipcBaseline,occlusionPair,wryTrace,postPair,actualUiClick));
 }
 console.log('TOP_PHASE_MEDIANS '+JSON.stringify(summarize(rows)));
 if(actualUiClick){console.log('TOP_ACTUAL_UI_RESULTS '+JSON.stringify(actualUiSummary(rows)));console.log('PASS ten fresh actual hosted native user click samples with original product transport, trusted DOM click and native Ready/frame. No production change.');return;}
 if(postPair){console.log('TOP_POST_MESSAGE_RESULTS '+JSON.stringify(postPairSummary(rows)));console.log('PASS five fresh matched authenticated Tauri transport pairs; actual native Ready/frame and post-ready negative checks. No production default.');return;}
 if(occlusionPair){
  const byMode={};
  for(const mode of ['A','B']){const subset=rows.filter(r=>r.mode===mode);byMode[mode]={wholeReadyMedianMs:median(subset.map(r=>r.preRuntime.nativeWorkspaceToReadyMs)),processToReadyMedianMs:median(subset.map(r=>r.preRuntime.nativeReadyFromProcessMs)),wallToSampleMedianMs:median(subset.map(r=>r.preRuntime.wallToSampleMs)),firstOpenFrameMedianMs:median(subset.map(r=>r.phases.firstOpenReadyFrameMs)),bootstrapJsMedianMs:median(subset.map(r=>r.preRuntime.ipc.rows.find(v=>v.kind==='bootstrap').jsRoundTripMs)),controllerVisible:subset.filter(r=>r.preRuntime.visibility.state.controller==='visible').length,foreground:subset.filter(r=>r.preRuntime.visibility.state.foreground==='yes').length};}
  const differences=key=>Array.from({length:5},(_,i)=>rows.find(r=>r.pair===i+1&&r.mode==='A').preRuntime[key]-rows.find(r=>r.pair===i+1&&r.mode==='B').preRuntime[key]);
  const pairedWholeReadyMs=differences('nativeWorkspaceToReadyMs'),pairedWallMs=differences('wallToSampleMs');
  console.log('TOP_OCCLUSION_RESULTS '+JSON.stringify({byMode,pairedWholeReadyMs,pairedWallMs,medianWholeReadyDifferenceMs:median(pairedWholeReadyMs),medianWallDifferenceMs:median(pairedWallMs)}));
  console.log('PASS five fresh paired visibility diagnostics; exact browser argument witness, native Ready/frame and end-to-end times; no production change.');return;
 }
 if(ipcBaseline){
  const med=values=>{const observed=values.filter(Number.isFinite);return observed.length?median(observed):null;};
  const phaseMedians={};
  for(const kind of ['appearance','state','bootstrap','ready']){const values=rows.map(r=>r.preRuntime.ipc.rows.find(x=>x.kind===kind));phaseMedians[kind]=Object.fromEntries(['jsRoundTripMs','jsToBrowserRequestMs','browserRequestToResponseMs','nativeAuthMs','nativeAfterAuthMs','nativeHandlerMs','anchoredEntryGapMs'].map(k=>[k,med(values.map(v=>v[k]))]));}
  console.log('TOP_IPC_PHASE_BASELINE '+JSON.stringify({phaseMedians,reconcileQueueMedianMs:med(rows.map(r=>r.preRuntime.ipc.reconcileQueueMs)),stateWindowQueryMedianMs:med(rows.map(r=>r.preRuntime.ipc.stateNativeWindowQueryMs))}));
  if(wryTrace){const groups={};for(const kind of CHILD_WRY_ROUTES){const values=rows.map(r=>r.preRuntime.wry.child.find(x=>x.kind===kind));groups[kind]=Object.fromEntries(['nearestPreparedToEntryMs','nearestPrepareMs','anchoredJsToEventMs'].map(k=>[k,med(values.map(v=>v[k]))]));}const main=Object.fromEntries(['rendererStatePollMs','rendererFirstStateMs','rendererLastStateMs','rendererModeMs','nativeWorkspaceToModeEntryMs','nativeWorkspaceToModeEventMs','modeNearestPrepareMs','modePreparedToEntryMs'].map(k=>[k,med(rows.map(r=>r.preRuntime.wry.main[k]))]));console.log('TOP_WRY_PHASE_BASELINE '+JSON.stringify({child:groups,main}));}
  console.log(wryTrace?'PASS ten fresh same-treatment inline profiles with exact Wry request/call-handler and native IPC witnesses; no claimed speedup.':'PASS ten fresh same-treatment inline profiles, exact local IPC timing and native handler/auth/reply witnesses; no claimed speedup.');return;
 }
 if(aggregate){
  const byMode={};
  for(const mode of ['A','B']){const subset=rows.filter(r=>r.mode===mode);byMode[mode]={firstOpenReadyFrameMedianMs:median(subset.map(r=>r.phases.firstOpenReadyFrameMs)),runtimeEntryMedianMs:median(subset.map(r=>r.preRuntime.runtimeEntryMs)),slowCount:subset.filter(r=>r.preRuntime.runtimeEntryMs>=1000).length,mainWorkspaceMedianMs:median(subset.map(r=>r.phases.mainWorkspaceMs))};}
  console.log((inlinePair?'TOP_INLINE_RUNTIME_MODE_RESULTS ':'TOP_AGGREGATE_MODE_RESULTS ')+JSON.stringify(byMode));
  console.log(inlinePair?'PASS five paired fresh WebView profiles partial aggregate versus compiled inline deferred runtime; actual native Ready, interactive pre-DCL runtime, visible DOM frame and exact zero static resource witness.':'PASS five paired fresh WebView profiles control versus compiled static aggregate; actual native Ready and visible DOM frame, fixed resource reduction witness.');return;
 }
 console.log('PASS five paired fresh WebView profiles, fixed local pre-runtime resource/script timings, actual native Ready accepted + visible DOM frame witness; baseline variability only (no optimization, no OS reboot, no physical compositor proof).');
}
if(require.main===module)main().catch(err=>{console.error(err.message);process.exitCode=1;});
module.exports={median,parseNativeTrace,parseMainTrace,parseResourceTrace,parseIpcTrace,derivePhases,summarize,verifyAggregateDelivery,partialFailureTrace,outputFingerprint,parseVisibilityTrace,validateFlagWitness,parseWryTrace,verifyPostPair,postPairSummary,verifyActualUiClick,actualUiSummary};
