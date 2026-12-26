'use strict';
// Disposable hosted-only physical product approval and automatic owner path.
const fs=require('node:fs'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process'),readline=require('node:readline'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Hosted Windows fixture only');
const [app,dir,version,digest]=process.argv.slice(2);
if(!/^\d+\.\d+\.\d+$/.test(version)||!/^[a-f0-9]{64}$/.test(digest))throw Error('Expected exact test release identity');
const root=path.resolve(__dirname,'..'),qa=path.join(dir,'native-zip-fixture'),profile=path.join(dir,'webview');
fs.mkdirSync(qa);const sentinel=path.join(qa,'protected-synthetic-data.txt');fs.writeFileSync(sentinel,'original synthetic bytes',{flag:'wx'});
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8').replaceAll('\r\n','\n');
function one(s,a,b){if(s.split(a).length!==2)throw Error('Input witness seam changed: '+a);return s.replace(a,()=>b);}
let helper=read('scripts/tauri-project-follower-native-input.ps1').replaceAll('DKDS Disposable LAN Witness','DKDS Disposable Hot Update Witness');
helper=one(helper,"'VerifyDebugListener')][string]$Action","'VerifyDebugListener','ClickPulseManager')][string]$Action");
helper=one(helper,'  private const int MaxDepth=5,MaxRows=32;',read('scripts/tauri-route-proof-confirm.cs')+'\n'+read('scripts/tauri-pulse-proof-manager.cs')+'\n  private const int MaxDepth=5,MaxRows=32;');
helper=one(helper,'$root=$roots[0]','$root=$roots[0]\n'+read('scripts/tauri-pulse-proof-manager.ps1'));
helper=one(helper,"$deadline=[DateTime]::UtcNow.AddSeconds(10)",read('scripts/tauri-pulse-proof-confirm.ps1')+"\n$deadline=[DateTime]::UtcNow.AddSeconds(10)");
const input=path.join(dir,'input.ps1');fs.writeFileSync(input,helper,{flag:'wx'});
const record=JSON.parse(fs.readFileSync(path.join(dir,'fixture.json'),'utf8')).valid;
const selectorRoot=path.join(dir,'host-selector');fs.mkdirSync(selectorRoot);
const selectorPath=path.join(selectorRoot,'selected.json');
const state={selected:record,pending:{record,ticket:'old-approved',previous_digest:'5c6a4f77b14ec7c1c6ca64d8fba554e5672aa37dd5424368fb4461773a321075'},previous:null};
fs.writeFileSync(selectorPath,JSON.stringify(state),{flag:'wx'});
const selectorBefore=fs.readFileSync(selectorPath);
const env={...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,DKDS_TOP_QA_DIR:qa,DKDS_TOP_QA_PHASE:'signed-bundled-pulse-proof',DKDS_SIGNED_BUNDLED_TOOL_FIXTURE:dir,
 DKDS_TOP_FOCUS_RUNNER:process.env.RUNNER_ENVIRONMENT,DKDS_SIGNED_PULSE_PRODUCT:'1',DKDS_SIGNED_PULSE_REPEAT:'0',DKDS_SIGNED_PULSE_EXPECTED_VERSION:version,DKDS_SIGNED_PULSE_EXPECTED_DIGEST:digest};
const child=spawn(app,[],{cwd:root,env,stdio:['ignore','pipe','pipe']});
const lines=[],waiters=[];let exit=null,spawnError=null;
function line(row){console.log(row);lines.push(row);for(const wake of waiters.splice(0))wake();}
readline.createInterface({input:child.stdout}).on('line',line);readline.createInterface({input:child.stderr}).on('line',line);
child.on('error',err=>{spawnError=err;for(const wake of waiters.splice(0))wake();});
const done=new Promise(resolve=>child.on('close',(code,signal)=>{exit={code,signal};for(const wake of waiters.splice(0))wake();resolve(exit);}));
const realFeed=process.env.DKDS_SIGNED_PULSE_PUBLIC_FEED==='1';
const deadline=Date.now()+(realFeed?280000:180000);
async function find(predicate,within=deadline){for(;;){const row=lines.find(predicate);if(row)return row;if(spawnError)throw spawnError;if(exit)throw Error('Pulse product proof exited early '+JSON.stringify(exit));if(Date.now()>within)throw Error('Pulse product proof witness timeout');await new Promise(resolve=>{const timer=setTimeout(resolve,200);waiters.push(()=>{clearTimeout(timer);resolve();});});}}
function native(action,args=[]){const r=spawnSync('pwsh',['-NoLogo','-NoProfile','-File',input,'-OwnerPid',String(child.pid),'-Action',action,...args],{env,encoding:'utf8',timeout:25000});
 if(r.stdout)process.stdout.write(r.stdout);if(r.stderr)process.stderr.write(r.stderr);if(r.error||r.status!==0)throw Error('Pulse physical input failed: '+action);}
(async()=>{
 try{
  const marker='DKDS_HOT_READY ',ready=await find(row=>row.startsWith(marker)&&JSON.parse(row.slice(marker.length)).stage==='bad');
  const g=JSON.parse(ready.slice(marker.length));assert.ok(g.x>0&&g.x<g.width&&g.y>0&&g.y<g.height);
  native('ClickPulseManager');
  const hit=await find(row=>row==='DKDS_PULSE_DOM bad:trusted-click'||row==='DKDS_PULSE_DOM bad:other-click',Date.now()+15000);
  assert.equal(hit,'DKDS_PULSE_DOM bad:trusted-click');
  const result=await find(row=>row==='DKDS_PULSE_NATIVE check-current'||row==='DKDS_PULSE_NATIVE dialog-requested'||/DKDS_PULSE_NATIVE .+--error$/.test(row),Date.now()+90000);
  assert.equal(result,'DKDS_PULSE_NATIVE check-current');
  await find(row=>row.startsWith('PASS ACTUAL TAURI EMBEDDED PULSE34'));
  assert.equal((await done).code,0);
  assert.deepEqual(fs.readFileSync(selectorPath),selectorBefore,'Historical selector bytes unchanged');
  assert.equal(fs.readFileSync(sentinel,'utf8'),'original synthetic bytes');
  assert.ok(!lines.includes('DKDS_PULSE_NATIVE dialog-requested'));
  console.log('PASS exact historical selector file retained; actual current-version native Check issued no approval.');
 }finally{if(!exit){child.kill();await Promise.race([done,new Promise(resolve=>setTimeout(resolve,5000))]);}}
})().catch(error=>{console.error(error);process.exitCode=1;});
