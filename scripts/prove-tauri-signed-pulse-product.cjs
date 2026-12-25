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
const env={...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,DKDS_TOP_QA_DIR:qa,DKDS_TOP_QA_PHASE:'signed-bundled-pulse-proof',DKDS_SIGNED_BUNDLED_TOOL_FIXTURE:dir,
 DKDS_TOP_FOCUS_RUNNER:process.env.RUNNER_ENVIRONMENT,DKDS_SIGNED_PULSE_PRODUCT:'1',DKDS_SIGNED_PULSE_REPEAT:'0',DKDS_SIGNED_PULSE_EXPECTED_VERSION:version,DKDS_SIGNED_PULSE_EXPECTED_DIGEST:digest};
const realFeed=process.env.DKDS_SIGNED_PULSE_PUBLIC_FEED==='1',selectedCopy=process.env.DKDS_SIGNED_PULSE_SELECTED_COPY==='1';
if(selectedCopy&&!realFeed)throw Error('Selected-copy fixture requires actual public feed');
// Disposable hosted runner only. Seed an exact synthetic sentinel before
// any app copy and compare only the expected fixture text after native copy.
// Nothing is read from the user's clipboard or printed.
function syntheticClipboard(mode){
 const seed="Set-Clipboard -Value 'DKDS disposable signed Pulse copy sentinel'";
 const verify='$expected="#`tRead Voltage (V)`tRead Current (A)`n1`t0`t2`n2`t0`t4"; $actual=[string](Get-Clipboard -Raw -ErrorAction Stop); if($actual.Replace("`r`n","`n") -cne $expected){throw "Synthetic signed Pulse clipboard mismatch"}';
 const p=spawnSync('pwsh',['-NoLogo','-NoProfile','-Command',mode==='seed'?seed:verify],{env,encoding:'utf8',timeout:15000});
 if(p.error||p.status!==0)throw Error('Disposable synthetic clipboard '+mode+' failed');
}
if(realFeed)syntheticClipboard('seed');
const child=spawn(app,[],{cwd:root,env,stdio:['ignore','pipe','pipe']});
const lines=[],waiters=[];let exit=null,spawnError=null;
function line(row){console.log(row);lines.push(row);for(const wake of waiters.splice(0))wake();}
readline.createInterface({input:child.stdout}).on('line',line);readline.createInterface({input:child.stderr}).on('line',line);
child.on('error',err=>{spawnError=err;for(const wake of waiters.splice(0))wake();});
const done=new Promise(resolve=>child.on('close',(code,signal)=>{exit={code,signal};for(const wake of waiters.splice(0))wake();resolve(exit);}));

const deadline=Date.now()+(realFeed?280000:180000);
async function find(predicate,within=deadline){for(;;){const row=lines.find(predicate);if(row)return row;if(spawnError)throw spawnError;if(exit)throw Error('Pulse product proof exited early '+JSON.stringify(exit));if(Date.now()>within)throw Error('Pulse product proof witness timeout');await new Promise(resolve=>{const timer=setTimeout(resolve,200);waiters.push(()=>{clearTimeout(timer);resolve();});});}}
function native(action,args=[]){const r=spawnSync('pwsh',['-NoLogo','-NoProfile','-File',input,'-OwnerPid',String(child.pid),'-Action',action,...args],{env,encoding:'utf8',timeout:25000});
 if(r.stdout)process.stdout.write(r.stdout);if(r.stderr)process.stderr.write(r.stderr);if(r.error||r.status!==0)throw Error('Pulse physical input failed: '+action);}
(async()=>{
 try{
  if(!selectedCopy)for(const stage of ['bad','good']){
   const marker='DKDS_HOT_READY ',line=await find(row=>row.startsWith(marker)&&JSON.parse(row.slice(marker.length)).stage===stage);
   const g=JSON.parse(line.slice(marker.length));
   assert.ok(Number.isFinite(g.x)&&Number.isFinite(g.y)&&g.x>0&&g.x<g.width&&g.y>0&&g.y<g.height,'Actual manager button must have live in-client geometry');
   // The second click must be after real Cancel, not after a staged archive.
   const selector=path.join(dir,'host-selector','selected.json');
   assert.equal(fs.existsSync(selector),false,'No selector before signed approval');
   // Native UIA discovers the exact current accessible Pulse button after
   // foreground and hover settle. DOM CSS geometry is only a readiness witness.
   native('ClickPulseManager');
   const hit=await find(row=>row==='DKDS_PULSE_DOM '+stage+':trusted-click'||row==='DKDS_PULSE_DOM '+stage+':other-click',Date.now()+10000);
   assert.equal(hit,'DKDS_PULSE_DOM '+stage+':trusted-click','Physical click must hit the current signed manager action');
   // Do not search for a dialog until the actual native signed route has
   // accepted the click and requested confirmation; an earlier failure gets
   // an exact bounded diagnostic instead of a misleading UIA timeout.
   const offset=lines.indexOf(line);
   const nativeResult=await find(row=>lines.lastIndexOf(row)>offset&&((row.startsWith('DKDS_PULSE_NATIVE ')&&/dialog-requested$|check-current$|--error$/.test(row))||row==='DKDS_PULSE_DOM '+stage+':ui-failed'||row==='DKDS_PULSE_DOM '+stage+':ui-current'),Date.now()+(realFeed?90000:15000));
   assert.equal(nativeResult,'DKDS_PULSE_NATIVE dialog-requested','Native signed route did not request confirmation');
   native(stage==='bad'?'CancelShare':'ConfirmShare');
  }
  if(selectedCopy)await find(row=>row==='PASS real public signed Pulse selected startup synthetic actual Extract and Copy controls clicked.');
  else await find(row=>row.startsWith('PASS real Pulse manager Check, native Cancel and Update, automatic hidden owner'));
  assert.equal((await done).code,0);
  if(realFeed){
    assert.ok(lines.includes('DKDS_SIGNED_PULSE_CHILD_READY '+version+' '+digest),'Exact selected native child Ready missing');
    assert.ok(lines.includes('DKDS_PULSE_NATIVE synthetic-pulse-clipboard-native-write'),'Actual native clipboard write witness missing');
    syntheticClipboard('verify');console.log('PASS actual signed Pulse Unit copy; exact synthetic Windows clipboard read-back.');
  }
  const state=JSON.parse(fs.readFileSync(path.join(dir,'host-selector','selected.json'),'utf8'));
  assert.equal(state.pending,null);assert.equal(createHash('sha256').update(Buffer.from(state.selected.archive,'base64')).digest('hex'),digest);
  assert.equal(fs.readFileSync(sentinel,'utf8'),'original synthetic bytes');
  console.log(selectedCopy?'PASS verified real selected Pulse startup and native synthetic copy (not a manager update).':'PASS actual Pulse product approval, exact automatic owner selection and protected data.');
 }finally{if(!exit){child.kill();await Promise.race([done,new Promise(resolve=>setTimeout(resolve,5000))]);}}
})().catch(error=>{console.error(error);process.exitCode=1;});
