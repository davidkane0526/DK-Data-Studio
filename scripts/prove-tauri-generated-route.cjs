'use strict';
// Disposable native Windows proof; never use a user's profile or instrument.
const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const {spawn,spawnSync}=require('node:child_process'),readline=require('node:readline');
const assert=require('node:assert/strict');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Hosted Windows only.');
// Reuse the exact confined root convention required by the shared native ZIP picker.
const root=path.join(process.env.RUNNER_TEMP,'dkds-hot-proof-'+randomUUID().replaceAll('-',''));
const qa=path.join(root,'native-zip-fixture'),profile=path.join(root,'webview');
fs.mkdirSync(qa,{recursive:true});
const read=rel=>fs.readFileSync(rel,'utf8').replaceAll('\r\n','\n');
function one(s,a,b){if(s.split(a).length!==2)throw Error('Native input fixture seam changed: '+a);return s.replace(a,()=>b);}
if(process.argv.length!==2)throw Error('No generated fixture arguments');
const marker='DKDS_HOT_READY ';
const id='generated.workflow.workflow.cooperative';
const pkg=require('../desktop/plugin-package-reader.js');
const versions={old:'1.0.0',bad:'1.1.0',good:'1.2.0'};
const packages={};
const source=path.join(root,'workflow.py');
fs.writeFileSync(source,'import pandas as pd\nraw = pd.read_csv("measurement.csv")\nclean = raw.abs()\ndelta = clean.diff()\nresult = delta.dropna()\n',{flag:'wx'});
for(const [stage,version] of Object.entries(versions)){
  const generated=path.join(root,stage+'-generated.dkplugin');
  const run=spawnSync('python',[path.resolve('sdk/python/dkds_cooperative_workflow.py'),source,generated,'--version',version],{encoding:'utf8',timeout:60000});
  assert.equal(run.status,0,run.stderr||run.stdout);
  let bytes=fs.readFileSync(generated);
  if(stage==='bad'){
    const actual=pkg.readPluginPackageBytes(bytes);
    actual.files['plugin.js']=one(actual.files['plugin.js'],'DKDSPlugins.define(manifest, async ctx => {','DKDSPlugins.define(manifest, async ctx => {\n    throw Error("Disposable generated candidate activation failure");');
    bytes=pkg.writePluginPackage(actual);
  }
  const file=path.join(root,stage+'.dkplugin');fs.writeFileSync(file,bytes,{flag:'wx'});
  const checked=pkg.readPluginPackageBytes(bytes);
  assert.equal(checked.manifest.id,id);assert.equal(checked.manifest.version,version);assert.equal(checked.manifest.workspace.routeOnly,true);assert.equal(checked.manifest.tasks.length,1);
  packages[stage]={file,sha:createHash('sha256').update(bytes).digest('hex')};
}
const sentinel=path.join(qa,'disposable-measurement-sentinel');
fs.writeFileSync(sentinel,'measurement bytes must not change',{flag:'wx'});
const selector=path.join(qa,'plugin-installed',id,'.next-start');
function verifySelector(stage){
  assert.equal(fs.readFileSync(selector,'utf8'),packages[stage].sha,'native durable selector');
  const base=path.dirname(selector);
  for(const name of ['old','bad',stage]){
    const hash=packages[name].sha;
    const first=path.join(base,hash+'.dkplugin');
    const file=fs.existsSync(first)?first:path.join(base,'.revisions',hash+'.dkplugin');
    assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash,'immutable revision bytes');
  }
  assert.equal(fs.readFileSync(sentinel,'utf8'),'measurement bytes must not change');
}
let helper=read('scripts/tauri-project-follower-native-input.ps1');
helper=one(helper,"'VerifyDebugListener')][string]$Action","'VerifyDebugListener','PickHotZip','ClickPluginInstall')][string]$Action");
helper=one(helper,'[int]$Port,[string]$Profile','[int]$Port,[string]$Profile,[ValidateSet("old","bad","good","worker","worker-next")][string]$Stage');
helper=helper.replaceAll('DKDS Disposable LAN Witness','DKDS Disposable Hot Update Witness');
helper=one(helper,"$roots=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'DKDS Disposable Hot Update Witness',[IntPtr]::Zero))","$rootTitle=if($Stage -ceq 'worker'){'DK Data Studio · workflow · Workflow'}elseif($Stage -ceq 'worker-next'){'DKDS isolated candidate'}else{'DKDS Disposable Hot Update Witness'}\n$roots=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,$rootTitle,[IntPtr]::Zero))");
// The local install confirmation is a separate owned WebViewWindow, NOT a
// Windows TaskDialog. Keep the existing #32770 chooser guard intact.
helper=one(helper,'  private const int MaxDepth=5,MaxRows=32;',read('scripts/tauri-hot-proof-picker.cs')+'\n'+read('scripts/tauri-route-proof-confirm.cs')+'\n'+read('scripts/tauri-pulse-proof-manager.cs')+'\n  private const int MaxDepth=5,MaxRows=32;');
helper=one(helper,'$root=$roots[0]','$root=$roots[0]\n'+read('scripts/tauri-route-proof-install.ps1')+'\n'+read('scripts/tauri-hot-proof-picker.ps1'));
helper=one(helper,"$deadline=[DateTime]::UtcNow.AddSeconds(10)",read('scripts/tauri-route-proof-confirm.ps1').replace("Artifact Counter v","workflow · Workflow · Cooperative v").replace("com.example.cooperative-route-tool",id)+"\n$deadline=[DateTime]::UtcNow.AddSeconds(10)");
const input=path.join(root,'input.ps1');fs.writeFileSync(input,helper,{flag:'wx'});
const app=path.resolve('src-tauri/target/release/dkds-tauri-desktop.exe');
const runEnv={...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,
  DKDS_TOP_QA_DIR:qa,DKDS_TOP_QA_PHASE:'native-cooperative-route-proof',DKDS_COOPERATIVE_ROUTE_AUTO:'0',DKDS_COOPERATIVE_ROUTE_REOPEN:'0',DKDS_GENERATED_ROUTE_PROOF:'1'};
