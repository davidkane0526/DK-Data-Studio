'use strict';
// Hosted-only real unmodified Electron main/runtime. No renderer injection,
// debugger, synthetic UI activation, hardware, user profile or remote peer.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),vm=require('node:vm');
const assert=require('node:assert/strict'),{createHash,randomBytes,randomUUID}=require('node:crypto');
const {spawn,execFile}=require('node:child_process'),{promisify}=require('node:util');
const run=promisify(execFile);
const ROOT=path.resolve(__dirname,'../..'),ID='org.example.generated-approval-proof';
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!['refs/heads/feat/electron-generated-approval-proof','refs/heads/feat/electron-direct-generated-approval-proof'].includes(process.env.GITHUB_REF)||!process.env.RUNNER_TEMP)throw Error('Dedicated hosted Windows only.');
const directGeneratedBaseline=process.env.GITHUB_REF==='refs/heads/feat/electron-direct-generated-approval-proof';
const base=path.join(process.env.RUNNER_TEMP,'dkds-generated-approval-'+randomUUID().replaceAll('-',''));
fs.mkdirSync(base);const profile=path.join(base,'profile');fs.mkdirSync(profile);
const electron=fs.realpathSync(require('electron')),rule='DKDS-generated-proof-'+randomUUID();
const token=randomBytes(32).toString('hex'),sha=b=>createHash('sha256').update(b).digest('hex');
const {normalizePluginPackage}=require('../../desktop/plugin-package');
const {writePluginPackage,readPluginPackageBytes}=require('../../desktop/plugin-package-reader');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function model(version){
 const manifest={id:ID,name:'Generated Approval Proof',version,apiVersion:'1.19.0',entry:'plugin.js',pluginType:'extension',requiresCore:[],scripts:['plugin.js'],styles:[],enabled:true};
 return normalizePluginPackage({schema:1,manifest,files:{'plugin.js':'DKDSPlugins.define('+JSON.stringify(manifest)+',async()=>({}));\n'}});
}
const old=model('1.0.0'),candidate=model('1.0.1'),oldBytes=writePluginPackage(old),candidateBytes=writePluginPackage(candidate);
const oldDigest=sha(oldBytes),newDigest=sha(candidateBytes);
const file=path.join(base,'baseline.dkplugin');fs.writeFileSync(file,oldBytes,{flag:'wx'});
assert.notEqual(oldDigest,newDigest);
const expectedFile=path.join(profile,'plugins',ID+'.dkplugin');
function disk(bytes){
 for(const p of [profile,path.dirname(expectedFile),expectedFile]){
  const st=fs.lstatSync(p);assert(!st.isSymbolicLink()&&fs.realpathSync.native(p).toLowerCase()===path.resolve(p).toLowerCase(),'Unexpected package/profile link');
 }
 const raw=fs.readFileSync(expectedFile);assert(raw.equals(bytes),'Native persisted canonical package differs');
 const parsed=readPluginPackageBytes(raw);return {raw,version:parsed.manifest.version,mtime:fs.statSync(expectedFile).mtimeMs};
}
const safeEnv={...process.env};
for(const name of Object.keys(safeEnv))if(/^DKDS_(TOP_QA|FIXTURE|MAIN_HOT_|PRODUCT_E2E_|SIGN.*PROOF|RESOURCE_WINDOWS_PROOF|GENERATED_PROOF_TOKEN)/.test(name)||['ELECTRON_RUN_AS_NODE','ELECTRON_NO_ASAR','ELECTRON_OVERRIDE_DIST_PATH','NODE_OPTIONS'].includes(name))delete safeEnv[name];
// Match exact Core ai-presence.js idle and fade plus 250ms scheduling margin.
const MCP_VISUAL_IDLE_MS=20000+700+250;
let lastMcpResponseAt=0;
async function waitForMcpVisualIdle(){
 if(!lastMcpResponseAt)return;
 const remaining=Math.max(0,MCP_VISUAL_IDLE_MS-(Date.now()-lastMcpResponseAt));
 if(remaining>0)await delay(remaining);
 console.log('GENERATED_MCP_VISUAL_IDLE=source-idle-plus-fade');
}

