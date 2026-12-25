'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomBytes,randomUUID,createHash}=require('node:crypto'),{spawn,execFile}=require('node:child_process'),{promisify}=require('node:util');
const {APP_ID,RAW}=require('./stage-tauri-native-guard-proof.cjs');
const run=promisify(execFile),delay=ms=>new Promise(r=>setTimeout(r,ms));
const token=randomBytes(32).toString('hex');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_REF!=='refs/heads/feat/tauri-dormant-acquisition-native-proof'||!process.env.RUNNER_TEMP||fs.existsSync('C:\\S4200'))throw Error('Dedicated disposable hosted Windows only.');
const exe=fs.realpathSync.native(process.argv[2]),runner=fs.realpathSync.native(process.env.RUNNER_TEMP);
assert(path.basename(exe)==='dkds-tauri-desktop.exe'&&exe.toLowerCase().startsWith(runner.toLowerCase()+path.sep),'Expected exact hosted built host.');
const dir=fs.mkdtempSync(path.join(runner,'dkds-native-guard-proof-')),profile=path.join(dir,'webview');fs.mkdirSync(profile);
const env={...process.env,WEBVIEW2_USER_DATA_FOLDER:profile};
for(const key of Object.keys(env))if(/^DKDS_(TOP_QA|FIXTURE|MAIN_HOT_|PRODUCT_E2E_|SIGN.*PROOF|RESOURCE_WINDOWS_PROOF|NATIVE_GUARD_TOKEN)/.test(key)||key==='WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')delete env[key];
// Match exact Core ai-presence.js idle and fade plus 250ms scheduling margin.
const MCP_VISUAL_IDLE_MS=20000+700+250;
let lastMcpResponseAt=0;
async function waitForMcpVisualIdle(){
 if(!lastMcpResponseAt)return;
 const remaining=Math.max(0,MCP_VISUAL_IDLE_MS-(Date.now()-lastMcpResponseAt));
 if(remaining>0)await delay(remaining);
 console.log('NATIVE_GUARD_VISUAL_IDLE=source-idle-plus-fade');
}

