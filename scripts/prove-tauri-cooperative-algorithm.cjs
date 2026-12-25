'use strict';
// Disposable native Windows proof; never use a user's profile or instrument.
const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const {spawn,spawnSync}=require('node:child_process'),readline=require('node:readline');
const assert=require('node:assert/strict');
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP)throw Error('Hosted Windows only.');
const root=path.join(process.env.RUNNER_TEMP,'dkds-hot-proof-'+randomUUID().replaceAll('-',''));
const qa=path.join(root,'native-zip-fixture'),profile=path.join(root,'webview');
fs.mkdirSync(qa,{recursive:true});
const read=rel=>fs.readFileSync(rel,'utf8').replaceAll('\r\n','\n');
function one(s,a,b){if(s.split(a).length!==2)throw Error('Native input fixture seam changed: '+a);return s.replace(a,()=>b);}
const marker='DKDS_HOT_READY ';
const id='com.example.cooperative-algorithm-provider';
const pkg=require('../desktop/plugin-package-reader.js');
const versions={old:'1.0.0',bad:'1.1.0',good:'1.2.0'};
const packages={};
const sdkPackage=path.join(root,'sdk-template.dkplugin');
const pack=spawnSync(process.execPath,['sdk/tools/dkds-plugin.js','package','sdk/templates/cooperative-algorithm-provider',sdkPackage],{encoding:'utf8'});
assert.equal(pack.status,0,pack.stderr);
for(const [stage,version] of Object.entries(versions)){
  const template=pkg.readPluginPackageBytes(fs.readFileSync(sdkPackage));
  const manifest={...template.manifest,name:'Cooperative Algorithm QA',version,algorithmProvides:template.manifest.algorithmProvides.map(row=>({...row,version}))};
  const a=manifest.algorithmProvides[0],algorithm=stage==='bad'?'different.algorithm':a.id;
  const body='globalThis.__dkdsAlgorithmRawLoads=(globalThis.__dkdsAlgorithmRawLoads||0)+1;DKDSPlugins.define('+JSON.stringify(manifest)+',ctx=>{ctx.analysis.algorithms.register('+JSON.stringify(algorithm)+',{version:'+JSON.stringify(version)+',category:'+JSON.stringify(a.category)+',title:"Scale Y",run:input=>Array.isArray(input)?input.map(v=>v*'+(stage==='good'?3:2)+'):new Promise(resolve=>{globalThis.__dkdsAlgorithmProofResolve=()=>resolve(input.rows.map(v=>v*'+(stage==='good'?3:2)+'));})});});';
  const bytes=pkg.writePluginPackage({...template,manifest,files:{...template.files,[manifest.entry]:body}});
  const file=path.join(root,stage+'.dkplugin');fs.writeFileSync(file,bytes,{flag:'wx'});
  const checked=pkg.readPluginPackageBytes(bytes);
  assert.equal(checked.manifest.id,id);assert.equal(checked.manifest.version,version);assert.equal(checked.manifest.enabled,true);
  packages[stage]={file,sha:createHash('sha256').update(bytes).digest('hex')};
}
const sentinel=path.join(qa,'disposable-measurement-sentinel');
fs.writeFileSync(sentinel,'measurement bytes must not change',{flag:'wx'});
const selector=path.join(qa,'plugin-installed',id,'.next-start');
function verifySelector(stage){
  assert.equal(fs.readFileSync(selector,'utf8'),packages[stage].sha,'native durable selector');
  const base=path.dirname(selector);
  for(const name of ['old',stage]){
    const hash=packages[name].sha;
    const first=path.join(base,hash+'.dkplugin');
    const file=fs.existsSync(first)?first:path.join(base,'.revisions',hash+'.dkplugin');
    assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash,'immutable revision bytes');
  }
  assert.equal(fs.readFileSync(sentinel,'utf8'),'measurement bytes must not change');
}
let helper=read('scripts/tauri-project-follower-native-input.ps1');
helper=one(helper,"'VerifyDebugListener')][string]$Action","'VerifyDebugListener','PickHotZip','ClickPluginInstall')][string]$Action");
helper=one(helper,'[int]$Port,[string]$Profile','[int]$Port,[string]$Profile,[ValidateSet("old","bad","good","retry")][string]$Stage');
helper=helper.replaceAll('DKDS Disposable LAN Witness','DKDS Disposable Hot Update Witness');
// Same current owned UIA/physical input and parented WebView confirmation as
// the proven ordinary tool flow. Retry is a distinct existing manager button.
let install=one(read('scripts/tauri-route-proof-install.ps1'),"$label='安装本地插件 ZIP'","$labels=if($Stage -ceq 'retry'){@('应用更新')}else{@('安装本地插件 ZIP','安装 / 更新 ZIP')}");
install=one(install,'  $query=[Windows.Automation.AndCondition]::new(','  $nameConditions=@($labels|ForEach-Object{[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$_)})\n  $nameQuery=if($nameConditions.Count -eq 1){$nameConditions[0]}else{[Windows.Automation.OrCondition]::new($nameConditions[0],$nameConditions[1])}\n  $allButtons=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)\n  $script:installShape="unread"\n  $query=[Windows.Automation.AndCondition]::new(');
install=one(install,'[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$label))','$nameQuery)');
install=one(install,'    if($candidates.Count -gt 1)',"    $count=@($uia.FindAll([Windows.Automation.TreeScope]::Descendants,$allButtons)).Count\n    $shape='buttons='+$count+';exact='+$candidates.Count\n    if($candidates.Count -eq 1){$row=$candidates[0].Current;$shape+=';owned='+[bool](Is-InstallFixtureProcess $row.ProcessId)+';enabled='+[bool]$row.IsEnabled+';offscreen='+[bool]$row.IsOffscreen}\n    $script:installShape=$shape\n    if($candidates.Count -gt 1)");
install=one(install,'$row.Name -cne $label','$row.Name -cnotin $labels');
install=one(install,"Write-Output ('DKDS_ROUTE_INSTALL_FAILURE='+$phase)","Write-Output ('DKDS_ROUTE_INSTALL_FAILURE='+$phase+';'+$script:installShape+';class='+$_.Exception.GetType().Name)");

