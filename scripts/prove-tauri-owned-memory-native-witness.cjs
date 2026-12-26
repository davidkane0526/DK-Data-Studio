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
(async()=>{
 try{
  const a=start(profileA),a0=await wait(a,r=>observed(r)&&r.group.foreignFrames===0);show(a0);
  const b=start(profileB),b0=await wait(b,r=>observed(r)&&r.group.foreignFrames===0);show(b0);
  const a1=await wait(a,r=>observed(r)&&r.group.foreignFrames===0,{after:a0.seq});
  assert.notEqual(a1.group.browser,b0.group.browser);
  assert(rendererIds(a1).every(pid=>!rendererIds(b0).includes(pid)));
  console.log('PASS actual independent WebView2 profiles exclude foreign process group and match current status DOM');
  // Same user-data folder, new real app controller. Other live frames are now
  // visible to the runtime group, but cannot authorize private renderer bytes.
  const c=start(profileA),c0=await wait(c,r=>!r.unavailable&&r.group.browser===a1.group.browser&&r.group.foreignFrames>0);
  observed(c0); // validates host-only or any currently attributed subset
  assert(rendererIds(c0).every(pid=>!c0.group.mixed.includes(pid)));
  const a2=await wait(a,r=>!r.unavailable&&r.group.foreignFrames>0,{after:a1.seq});
  observed(a2);
  assert(rendererIds(a2).every(pid=>!rendererIds(c0).includes(pid)));
  console.log('PASS actual shared folder foreign frame roots excluded; sharedRendererRows='+Math.max(c0.group.mixedRenderers,a2.group.mixedRenderers)+';no double count');
  await close(c);await close(b);await close(a);
 }finally{
  for(const app of all)if(app.exitCode===null){app.kill();await Promise.race([app.exited.catch(()=>{}),new Promise(r=>setTimeout(r,3500))]);}
 }
})().catch(e=>{console.error(e.message);process.exitCode=1});