let child=null,ended=null,exit=null,firewall=false,mcpStarted=false,pickerExpected=false,seq=0;
async function powershellCommand(code,env={}){
 try{const result=await run('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-Command',code],{timeout:30000,maxBuffer:65536,env:{...safeEnv,...env}});return result.stdout.trim();}
 catch{throw Error('Exact hosted firewall/listener command failed.');}
}
const fwEnv={DKDS_GEN_RULE:rule,DKDS_GEN_EXE:electron};
async function isolate(){
 assert.equal(await powershellCommand("if(@(Get-NetTCPConnection -State Listen -LocalPort 8766 -ErrorAction SilentlyContinue).Count){throw 'Occupied'}; if(@(Get-NetFirewallProfile | Where-Object {!$_.Enabled}).Count){throw 'Disabled firewall'}; 'ready'"),'ready');
 firewall=true;
 const out=await powershellCommand("$r=New-NetFirewallRule -Name $env:DKDS_GEN_RULE -DisplayName $env:DKDS_GEN_RULE -Enabled True -Direction Inbound -Action Block -Profile Any -Program $env:DKDS_GEN_EXE -Protocol TCP -LocalPort 8766 -RemoteAddress @('0.0.0.0-126.255.255.255','128.0.0.0-255.255.255.255'); $r=Get-NetFirewallRule -PolicyStore ActiveStore -Name $env:DKDS_GEN_RULE;if($r.Action -ne 'Block' -or $r.Direction -ne 'Inbound' -or $r.Enabled -ne 'True'){throw 'Rule mismatch'}; $af=$r|Get-NetFirewallAddressFilter;$pf=$r|Get-NetFirewallPortFilter;$app=$r|Get-NetFirewallApplicationFilter;if(@($af.RemoteAddress).Count -ne 2 -or $af.RemoteAddress -cnotcontains '0.0.0.0-126.255.255.255' -or $af.RemoteAddress -cnotcontains '128.0.0.0-255.255.255.255' -or $pf.LocalPort -ne '8766' -or $app.Program -ine $env:DKDS_GEN_EXE){throw 'Rule filter mismatch'}; 'blocked'",fwEnv);
 assert.equal(out,'blocked');
 console.log('GENERATED_MCP_ISOLATION=nonloopback-inbound-blocked');
}
async function verifyListener(){
 assert.equal(await powershellCommand("$ls=@(Get-NetTCPConnection -State Listen -LocalPort 8766 -ErrorAction SilentlyContinue); if($ls.Count -ne 1 -or $ls[0].OwningProcess -ne [int]$env:DKDS_GEN_PID -or $ls[0].LocalAddress -cnotin @('127.0.0.1','0.0.0.0')){throw 'Listener owner mismatch'}; 'owned'",{DKDS_GEN_PID:String(child.pid)}),'owned');
}
async function noListener(){return (await powershellCommand("if(@(Get-NetTCPConnection -State Listen -LocalPort 8766 -ErrorAction SilentlyContinue).Count){'running'}else{'stopped'}"))==='stopped';}
// Log only the closed fixture protocol, never arbitrary stderr, UI text or token.
function nativeReceipts(action,stdout){
 const phases='setup-assembly|setup-csharp|setup-owner|setup-root|dispatch|manage-menu|settings-menu|settings-ready|settings-stopped|token-field|token-pattern|remote-field|token-value|start-click|stop-ready|settings-close|stop-click|window-close|manual-manager|manual-picker|manual-confirm|generated-review|no-generated|settings-hidden|manual-manager-overlay|manual-manage-trigger|manual-manager-item|manual-install-cta|mcp-visual-idle|manual-picker-root|manual-picker-file-edit|manual-picker-value|manual-picker-open|manual-picker-cancel|manual-picker-cancel-await|unknown',facts='owner=[01],root=[01],candidate=[01],geometry=[01],refreshed=[01],stable=[01],pointOwned=[01],runtimeMatch=[01],hit=[01],clicked=[01],presenceVisible=[01],settings=[01],statusStopped=[01],statusError=[01],fieldId=[01],fieldName=[01],maskedEdit=[01],fieldEnabled=[01],pattern=[01],readOnly=[01],remote=[01],remotePattern=[01],remoteBlank=[01],valueSet=[01],start=[01],stop=[01],close=[01],overlayVisible=[01],managerVisible=[01],menuVisible=[01],idMatch=[01]';
 const diagnostic=new RegExp('^GENERATED_NATIVE_DIAGNOSTIC='+action+':phase=('+phases+'):'+facts+'$');
 const failure=new RegExp('^GENERATED_NATIVE_INPUT='+action+':failed:phase=('+phases+'):kind=(uia-stale|csharp|method-invocation|invalid-operation|argument|runtime|other):line=\\d{1,5}$');
 const picker=/^(GENERATED_PICKER_DIAGNOSTIC=)(PickBaseline|CancelPicker):samePid=[012],sameDialog=[012],parented=[012],parentedDialog=[012],exactTitle=[012],openTitle=[012],exactParentTitle=[012],foreignParented=[012],expected=[012],foregroundExpected=[012],ownerDisabled=[01],editSeen=[012],editLabel=[012],editKnownId=[012],editNested=[012],editCandidate=[012],openCandidate=[012],cancelCandidate=[012]$/;
 const begin='GENERATED_NATIVE_INPUT='+action+':begin',pass='GENERATED_NATIVE_INPUT='+action+':pass';
 return String(stdout||'').trim().split(/\r?\n/).filter(line=>line===begin||line===pass||diagnostic.test(line)||failure.test(line)||(picker.test(line)&&line.startsWith('GENERATED_PICKER_DIAGNOSTIC='+action+':')));
}
async function native(action,args=[]){
 assert(child&&child.pid&&exit===null,'Exact native owner not alive');
 const expectedEnv={...safeEnv,...(action==='StartMcp'?{DKDS_GENERATED_PROOF_TOKEN:token}:{})};
 let result;
 try{
  result=await run('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(__dirname,'electron-generated-approval-native.ps1'),'-OwnerPid',String(child.pid),'-Action',action ,...args],{env:expectedEnv,timeout:90000,maxBuffer:65536});
 }catch(error){
  for(const line of nativeReceipts(action,error.stdout))console.log(line);
  throw Error('Exact native input failed: '+action);
 }
 const lines=nativeReceipts(action,result.stdout);
 for(const line of lines)console.log(line);
 const pickerLines=lines.filter(line=>line.startsWith('GENERATED_PICKER_DIAGNOSTIC='));
 assert.equal(pickerLines.length,['PickBaseline','CancelPicker'].includes(action)?1:0,'Missing exact closed picker receipt');
 const core=lines.filter(line=>!line.startsWith('GENERATED_PICKER_DIAGNOSTIC='));
 assert.equal(core.length,3,'Missing closed native input receipt');
 assert.equal(core[0],'GENERATED_NATIVE_INPUT='+action+':begin');
 assert(core[1].startsWith('GENERATED_NATIVE_DIAGNOSTIC='+action+':phase='));
 assert.equal(core[2],'GENERATED_NATIVE_INPUT='+action+':pass');
}
async function wait(label,probe,timeout=40000){
 const until=Date.now()+timeout;do{if(exit!==null)throw Error('Exact product exited during '+label);try{const value=await probe();if(value)return value;}catch{}await delay(250);}while(Date.now()<until);throw Error(label+' timed out.');
}
async function rpc(method,params={},secret=token){
 const id=++seq;
 const response=await fetch('http://127.0.0.1:8766/mcp',{method:'POST',headers:{'content-type':'application/json','x-dkds-token':secret,'mcp-protocol-version':'2025-06-18'},body:JSON.stringify({jsonrpc:'2.0',id,method,params}),signal:AbortSignal.timeout(115000)});
 if(secret!==token){assert.equal(response.status,401);return null;}
 assert.equal(response.status,200,'MCP HTTP failed');const row=await response.json();
 assert.equal(row.jsonrpc,'2.0');assert.equal(row.id,id);assert(!row.error,'MCP RPC failed');if(method==='tools/call')lastMcpResponseAt=Date.now();return row.result;
}
async function tool(id,args={}){
 const row=await rpc('tools/call',{name:'kernel_call',arguments:{tool:id,args}});
 assert.equal(row.isError,false,'MCP kernel tool rejected: '+id);
 return row.structuredContent;
}
async function listPlugin(version){
 const rows=await tool('plugin.list');const matches=rows.filter(row=>row.id===ID);
 return matches.length===1&&matches[0].version===version&&matches[0].active===true;
}
function synthetic(){
 // Pure model factory used in the external harness only; no app eval or IPC.
 const window={};vm.runInNewContext(fs.readFileSync(path.join(ROOT,'src/core/data/model.js'),'utf8'),{window,structuredClone,console});
 const art=window.DKDSData;
 const input=art.createTable({id:'generated-proof-raw',name:'Disposable raw witness',semanticType:'science.transport.iv',metadata:{importedSource:true},rowIds:['r1','r2'],columns:[{id:'raw-v',key:'Vd',role:'x',dtype:'float64',unit:'V',values:[-0.75,1.25]},{id:'raw-i',key:'Id',role:'y',dtype:'float64',unit:'A',values:[-1e-7,2e-7]}]});
 const derived=art.createTable({id:'generated-proof-derived',name:'Disposable derived witness',lineage:{parents:[input.id],relation:'transform'},rowIds:['d1','d2'],columns:[{id:'d-v',key:'value',dtype:'float64',values:[-3,7]}]});
 return [input,derived];
}
let snapshots;
async function seed(){
 const artifacts=synthetic();const ids=artifacts.map(x=>x.id);
 for(const artifact of artifacts)await tool('data.artifacts.upsert',{artifact,label:'Disposable hosted proof seed'});
 snapshots=await Promise.all(ids.map(id=>tool('data.artifacts.get',{id})));
 assert.deepEqual(snapshots.map(x=>x.id),ids);assert.deepEqual(snapshots[0].columns.map(c=>c.values),[[-.75,1.25],[-1e-7,2e-7]]);
 assert(snapshots[1].lineage.parents.includes(ids[0]),'Synthetic lineage absent');return ids;
}
async function preserved(ids){
 const now=await Promise.all(ids.map(id=>tool('data.artifacts.get',{id})));
 assert.deepEqual(now,snapshots,'Synthetic previous data or lineage changed');
}
async function review(action,pkg=candidate,digest=newDigest,reviewVersion='1.0.1'){
 const request=tool('plugin.package.install',{package:pkg});request.catch(()=>{});
 const input=native(action,['-Digest',digest,'-ReviewVersion',reviewVersion]);input.catch(()=>{});
 const [result]=await Promise.all([request,input]);
 await native('NoGenerated');return result;
}
async function main(){
 await isolate();
 child=spawn(electron,[ROOT,'--user-data-dir='+profile],{cwd:ROOT,env:safeEnv,stdio:'ignore',windowsHide:false});
 ended=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>{exit={code,signal};resolve(exit);});});ended.catch(()=>{});
 try{
  await native('StartMcp');mcpStarted=true;
  await wait('authenticated ordinary MCP',async()=>{const v=await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'hosted-generated-approval-proof',version:'1.0.0'}});return v?.protocolVersion==='2025-06-18';});
  await verifyListener();await rpc('ping',{},'0'.repeat(64));
  const tools=await rpc('tools/list');assert(tools.tools.some(t=>t.name==='kernel_call'));assert(tools.tools.some(t=>String(t.description).includes('kernel id: plugin.package.install')));
  const ids=await seed();
  if(directGeneratedBaseline){
   // Direct generated route proof: initial install also gets one exact native review.
   assert(!fs.existsSync(expectedFile),'Disposable baseline already installed');
   assert(!(await listPlugin('1.0.0')),'Unexpected existing baseline');
   const initial=await review('AcceptGenerated',old,oldDigest,'1.0.0');
   assert.equal(initial?.id,ID);assert.equal(initial?.version,'1.0.0');
   assert(await listPlugin('1.0.0'));assert.equal(disk(oldBytes).version,'1.0.0');await preserved(ids);
   console.log('GENERATED_BASELINE=one-parented-framework-review-canonical-zip-and-data-preserved');
  }else{
   // Actual manual local picker and existing framework review establish old bytes.
   await waitForMcpVisualIdle();await native('OpenManager');pickerExpected=true;await native('PickBaseline',['-PackagePath',file,'-Digest',oldDigest]);pickerExpected=false;await native('ConfirmBaseline');
  }
  await wait('baseline active',()=>listPlugin('1.0.0'));await native('NoGenerated');
  const before=disk(oldBytes);assert.equal(before.version,'1.0.0');await preserved(ids);
  await tool('plugin.package.validate',{package:candidate});
  const declined=await review('CancelGenerated');assert.equal(declined,null,'Native cancellation must return no installed package');
  assert(await listPlugin('1.0.0'));const canceled=disk(oldBytes);assert.equal(canceled.mtime,before.mtime);await preserved(ids);
  console.log('GENERATED_CANCEL=one-parented-framework-review-old-bytes-and-data-unchanged');
  const installed=await review('AcceptGenerated');
  assert.equal(installed?.id,ID);assert.equal(installed?.version,'1.0.1');
  assert(await listPlugin('1.0.1'));assert.equal(disk(candidateBytes).version,'1.0.1');await preserved(ids);
  console.log('GENERATED_ACCEPT=one-parented-framework-review-canonical-zip-and-data-preserved');
  await waitForMcpVisualIdle();await native('StopMcp');await wait('native MCP stopped',noListener,15000);mcpStarted=false;
  await native('Close');const done=await Promise.race([ended,delay(35000).then(()=>null)]);
  assert(done&&done.code===0,'Ordinary Electron did not close normally');
  console.log('WINDOWS ELECTRON GENERATED APPROVAL PASS: '+(directGeneratedBaseline?'generated baseline':'manual picker')+', authenticated loopback MCP, exact parented framework Cancel and Install, canonical disk and preserved raw/derived data, normal stop/close.');
 }finally{
  if(child&&exit===null&&pickerExpected){try{await native('CancelPicker');pickerExpected=false;}catch{}}
  if(child&&exit===null&&mcpStarted){try{await waitForMcpVisualIdle();await native('StopMcp');await wait('MCP stopped',noListener,10000);}catch{}}
  if(child&&exit===null){child.kill();await Promise.race([ended.catch(()=>{}),delay(5000)]);}
 }
}
main().catch(e=>{console.error('Generated approval proof failed: '+e.message);process.exitCode=1;}).finally(async()=>{
 // Rule exists only for this exact disposable executable/port. Never change
 // global firewall policy. Terminate owned process before removing the rule.
 if(firewall){try{assert(await noListener(),'MCP listener remained');await powershellCommand("Remove-NetFirewallRule -Name $env:DKDS_GEN_RULE -ErrorAction SilentlyContinue",fwEnv);}catch{console.error('Exact disposable isolation cleanup failed.');process.exitCode=1;}}
 try{fs.rmSync(base,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch{process.exitCode=1;}
});