const confirm=read('scripts/tauri-route-proof-confirm.ps1').replace('Artifact Counter v','Cooperative Algorithm QA v').replace('com.example.cooperative-route-tool',id);
helper=one(helper,'  private const int MaxDepth=5,MaxRows=32;',read('scripts/tauri-hot-proof-picker.cs')+'\n'+read('scripts/tauri-route-proof-confirm.cs')+'\n'+read('scripts/tauri-pulse-proof-manager.cs')+'\n  private const int MaxDepth=5,MaxRows=32;');
helper=one(helper,'$root=$roots[0]','$root=$roots[0]\n'+install+'\n'+read('scripts/tauri-hot-proof-picker.ps1'));
helper=one(helper,"$deadline=[DateTime]::UtcNow.AddSeconds(10)",confirm+"\n$deadline=[DateTime]::UtcNow.AddSeconds(10)");
const input=path.join(root,'input.ps1');fs.writeFileSync(input,helper,{flag:'wx'});
const app=path.resolve('src-tauri/target/release/dkds-tauri-desktop.exe');
const child=spawn(app,[],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--force-renderer-accessibility',
  DKDS_TOP_QA_DIR:qa,DKDS_TOP_QA_PHASE:'native-extension-hot-proof',DKDS_COOPERATIVE_ALGORITHM_PROOF:'1'},stdio:['ignore','pipe','pipe']});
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
async function find(predicate){
  for(;;){
    const row=lines.find(predicate);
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
      const line=await find(row=>row.startsWith(marker)&&JSON.parse(row.slice(marker.length)).stage===stage);
      const row=JSON.parse(line.slice(marker.length));
      if(stage==='good')verifySelector('old'); // before opening the successful candidate
      assert.ok(row.x>0&&row.x<row.width&&row.y>0&&row.y<row.height);
      native('ClickPluginInstall',stage);
      assert.equal(await find(line=>line==='DKDS_ROUTE_INSTALL_CLICK '+stage+':trusted-click'||line==='DKDS_ROUTE_INSTALL_CLICK '+stage+':other-click'),'DKDS_ROUTE_INSTALL_CLICK '+stage+':trusted-click');
      native('PickHotZip',stage,['-Profile',packages[stage].file]);
      native('ConfirmShare',stage);
    }
    const retry=JSON.parse((await find(row=>row.startsWith(marker)&&JSON.parse(row.slice(marker.length)).stage==='retry')).slice(marker.length));
    assert.ok(retry.x>0&&retry.x<retry.width&&retry.y>0&&retry.y<retry.height);
    native('ClickPluginInstall','retry');
    assert.equal(await find(line=>line==='DKDS_ROUTE_INSTALL_CLICK retry:trusted-click'||line==='DKDS_ROUTE_INSTALL_CLICK retry:other-click'),'DKDS_ROUTE_INSTALL_CLICK retry:trusted-click');
    await find(row=>row.startsWith('PASS native cooperative algorithm hot update:'));
    const result=await Promise.race([complete,new Promise((_,reject)=>setTimeout(()=>reject(Error('Native proof app did not exit')),10000))]);
    assert.equal(result.code,0);
    verifySelector('good');
    console.log('PASS native durable rollback and commit, immutable ZIPs and unrelated data unchanged.');
  }finally{
    if(!exit){child.kill();await Promise.race([complete,new Promise(resolve=>setTimeout(resolve,5000))]);}
    try{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(error){
      if(!['ENOTEMPTY','EBUSY','EPERM'].includes(error.code))throw error;
      console.error('Disposable hot proof profile cleanup: '+error.code);
    }
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