const child=spawn(app,[],{env:runEnv,stdio:['ignore','pipe','pipe']});
const lines=[],waiters=[];
function onLine(line){
  console.log(line);lines.push(line);
  for(const wake of waiters.splice(0))wake();
}
readline.createInterface({input:child.stdout}).on('line',onLine);
readline.createInterface({input:child.stderr}).on('line',onLine);
let exit=null,spawnError=null;
child.on('error',error=>{spawnError=error;for(const wake of waiters.splice(0))wake();});
const complete=new Promise(resolve=>child.on('close',(code,signal)=>{exit={code,signal};for(const wake of waiters.splice(0))wake();resolve(exit);}));
const deadline=Date.now()+180000;
async function find(predicate,from=0){
  for(;;){
    const row=lines.slice(from).find(predicate);
    if(row)return row;
    if(spawnError)throw spawnError;
    if(exit)throw Error('Fixture exited early '+JSON.stringify(exit));
    if(Date.now()>deadline)throw Error('Native hot update proof timed out.');
    await new Promise(resolve=>{const timer=setTimeout(resolve,200);waiters.push(()=>{clearTimeout(timer);resolve();});});
  }
}
function native(action,stage,args=[]){
  const res=spawnSync('pwsh',['-NoLogo','-NoProfile','-File',input,'-OwnerPid',String(child.pid),'-Action',action,'-Stage',stage,...args],
    {encoding:'utf8',timeout:25000});
  if(res.stdout)process.stdout.write(res.stdout);
  if(res.stderr)process.stderr.write(res.stderr);
  if(res.error)throw res.error;
  if(res.status!==0)throw Error('Native input failed: '+action+' '+stage);
}
(async()=>{
  try{
    for(const stage of Object.keys(versions)){
      const isStage=row=>row.startsWith(marker)&&JSON.parse(row.slice(marker.length)).stage===stage;
      await find(isStage);
      if(stage==='good')verifySelector('old'); // before opening the successful candidate
      native('FocusOwner',stage);
      await new Promise(resolve=>setTimeout(resolve,600)); // drain pre-focus stdout samples
      const afterFocus=lines.length;
      const line=await find(isStage,afterFocus);
      const row=JSON.parse(line.slice(marker.length));
      assert.ok(row.x>0&&row.x<row.width&&row.y>0&&row.y<row.height,'Actual accessible Install CTA needs freshly attested owned client geometry');
      native('Click',stage,['-X',row.x,'-Y',row.y,'-Width',row.width,'-Height',row.height,'-Scale',row.scale].map(String));
      const click=await find(line=>line==='DKDS_ROUTE_INSTALL_CLICK '+stage+':trusted-click'||line==='DKDS_ROUTE_INSTALL_CLICK '+stage+':other-click');
      assert.equal(click,'DKDS_ROUTE_INSTALL_CLICK '+stage+':trusted-click');
      native('PickHotZip',stage,['-Profile',packages[stage].file]);
      native('ConfirmShare',stage);
      if(stage==='old'){
        const workerMarker='DKDS_GENERATED_RUN_READY ';
        const isWorker=row=>row.startsWith(workerMarker);
        await find(isWorker);
        native('FocusOwner','worker');
        await new Promise(resolve=>setTimeout(resolve,600));
        const line=await find(isWorker,lines.length),geometry=JSON.parse(line.slice(workerMarker.length));
        assert.ok(geometry.x>0&&geometry.x<geometry.width&&geometry.y>0&&geometry.y<geometry.height,'Generated run CTA needs valid attested owned client');
        native('Click','worker',['-X',geometry.x,'-Y',geometry.y,'-Width',geometry.width,'-Height',geometry.height,'-Scale',geometry.scale].map(String));
        const receipt=await find(row=>row==='DKDS_GENERATED_ROUTE_TRACE generated-stage:task-trusted-click'||row==='DKDS_GENERATED_ROUTE_TRACE generated-stage:task-other-click');
        assert.equal(receipt,'DKDS_GENERATED_ROUTE_TRACE generated-stage:task-trusted-click');
      }
      if(stage==='good'){
        const workerMarker='DKDS_GENERATED_NEXT_RUN_READY ';
        const isWorker=row=>row.startsWith(workerMarker);
        await find(isWorker);
        native('FocusOwner','worker-next');
        await new Promise(resolve=>setTimeout(resolve,600));
        const line=await find(isWorker,lines.length),geometry=JSON.parse(line.slice(workerMarker.length));
        assert.ok(geometry.x>0&&geometry.x<geometry.width&&geometry.y>0&&geometry.y<geometry.height,'New generated run CTA needs valid attested owned client');
        native('Click','worker-next',['-X',geometry.x,'-Y',geometry.y,'-Width',geometry.width,'-Height',geometry.height,'-Scale',geometry.scale].map(String));
        const receipt=await find(row=>row==='DKDS_GENERATED_ROUTE_TRACE generated-stage:next-task-trusted-click'||row==='DKDS_GENERATED_ROUTE_TRACE generated-stage:next-task-other-click');
        assert.equal(receipt,'DKDS_GENERATED_ROUTE_TRACE generated-stage:next-task-trusted-click');
        await find(row=>row==='DKDS_GENERATED_ROUTE_NEXT_ARCHIVE_ACK');
      }
    }
    await find(row=>row.startsWith('DKDS_GENERATED_ROUTE_CHILD_PUBLISHED exact published owner'));
    await find(row=>row.startsWith('PASS native generated cooperative worker hot update:'));
    const result=await Promise.race([complete,new Promise((_,reject)=>setTimeout(()=>reject(Error('Native proof app did not exit')),10000))]);
    assert.equal(result.code,0);
    verifySelector('good');
    console.log('PASS actual generated Tool native Worker, rollback/retry/publication, immutable three ZIPs and unrelated synthetic sentinel unchanged.');
  }finally{
    if(!exit){child.kill();await Promise.race([complete,new Promise(resolve=>setTimeout(resolve,5000))]);}
    try{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(error){
      if(!['ENOTEMPTY','EBUSY','EPERM'].includes(error.code))throw error;
      console.error('Disposable hot proof profile cleanup: '+error.code);
    }
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
