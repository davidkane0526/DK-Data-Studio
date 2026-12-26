'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawn,spawnSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
assert(process.platform==='win32'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REF==='refs/heads/feat/tauri-owned-memory-native-ui-witness');
assert(!fs.existsSync('C:\\S4200'));
const base=path.join(process.env.RUNNER_TEMP,'dkds-native-owned-memory-'+randomUUID()),profileA=path.join(base,'profile-a'),profileB=path.join(base,'profile-b'),exe=path.resolve('src-tauri/target/release/dkds-tauri-desktop.exe');
fs.mkdirSync(base);fs.mkdirSync(profileA);fs.mkdirSync(profileB);
const all=[];
function start(profile){
 const env={...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,DKDS_MEMORY_REAL_UI_PROOF:'1'};
 for(const key of Object.keys(env))if(/^DKDS_(TOP_QA|FIXTURE|MAIN_HOT_|PRODUCT_E2E_|SIGN.*PROOF)/.test(key)||key==='WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')delete env[key];
 const app=spawn(exe,['--owned-memory-native-proof','--diagnose-startup'],{env,stdio:'ignore',windowsHide:false});
 app.exited=new Promise((resolve,reject)=>{app.once('error',reject);app.once('close',(code,signal)=>resolve({code,signal}));});
 app.profile=profile;all.push(app);return app;
}
function startupWitness(app){
 const file=path.join(require('node:os').tmpdir(),'dkds-startup-'+app.pid+'.tsv');
 const fixed=/^(?:rust-entry|before-tauri-run|tauri-builder-returned|host-setup|entry-navigation|custom-frame-shown|workspace-ready|owned-memory-(?:proof-(?:schedule|not-selected|selected|native-begin|native-done|dom-done|group-done|receipt)|owner-(?:core|frame)|collection-(?:count|row|info|frame-start|frame-end|done|associated-ok|iterator-ok|current-ok|get-frame-ok|root-ok|next-ok|iterator-drop-ok|release-ok)|frame-(?:cast-ok|id-ok|kind-ok)|snapshot-dispatch|sample-(?:owner-start|first-start|attributable|handles|second-owner|second-snapshot)))$/;
 let rows=[];try{rows=fs.readFileSync(file,'utf8').split(/\r?\n/).flatMap(l=>{const v=l.split('\t');return v.length===3&&fixed.test(v[0])&&/^\d+$/.test(v[1])&&/^\d+$/.test(v[2])?[v[0]]:[]});}catch{}
 const code=app.exitCode===null?'running':'0x'+(app.exitCode>>>0).toString(16).padStart(8,'0');
 console.log('WITNESS_STARTUP=exit:'+code+';stages:'+Array.from(new Set(rows)).join(',')+';tail:'+rows.slice(-14).join(','));
}
function receipts(app){
 if(app.exitCode!==null){startupWitness(app);throw Error('Actual memory witness app exited '+(app.exitCode>>>0).toString(16));}
 return fs.readdirSync(base).map(n=>new RegExp('^receipt-'+app.pid+'-(\\d+)\\.json$').exec(n)).filter(Boolean)
   .map(m=>{try{const content=fs.readFileSync(path.join(base,m[0]),'utf8');if(!content.endsWith('\n'))return null;const r=JSON.parse(content);assert.equal(r.hostPid,app.pid);assert.equal(r.schema,1);assert.equal(r.seq,Number(m[1]));return r;}catch(e){if(e instanceof SyntaxError)return null;throw e;}}).filter(Boolean).sort((a,b)=>a.seq-b.seq);
}
function observed(r){
 if(r.unavailable)return false;
 const n=r.native,g=r.group,v=r.view;assert(n&&g&&v);
 assert(Number.isSafeInteger(g.browser)&&g.browser>0);
 assert(n.components?.[0]?.pid===r.hostPid&&n.components[0].type==='host');
 assert(n.components.every(row=>Number.isSafeInteger(row.privateBytes)&&row.privateBytes>0&&Number.isSafeInteger(row.workingSetBytes)&&row.workingSetBytes>0));
 assert.equal(n.processCount,n.components.length);
 for(const key of ['privateBytes','workingSetBytes'])assert.equal(n.memory[key],n.components.reduce((sum,row)=>sum+row[key],0));
 if(n.memoryScope==='host-only'){assert.equal(n.processCount,1);return false;}
 assert.equal(n.memoryScope,'owned-renderers');assert(n.processCount>1);assert(n.memory.peakWorkingSetBytes===undefined);
 const ids=n.components.slice(1).map(x=>x.pid);
 assert(ids.every(id=>g.attributed.includes(id)&&!g.mixed.includes(id)),'Owned native result disagrees with current exact frame group');
 return v.visible===true&&v.label===true&&v.scope==='owned';
}
async function wait(app,accept,{after=-1,timeout=75000}={}){
 const stop=Date.now()+timeout;let lastDiag=0;
 while(Date.now()<stop){
  const rows=receipts(app).filter(r=>r.seq>after);
  for(const r of rows)if(accept(r))return r;
  if(Date.now()>=lastDiag){
   const r=rows.at(-1);console.log('WITNESS_SCOPE='+(r?.unavailable?'unavailable':r?.native?.memoryScope||'waiting')+';view='+(r?.view?.scope||'missing')+';group='+Number(!!r?.group)+';eligible='+(r?.group?.attributed?.length||0)+';mixed='+(r?.group?.mixedRenderers||0));
   lastDiag=Date.now()+8000;
  }
  await new Promise(r=>setTimeout(r,350));
 }
 startupWitness(app);throw Error('Exact actual native/WebView UI witness unavailable');
}
function rendererIds(row){return row.native.components.slice(1).map(x=>x.pid);}
function show(row){console.log('WITNESS_POSITIVE=host+owned-renderers;count='+row.native.processCount+';privateBytes='+row.native.memory.privateBytes+';actualStatus=owned;foreignFrames='+row.group.foreignFrames);}
async function close(app){
 const p=spawnSync('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-Command',"$p=Get-Process -Id "+app.pid+" -ErrorAction Stop;for($i=0;$i -lt 30 -and !$p.HasExited;$i++){[void]$p.CloseMainWindow();if($p.WaitForExit(500)){break}};if(!$p.HasExited){throw 'Expected normal close.'}"],{timeout:22000,encoding:'utf8'});
 assert.equal(p.status,0);assert.equal((await app.exited).code,0);console.log('WITNESS_CLOSE=normal-zero');
}
function readSpans(app){
 const file=path.join(require('node:os').tmpdir(),'dkds-startup-'+app.pid+'.tsv');
 const phases=new Set(['owned-memory-proof-native-begin','owned-memory-proof-native-done','owned-memory-sample-owner-start','owned-memory-sample-second-snapshot','owned-memory-collection-done']);
 const rows=fs.readFileSync(file,'utf8').split(/\r?\n/).flatMap(l=>{
  const c=l.split('\t');return c.length===3&&phases.has(c[0])&&/^\d+$/.test(c[1])&&/^\d+$/.test(c[2])?[[c[0],Number(c[1])]]:[];
 });
 const direct=[],native=[];let partial=null,active=null;
 for(const [phase,t] of rows){
  if(phase==='owned-memory-proof-native-begin'){partial={start:t,owner:[],second:[],collection:[]};direct.push(partial);}
  if(phase==='owned-memory-proof-native-done'&&partial){partial.end=t;partial.ms=t-partial.start;partial=null;}
  if(phase==='owned-memory-sample-owner-start'){active=t;if(partial)partial.owner.push(t);}
  if(phase==='owned-memory-collection-done'&&partial)partial.collection.push(t);
  if(phase==='owned-memory-sample-second-snapshot'){
   if(active!==null)native.push(t-active);active=null;
   if(partial)partial.second.push(t);
  }
 }
 return {direct,native};
}
function stats(list){const a=list.filter(x=>Number.isFinite(x)&&x>=0).sort((x,y)=>x-y);return {n:a.length,min:a[0]??null,median:a[Math.floor((a.length-1)/2)]??null,p95:a[Math.max(0,Math.ceil(a.length*.95)-1)]??null,max:a.at(-1)??null};}
async function measure(profile,index){
 const app=start(profile),first=await wait(app,r=>observed(r)&&r.group.foreignFrames===0);show(first);
 const until=Date.now()+65000;let rows=[];
 while(Date.now()<until){
  rows=receipts(app);
  if(rows.filter(r=>!r.unavailable&&r.native.memoryScope==='owned-renderers').length>=8||rows.some(r=>r.seq===23))break;
  await new Promise(r=>setTimeout(r,350));
 }
 const spans=readSpans(app),eligible=rows.filter(r=>!r.unavailable&&r.native.memoryScope==='owned-renderers');
 const pairs=eligible.map(r=>spans.direct[r.seq]).filter(v=>Number.isFinite(v?.ms)&&v.owner.length===1&&v.second.length===1&&v.owner[0]>=v.start&&v.second[0]>=v.owner[0]&&v.end>=v.second[0]).map(v=>({
  commandMs:v.ms,preSampleMs:v.owner[0]-v.start,toSecondSnapshotMs:v.second[0]-v.owner[0],
  // Remaining time includes second COM membership read, final owner/handle
  // recheck and native command return; do not assert a specific subsystem.
  remainderMs:v.end-v.second[0]}));
 assert(pairs.length>=2,'Insufficient exact paired attributable command captures.');
 console.log('MEMORY_MEASURE_PAIRED='+JSON.stringify({index,rows:rows.length,owned:eligible.length,viewOwned:rows.filter(r=>!r.unavailable&&r.view.scope==='owned').length,
  commandMs:stats(pairs.map(x=>x.commandMs)),preSampleMs:stats(pairs.map(x=>x.preSampleMs)),
  toSecondSnapshotMs:stats(pairs.map(x=>x.toSecondSnapshotMs)),remainderMs:stats(pairs.map(x=>x.remainderMs)),
  allAttributionLowerBoundMs:stats(spans.native),longCalls:pairs.filter(x=>x.commandMs>100)}));
 await close(app);
 return pairs;
}
(async()=>{
 try{
  const a=await measure(profileA,1),b=await measure(profileB,2),all=[...a,...b];
  console.log('MEMORY_REPEAT='+JSON.stringify({sameRunner:true,sampleCount:all.length,commandMs:stats(all.map(x=>x.commandMs)),
   preSampleMs:stats(all.map(x=>x.preSampleMs)),toSecondSnapshotMs:stats(all.map(x=>x.toSecondSnapshotMs)),remainderMs:stats(all.map(x=>x.remainderMs))}));
 }finally{
  for(const app of all)if(app.exitCode===null){app.kill();await Promise.race([app.exited.catch(()=>{}),new Promise(r=>setTimeout(r,3500))]);}
 }
})().catch(e=>{console.error(e.message);process.exitCode=1});