let child=null,ended=null,exit=null,seq=0,started=false;
async function ps(code,extra={}){
 try{return (await run('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-Command',code],{env:{...env,...extra},timeout:25000,maxBuffer:65536})).stdout.trim();}
 catch{throw Error('Exact hosted listener/profile check failed.');}
}
// Log only the closed fixture protocol, never arbitrary stderr, UI text or token.
function nativeReceipts(action,stdout){
 const phases='setup-assembly|setup-csharp|setup-owner|setup-root|dispatch|manage-menu|settings-menu|settings-ready|settings-stopped|token-field|token-pattern|remote-field|token-value|start-click|stop-ready|settings-close|stop-click|window-close|manual-manager|manual-picker|manual-confirm|generated-review|no-generated|mcp-visual-idle|unknown',facts='owner=[01],root=[01],candidate=[01],geometry=[01],refreshed=[01],stable=[01],pointOwned=[01],runtimeMatch=[01],hit=[01],clicked=[01],presenceVisible=[01],settings=[01],statusStopped=[01],statusError=[01],fieldId=[01],fieldName=[01],maskedEdit=[01],fieldEnabled=[01],pattern=[01],readOnly=[01],remote=[01],remotePattern=[01],remoteBlank=[01],valueSet=[01],start=[01],stop=[01],close=[01]';
 const diagnostic=new RegExp('^NATIVE_GUARD_DIAGNOSTIC='+action+':phase=('+phases+'):'+facts+'$');
 const failure=new RegExp('^NATIVE_GUARD_INPUT='+action+':failed:phase=('+phases+'):kind=(uia-stale|csharp|method-invocation|invalid-operation|argument|runtime|other):line=\\d{1,5}$');
 const begin='NATIVE_GUARD_INPUT='+action+':begin',pass='NATIVE_GUARD_INPUT='+action+':pass';
 return String(stdout||'').trim().split(/\r?\n/).filter(line=>line===begin||line===pass||diagnostic.test(line)||failure.test(line));
}
async function native(action){
 assert(child&&child.pid&&exit===null,'Exact native owner not alive');
 const extra=action==='StartMcp'?{DKDS_NATIVE_GUARD_TOKEN:token}:{};
 const expectedEnv={...env,...extra};
 let result;
 try{
  result=await run('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(__dirname,'tauri-native-guard-input.ps1'),'-OwnerPid',String(child.pid),'-Action',action],{env:expectedEnv,timeout:90000,maxBuffer:65536});
 }catch(error){
  for(const line of nativeReceipts(action,error.stdout))console.log(line);
  throw Error('Exact native owned input failed: '+action);
 }
 const lines=nativeReceipts(action,result.stdout);
 for(const line of lines)console.log(line);
 assert.equal(lines.length,3,'Missing closed native input receipt');
 assert.equal(lines[0],'NATIVE_GUARD_INPUT='+action+':begin');
 assert(lines[1].startsWith('NATIVE_GUARD_DIAGNOSTIC='+action+':phase='));
 assert.equal(lines[2],'NATIVE_GUARD_INPUT='+action+':pass');
}
async function wait(label,probe,timeout=40000){
 const end=Date.now()+timeout;do{if(exit!==null)throw Error('Owned native host exited during '+label);try{const value=await probe();if(value)return value;}catch{}await delay(250);}while(Date.now()<end);throw Error(label+' timed out.');
}
async function rpc(method,params={},secret=token){
 const id=++seq;
 const response=await fetch('http://127.0.0.1:8766/mcp',{method:'POST',headers:{'content-type':'application/json','x-dkds-token':secret,'mcp-protocol-version':'2025-06-18'},body:JSON.stringify({jsonrpc:'2.0',id,method,params}),signal:AbortSignal.timeout(45000)});
 if(secret!==token){assert.equal(response.status,401);return null;}
 assert.equal(response.status,200);const row=await response.json();
 assert.equal(row.jsonrpc,'2.0');assert.equal(row.id,id);assert(!row.error,'MCP RPC failed');if(method==='tools/call')lastMcpResponseAt=Date.now();return row.result;
}
async function call(tool,args={},denial=false){
 const row=await rpc('tools/call',{name:'kernel_call',arguments:{tool,args}});
 if(denial){
  assert.equal(row.isError,true,'Protected native MCP unexpectedly accepted '+tool);
  assert(row.content?.some(part=>part.type==='text'&&part.text==='不能用 AI 覆盖、删除已有数据或绕过数据保护。可读取或保存为新结果。'),'Expected exact existing data denial for '+tool);
 }else assert.equal(row.isError,false,'Unrelated/read-only native MCP rejected '+tool);
 return row.structuredContent;
}
const digest=obj=>createHash('sha256').update(JSON.stringify(obj)).digest('hex');
async function sameRaw(before){
 const actual=await call('data.artifacts.get',{id:RAW});
 assert.deepEqual(actual,before,'Archived raw data or lineage changed');assert.equal(digest(actual),digest(before));
}
function ordinary(raw,id='guard-unrelated'){
 return {...raw,id,name:'Fixture unrelated result',semanticType:'data.table',metadata:{},source:{},provenance:[],lineage:{parents:[]},columns:[{id:'ordinary-x',key:'x',name:'x',dtype:'float64',unit:'V',role:'x',values:[8,9,10],metadata:{},length:3}],rowCount:3,rowIds:['u1','u2','u3']};
}
async function noListener(){
 return await ps("if(@(Get-NetTCPConnection -State Listen -LocalPort 8766 -ErrorAction SilentlyContinue).Count){'running'}else{'stopped'}")==='stopped';
}
async function main(){
 assert(await noListener(),'Default loopback MCP port already occupied.');
 assert.equal(await ps("foreach($known in @([Environment]::GetFolderPath('ApplicationData'),[Environment]::GetFolderPath('LocalApplicationData'))){if(!$known -or (Test-Path -LiteralPath (Join-Path $known '"+APP_ID+"'))){throw 'Not disposable'}}; 'fresh'"),'fresh');
 child=spawn(exe,[],{env,cwd:path.dirname(exe),stdio:'ignore',windowsHide:false});
 ended=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>{exit={code,signal};resolve(exit);});});ended.catch(()=>{});
 try{
  await native('StartMcp');started=true;
  await wait('ordinary authenticated native MCP',async()=>{const v=await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'hosted-native-guard-proof',version:'1.0.0'}});return v?.protocolVersion==='2025-06-18';});
  assert.equal(await ps("$ls=@(Get-NetTCPConnection -State Listen -LocalPort 8766 -ErrorAction SilentlyContinue);if($ls.Count -ne 1 -or $ls[0].LocalAddress -cne '127.0.0.1' -or $ls[0].OwningProcess -ne [int]$env:DKDS_GUARD_PID){throw 'Not exact loopback owner'};'local-owned'",{DKDS_GUARD_PID:String(child.pid)}),'local-owned');
  await rpc('ping',{},'0'.repeat(64));
  const plugins=await call('plugin.list');assert(!plugins.some(row=>row.id==='com.dkts.keithley-4200'),'DKTS provider must be absent for dormant guard proof.');
  const projects=await call('project.list');assert.equal(projects.length,1);assert(projects[0].active&&projects[0].title==='Disposable archived acquisition');
  const owner=projects[0].id;
  const raw=await call('data.artifacts.get',{id:RAW});assert.equal(raw.id,RAW);assert.equal(raw.metadata.fixtureOnly,true);
  assert.deepEqual(raw.columns.map(x=>x.values),[[-1,0,2],[-1e-8,0,3e-8]]);
  const old=await call('data.artifacts.get',{id:'guard-unrelated'});assert.equal(old.id,'guard-unrelated');
  for(const [tool,args] of [['data.artifacts.remove',{id:RAW}],['data.artifacts.upsert',{artifact:ordinary(raw,RAW)}],['history.undo',{}],['history.redo',{}],['commands.replay',{}],['workflow.run',{}],['project.close',{}]]){
   await call(tool,args,true);await sameRaw(raw);
  }
  console.log('NATIVE_GUARD=dormant-raw-remove-upsert-history-replay-workflow-close-denied');
  // Exact normal unrelated table edits/append/removal are still allowed.
  await call('data.artifacts.upsert',{artifact:ordinary(raw)});
  assert.deepEqual((await call('data.artifacts.get',{id:'guard-unrelated'})).columns[0].values,[8,9,10]);
  await call('data.artifacts.upsert',{artifact:ordinary(raw,'guard-new')});assert.equal((await call('data.artifacts.get',{id:'guard-new'})).id,'guard-new');
  await call('history.undo',{},true);assert.equal((await call('data.artifacts.get',{id:'guard-new'})).id,'guard-new');await sameRaw(raw);
  await call('data.artifacts.remove',{id:'guard-new'});await call('data.artifacts.remove',{id:'guard-unrelated'});
  await sameRaw(raw);console.log('NATIVE_GUARD=unrelated-exact-write-and-remove-readable-raw-preserved');
  await call('project.new',{title:'Disposable unrelated tab'});
  const tabs=await call('project.list');assert(tabs.length===2&&tabs.some(row=>row.active&&row.id!==owner));
  // Global authority still cannot be acquired from a different clean tab.
  for(const [tool,args] of [['plugin.package.install',{package:{}}],['plugin.enable',{id:'org.example.nonexistent',enabled:true}],['plugin.uninstall',{id:'org.example.nonexistent'}],['core.capabilities.invoke',{}],['runtime.automation.run',{}]])await call(tool,args,true);
  await call('project.switch',{id:owner});await sameRaw(raw);
  console.log('NATIVE_GUARD=cross-tab-global-authority-denied-owner-raw-preserved');
  await waitForMcpVisualIdle();await native('StopMcp');await wait('ordinary MCP stop',noListener,15000);started=false;
  await native('Close');const done=await Promise.race([ended,delay(35000).then(()=>null)]);assert(done&&done.code===0,'Normal native close failed.');
  console.log('WINDOWS TAURI DORMANT ACQUISITION GUARD PASS: restored canonical synthetic raw archive, physical authenticated local MCP, actual dormant and cross-tab guards, unrelated operations preserved, normal stop/close.');
 }finally{
  if(child&&exit===null&&started)try{await waitForMcpVisualIdle();await native('StopMcp');await wait('cleanup MCP stop',noListener,10000);}catch{}
  if(child&&exit===null){child.kill();await Promise.race([ended.catch(()=>{}),delay(5000)]);}
 }
}
main().catch(e=>{console.error('Native guard proof failed: '+e.message);process.exitCode=1;}).finally(async()=>{try{assert(await noListener());fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch{process.exitCode=1;}});
