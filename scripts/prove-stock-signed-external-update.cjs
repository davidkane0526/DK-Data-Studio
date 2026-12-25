'use strict';
// Hosted-only normal stock production executable; no top-ci, no debug/eval,
// no renderer installation or device call. Only exact public signed ZIP bytes.
const fs=require('node:fs'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const {spawn,spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const ID='com.dkts.keithley-4200',VERSION='0.8.273',API='1.19.0',BYTES=2070392;
const SHA='22658473655f982d992849fb65e6cfbd86a6c5c2889f7953e46dc91234d363f3';
const DESC='7a3c5cb2bb2c6309d07d011c93a30eb79ddb6af5709d644ea3765bfcd35df77a';
const SIG='f53ae09c486b036d92302d683e8bff408708e99f08815505fa89f27c708cd016';
const KEY='0b934e8cdf5b98d3700a95d0c67aed1d71ab3b4eb6b43e11bcfff7a8b0472a2e';
const COMMIT='63ee75057f18722886f88c7144e151f2da5479d7';
const FILENAME='DKTS-4200A-native-v0.8.273.dkplugin';
const CHANNEL='https://davidkane0526.github.io/DK-Test-Studio/plugin-2/';
const RELEASE='https://github.com/davidkane0526/DK-Test-Studio/releases/download/dkts-plugin-recovery-v0.8.273/';
const KEY_URL='https://raw.githubusercontent.com/davidkane0526/DK-Test-Studio/'+COMMIT+'/updates/plugin-recovery/signing-public-key.pub';
const OLD_VERSION='0.8.272',OLD_BYTES=2070351,OLD_SHA='23e62ffe79ec6d5282fb6b1ee91689ca98f288565f0db92d127a7fd5a5963add';
const OLD_DESC='67a0fa530f8bd0f487594ee4350331fe6d9eb6614770520922f9b41ecf036c75',OLD_SIG='b6e342199f22933979b3ee0e652ea20fa2875c24418ad047ec135ca609e76055',OLD_COMMIT='13269f24be4107fe2b29f0164dcefb18d598e634';
const OLD_FILE='DKTS-4200A-native-v0.8.272.dkplugin',OLD_RELEASE='https://github.com/davidkane0526/DK-Test-Studio/releases/download/dkts-plugin-recovery-v0.8.272/';
const branch='refs/heads/feat/tauri-stock-signed-external-update-ui-proof';
assert(process.platform==='win32'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&
 process.env.GITHUB_REF===branch&&process.env.RUNNER_TEMP,'Dedicated disposable hosted proof only');
assert(!fs.existsSync('C:\\S4200'),'No instrument installation may be present');
const root=path.join(process.env.RUNNER_TEMP,'dkds-stock-external-proof-'+randomUUID().replaceAll('-',''));
fs.mkdirSync(root);
const profile=path.join(root,'webview');fs.mkdirSync(profile);
const sha=raw=>createHash('sha256').update(raw).digest('hex');
const read=p=>fs.readFileSync(p,'utf8').replaceAll('\r\n','\n');
function one(s,a,b){assert.equal(s.split(a).length,2,'Exact native proof seam changed');return s.replace(a,()=>b);}
function command(exe,args,{timeout=120000,env=process.env,echo=false}={}){
 const result=spawnSync(exe,args,{encoding:'utf8',timeout,env,maxBuffer:1024*1024});
 if(echo&&result.stdout)process.stdout.write(result.stdout);
 if(result.error)throw result.error;
 if(result.status!==0)throw Error('Exact hosted command failed: '+path.basename(exe)+' status '+result.status);
 return result.stdout||'';
}
async function pinned(url,size,hash,exact=true){
 const response=await fetch(url,{redirect:'follow',signal:AbortSignal.timeout(45000)});
 assert.equal(response.status,200,'Official public artifact unavailable');
 assert.equal(new URL(response.url).protocol,'https:');
 const chunks=[];let n=0;
 for await(const chunk of response.body){n+=chunk.length;assert(n<=size,'Official artifact exceeded exact size');chunks.push(Buffer.from(chunk));}
 const raw=Buffer.concat(chunks);if(exact)assert.equal(raw.length,size);assert.equal(sha(raw),hash);return raw;
}
async function stagePublic(){
 // Latest Pages must actually advertise the exact official version before the
 // proof may run; immutable ZIP is then retrieved and validated independently.
 const descriptor=await pinned(CHANNEL+'latest-recovery.json',536,DESC);
 const sig=await pinned(CHANNEL+'latest-recovery.json.sig',428,SIG);
 const info=JSON.parse(descriptor);
 assert.equal(info.schema,'dkts-plugin-channel-v1');assert.equal(info.packageFormat,2);
 assert.equal(info.id,ID);assert.equal(info.version,VERSION);assert.equal(info.apiVersion,API);
 assert.equal(info.minimumCoreVersion,'3.72.87');assert.equal(info.commit,COMMIT);
 assert.equal(info.bytes,BYTES);assert.equal(info.sha256,SHA);assert.equal(info.file,FILENAME);assert.equal(info.url,CHANNEL+FILENAME);
 const keyResponse=await fetch(KEY_URL,{redirect:'error',signal:AbortSignal.timeout(20000)});
 assert.equal(keyResponse.status,200);let keyBytes=0;const keyChunks=[];
 for await(const chunk of keyResponse.body){keyBytes+=chunk.length;assert(keyBytes<=1024);keyChunks.push(Buffer.from(chunk));}
 const key=Buffer.concat(keyChunks).toString('utf8').trim();assert.equal(sha(key),KEY);
 const keyFile=path.join(root,'key.pub'),indexFile=path.join(root,'latest-recovery.json'),sigFile=indexFile+'.sig';
 for(const [p,bytes] of [[keyFile,key],[indexFile,descriptor],[sigFile,sig]])fs.writeFileSync(p,bytes,{flag:'wx'});
 command('cargo',['+stable','run','--locked','--quiet','--manifest-path','scripts/fixtures/tauri-preview-update-verifier/Cargo.toml','--','--baseline-signature',keyFile,indexFile,sigFile],{timeout:180000});
 console.log('PASS exact official .273 public descriptor and detached native Minisign signature');
 const bytes=await pinned(RELEASE+FILENAME,BYTES,SHA);
 const file=path.join(root,FILENAME);fs.writeFileSync(file,bytes,{flag:'wx'});
 const pkg=require('../desktop/plugin-package-reader.js').readPluginPackageBytes(bytes);
 assert.equal(pkg.manifest.id,ID);assert.equal(pkg.manifest.version,VERSION);assert.equal(pkg.manifest.apiVersion,API);
 assert.equal(pkg.manifest.pluginType,'workbench');assert.equal(pkg.manifest.workspace.role,'top');
 assert.equal(pkg.manifest.workspace.defaultSuper,true);
 assert.equal(sha(pkg.files['resources/kult-v1.json']),'e6f0496f02083b563d78eabdf1c52d95f5ad22b8a61b42bf05bb33eecadaa0dd');
 const oldIndex=await pinned(OLD_RELEASE+'latest-recovery.json',16384,OLD_DESC,false);
 const oldSig=await pinned(OLD_RELEASE+'latest-recovery.json.sig',5500,OLD_SIG,false);
 const oldInfo=JSON.parse(oldIndex);
 assert.equal(oldInfo.schema,'dkts-plugin-channel-v1');assert.equal(oldInfo.packageFormat,2);assert.equal(oldInfo.id,ID);
 assert.equal(oldInfo.version,OLD_VERSION);assert.equal(oldInfo.apiVersion,API);assert.equal(oldInfo.minimumCoreVersion,'3.72.87');
 assert.equal(oldInfo.sha256,OLD_SHA);assert.equal(oldInfo.bytes,OLD_BYTES);assert.equal(oldInfo.commit,OLD_COMMIT);
 assert.equal(oldInfo.file,OLD_FILE);assert.equal(oldInfo.url,CHANNEL+OLD_FILE);
 const oldIndexFile=path.join(root,'old-recovery.json'),oldSigFile=oldIndexFile+'.sig';
 fs.writeFileSync(oldIndexFile,oldIndex,{flag:'wx'});fs.writeFileSync(oldSigFile,oldSig,{flag:'wx'});
 command('cargo',['+stable','run','--locked','--quiet','--manifest-path','scripts/fixtures/tauri-preview-update-verifier/Cargo.toml','--','--baseline-signature',keyFile,oldIndexFile,oldSigFile],{timeout:180000});
 const oldBytes=await pinned(OLD_RELEASE+OLD_FILE,OLD_BYTES,OLD_SHA);
 const oldPkg=require('../desktop/plugin-package-reader.js').readPluginPackageBytes(oldBytes);
 assert.equal(oldPkg.manifest.id,ID);assert.equal(oldPkg.manifest.version,OLD_VERSION);assert.equal(oldPkg.manifest.apiVersion,API);assert.equal(oldPkg.manifest.pluginType,'workbench');
 const oldFile=path.join(root,OLD_FILE);fs.writeFileSync(oldFile,oldBytes,{flag:'wx'});
 console.log('PASS exact immutable official .272 signed catalog and ZIP');
 return {oldFile,descriptor,sig};
}
function inputScript(){
 let base=read('scripts/tauri-project-follower-native-input.ps1');
 base=one(base,"[ValidateSet('FocusOwner','Click','CancelShare','ConfirmShare','VerifyDebugListener')]","[ValidateSet('StockOpenManager','ClickPluginInstall','PickHotZip','ConfirmStockZip','StockInspectCard','StockInspectSuperCard','StockSelectSuper','StockInspectWorkspace','StockInspectOffline','StockRefresh','StockInspectResource','StockCloseWindow','StockSaveProject','StockSavePicker','StockInspectSaved','StockCloseClean','StockCheckUpdate','StockCancelUpdate','StockApproveUpdate','StockAcknowledgeUpdate')]");
 base=one(base,'[string]$Profile\n)','[string]$Profile,[ValidateSet(\'0.8.272\',\'0.8.273\')][string]$ExpectedVersion=\'0.8.272\'\n)');
 const start=base.indexOf("if($Action -eq 'VerifyDebugListener'){"),after=base.indexOf('Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes',start);
 assert(start>=0&&after>start);base=base.slice(0,start)+base.slice(after);
 base=one(base,'  private const int MaxDepth=5,MaxRows=32;',read('scripts/tauri-hot-proof-picker.cs')+'\n'+read('tests/fixtures/stock-signed-external-update/native-save.cs')+'\n'+read('scripts/tauri-route-proof-confirm.cs')+'\n'+read('scripts/tauri-pulse-proof-manager.cs')+'\n  private const int MaxDepth=5,MaxRows=32;');
 const rootAt=base.indexOf("$roots=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'DKDS Disposable LAN Witness',[IntPtr]::Zero))");
 assert(rootAt>=0);base=base.slice(0,rootAt)+
  "$rootDeadline=[DateTime]::UtcNow.AddSeconds(45)\ndo{\n  $roots=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'DK Data Studio (Tauri preview)',[IntPtr]::Zero))\n  if($roots.Count -gt 1){throw 'Duplicate stock app roots.'}\n  if($roots.Count -eq 1){break}\n  Start-Sleep -Milliseconds 150\n}while([DateTime]::UtcNow -lt $rootDeadline)\nif($roots.Count -ne 1){throw 'Exact stock app root absent.'}\n$root=$roots[0]\n";
 let picker=read('scripts/tauri-hot-proof-picker.ps1');
 const p1=picker.indexOf("  if($Stage -cnotin @('old','bad','good')"),p2=picker.indexOf("  $phase='filename-edit'",p1);
 assert(p1>=0&&p2>p1);picker=picker.slice(0,p1)+
  "  if($p -cne '"+OLD_FILE+"' -or [IO.Path]::GetDirectoryName($directory) -ine [IO.Path]::GetFullPath($env:RUNNER_TEMP) -or [IO.Path]::GetFileName($directory) -cnotmatch '^dkds-stock-external-proof-[a-f0-9]{32}$' -or !(Test-Path -LiteralPath $fixture -PathType Leaf)){throw 'Invalid exact disposable official ZIP path.'}\n"+
  "  $item=Get-Item -LiteralPath $fixture\n  if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -ne "+OLD_BYTES+" -or (Get-FileHash -LiteralPath $fixture -Algorithm SHA256).Hash.ToLowerInvariant() -cne '"+OLD_SHA+"'){throw 'Official ZIP bytes changed before native selection.'}\n"+picker.slice(p2);
 let consent=read('scripts/tauri-route-proof-confirm.ps1');
 const c1=consent.indexOf("if($Action -eq 'ConfirmShare'){"),c2=consent.indexOf("  $deadline=",c1);assert(c1>=0&&c2>c1);
 consent=consent.slice(0,c1)+"if($Action -eq 'ConfirmStockZip'){\n  $title='安装插件'\n  $accept='安装'\n  $wantedName='DK Test Studio - Keithley 4200A v"+OLD_VERSION+"'\n  $wantedId='"+ID+"'\n"+consent.slice(c2);
 consent=one(consent,'$nameCount=0;$idCount=0;$warningCount=0;', '$nameCount=0;$idCount=0;$warningCount=0;$apiCount=0;');
 consent=one(consent,"if($caption -ceq $wantedId){$idCount++}","if($caption -ceq $wantedId){$idCount++}\n          if($caption -ceq '"+API+"' -or $caption -ceq 'API "+API+"'){$apiCount++}");
 consent=one(consent,'$nameCount -ge 1 -and $idCount -ge 1 -and $warningCount -ge 1','$nameCount -ge 1 -and $idCount -ge 1 -and $apiCount -ge 1 -and $warningCount -ge 1');
 const input=path.join(root,'input.ps1');
 fs.writeFileSync(input,base+'\n'+read('scripts/tauri-route-proof-install.ps1')+'\n'+picker+'\n'+consent+'\n'+read('tests/fixtures/stock-signed-external-update/native-consent.ps1')+'\n'+read('tests/fixtures/stock-signed-external-update/native-ui.ps1')+"\nthrow 'Unexpected stock proof action.'\n",{flag:'wx'});
 return input;
}
const identifier='com.dk.datastudio.tauripreview';
function profileRoots(){
 const roots=JSON.parse(command('pwsh',['-NoLogo','-NoProfile','-Command',"[string[]]@([Environment]::GetFolderPath('LocalApplicationData'),[Environment]::GetFolderPath('ApplicationData')) | ConvertTo-Json -Compress"]));
 assert.equal(roots.length,2);
 assert(roots.every(x=>typeof x==='string'&&path.isAbsolute(x)));
 return [...new Set(roots.map(p=>path.join(p,identifier)))];
}
function selected(dir,phase){
 const mode={old:'old',cancelled:'old',pending:'trial','after-close':'trial','after-restart':'kept','final-close':'kept'}[phase];assert(mode,'Unknown stock signed selection proof phase');
 const samePath=(a,b)=>process.platform==='win32'?path.normalize(a).toLowerCase()===path.normalize(b).toLowerCase():path.normalize(a)===path.normalize(b);
 const ordinary=(p,kind,st=fs.lstatSync(p))=>{
  assert(!st.isSymbolicLink()&&(kind==='file'?st.isFile():st.isDirectory()),'Stock selected path must be an ordinary '+kind);
  assert(samePath(fs.realpathSync.native(p),path.resolve(p)),'Stock selected path changed');
  return st;
 };
 const installed=path.join(dir,'plugin-installed'),parent=path.join(installed,ID),selector=path.join(parent,'.next-start'),receipt=path.join(parent,'.official-external-v1.json');
 for(const p of [dir,installed,parent])ordinary(p,'directory');
 const old=path.join(parent,OLD_SHA+'.dkplugin');assert.equal(ordinary(old,'file').size,OLD_BYTES);assert.equal(sha(fs.readFileSync(old)),OLD_SHA);
 const absent=p=>{try{fs.lstatSync(p);return false}catch(e){if(e.code!=='ENOENT')throw e;return true}};
 if(mode==='old'){
  assert(absent(selector)&&absent(receipt),'Unapproved signed selection or receipt exists');
  const originals=fs.readdirSync(parent).filter(x=>x.endsWith('.dkplugin'));assert(originals.length===1&&originals[0]===OLD_SHA+'.dkplugin','Unexpected stock original archive');
 }else{
  assert.equal(ordinary(selector,'file').size,64);assert.equal(fs.readFileSync(selector,'utf8'),SHA);
  const revisions=path.join(parent,'.revisions');ordinary(revisions,'directory');
  const next=path.join(revisions,SHA+'.dkplugin');assert.equal(ordinary(next,'file').size,BYTES);assert.equal(sha(fs.readFileSync(next)),SHA);
  const size=ordinary(receipt,'file').size;assert(size>0&&size<=32768);
  const row=JSON.parse(fs.readFileSync(receipt,'utf8'));
  assert.deepEqual(Object.keys(row).sort(),['index','previousDigest','schema','selectedDigest','signature','trial']);
  assert.equal(row.schema,1);assert.equal(row.previousDigest,OLD_SHA);assert.equal(row.selectedDigest,SHA);assert.equal(row.trial,mode==='trial');
  assert(Buffer.from(row.index,'base64').equals(publicSigned.descriptor));
  assert.equal(row.signature,publicSigned.sig.toString('utf8').trim());
 }
 console.log('STOCK_SIGNED_SELECTION='+phase+':'+mode);
}
let publicSigned=null;
const exe=path.resolve('src-tauri/target/release/dkds-tauri-desktop.exe');
let child=null,closed=null,expectedVersion=OLD_VERSION;
const nativeEnv={...process.env,WEBVIEW2_USER_DATA_FOLDER:profile};
for(const key of Object.keys(nativeEnv))if(/^DKDS_(TOP_QA|FIXTURE|MAIN_HOT_|PRODUCT_E2E_|SIGN.*PROOF|RESOURCE_WINDOWS_PROOF)/.test(key)||key==='WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')delete nativeEnv[key];
function start(){
 assert(!child,'Previous host not exited');
 child=spawn(exe,[],{env:nativeEnv,stdio:'ignore',windowsHide:false});
 closed=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
}
function native(input,action,args=[]){
 assert(child&&child.pid&&child.exitCode===null,'Exact owned stock host not running');
 try{return command('pwsh',['-NoLogo','-NoProfile','-File',input,'-OwnerPid',String(child.pid),'-Action',action,'-ExpectedVersion',expectedVersion,...args],{timeout:['StockCancelUpdate','StockApproveUpdate'].includes(action)?155000:100000,echo:true});}
 catch(error){throw Error('Stock native action failed: '+action+'; '+error.message);}
}
async function stopDiscardFixture(input){
 const receipt=native(input,'StockCloseWindow',['-Profile',profile]);
 const closeRows=receipt.trim().split(/\r?\n/).filter(row=>row==='STOCK_DKTS_CLOSE=normal-exit'||row==='STOCK_DKTS_CLOSE=discard-fresh-single-tab');
 assert.equal(closeRows.length,1,'Expected exact ordinary close disposition receipt');
 let timer,result;
 try{result=await Promise.race([closed,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),35000);})]);}
 finally{clearTimeout(timer);}
 if(!result){console.log('STOCK_DKTS_CLOSE=exit-timeout');throw Error('Normal stock close timed out after disposition');}
 assert.equal(result.code,0,'Stock host did not close normally');
 console.log('STOCK_DKTS_CLOSE=verified-exit-zero');child=null;closed=null;
}
function savedProjectBytes(target){
 assert(['stock-before-restart.dkds.json','stock-after-restart.dkds.json'].includes(path.basename(target))&&path.dirname(target)===root,'Invalid disposable project path');
 const file=fs.lstatSync(target);
 assert(file.isFile()&&!file.isSymbolicLink()&&fs.realpathSync.native(target).toLowerCase()===path.resolve(target).toLowerCase()&&file.size>0&&file.size<=10*1024*1024,'Unexpected disposable project file');
 const bytes=fs.readFileSync(target),project=JSON.parse(bytes);
 assert.equal(project.format,'dk-data-studio-project');assert.equal(project.schemaVersion,3);
 assert(Array.isArray(project.dataModel?.artifacts),'Actual project Artifact model absent');
 assert.equal(project.dataModel.artifacts.length,0,'Disposable stock proof must not contain acquired measurement data');
 assert(project.plugins&&typeof project.plugins==='object'&&!Array.isArray(project.plugins));
 assert.equal(typeof project.host?.projectId,'string');assert(project.host.projectId.length>0);
 return bytes;
}
async function saveAndStop(input,stage){
 assert(['before-restart','after-restart'].includes(stage));
 const target=path.join(root,'stock-'+stage+'.dkds.json');assert(!fs.existsSync(target),'Disposable Save As target already exists');
 native(input,'StockSaveProject');native(input,'StockSavePicker',['-Profile',target]);
 const until=Date.now()+20000;while(!fs.existsSync(target)&&Date.now()<until)await delay(200);
 const bytes=savedProjectBytes(target);
 native(input,'StockInspectSaved',['-Profile',target]);
 console.log('STOCK_DKTS_SAVE=canonical-new-project-no-measurements');
 const receipt=native(input,'StockCloseClean',['-Profile',target]);assert(receipt.includes('STOCK_DKTS_CLOSE=physical-clean-close'),'Exact clean close receipt absent');
 let timer,result;
 try{result=await Promise.race([closed,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),35000);})]);}
 finally{clearTimeout(timer);}
 if(!result){console.log('STOCK_DKTS_CLOSE=clean-exit-timeout');throw Error('Clean stock close timed out');}
 assert.equal(result.code,0,'Saved stock host did not close normally');
 assert(savedProjectBytes(target).equals(bytes),'Saved disposable project changed during close');
 console.log('STOCK_DKTS_CLOSE=verified-saved-exit-zero');child=null;closed=null;
 return {target,bytes};
}
async function delay(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
(async()=>{
 const profiles=profileRoots();
 assert(profiles.every(p=>!fs.existsSync(p)),'Stock profile already exists; refuse to use it.');
 const installed=profiles[0];
 try{
  publicSigned=await stagePublic();const input=inputScript();
  start();
  native(input,'StockOpenManager');
  native(input,'ClickPluginInstall');
  native(input,'PickHotZip',['-Profile',publicSigned.oldFile]);
  native(input,'ConfirmStockZip');
  native(input,'StockInspectCard');
  selected(installed,'old');
  native(input,'StockSelectSuper');
  native(input,'StockInspectWorkspace');
  native(input,'StockOpenManager');native(input,'StockInspectSuperCard');
  native(input,'StockCheckUpdate');native(input,'StockCancelUpdate');selected(installed,'cancelled');
  // No acknowledgement modal on Cancel. Wait for the actual card's
  // check action to become available again before the independent check.
  native(input,'StockInspectSuperCard');native(input,'StockCheckUpdate');native(input,'StockApproveUpdate');
  native(input,'StockAcknowledgeUpdate');selected(installed,'pending');
  // Running old card remains selected/active until ordinary restart.
  native(input,'StockInspectSuperCard');native(input,'StockInspectWorkspace');
  const firstSaved=await saveAndStop(input,'before-restart');selected(installed,'after-close');
  // Exact ordinary startup of the approved persisted external workbench.
  expectedVersion=VERSION;start();
  native(input,'StockInspectOffline');
  native(input,'StockOpenManager');
  native(input,'StockInspectSuperCard');
  const deadline=Date.now()+80000;let resource=false;
  do{
   native(input,'StockRefresh');await delay(800);
   const observed=native(input,'StockInspectResource');
   if(observed.includes('STOCK_DKTS_RESOURCE=not-local')){resource=true;break;}
   await delay(4000);
  }while(Date.now()<deadline);
  assert(resource,'Actual stock KULT not-local UI status not observed');
  selected(installed,'after-restart');
  assert(savedProjectBytes(firstSaved.target).equals(firstSaved.bytes),'Saved first disposable project changed across restart');
  await saveAndStop(input,'after-restart');selected(installed,'final-close');assert(savedProjectBytes(firstSaved.target).equals(firstSaved.bytes));
  console.log('PASS exact stock signed .272 cancellation preserves original, .273 explicit approval stages immutable receipt, old running SUPER, ordinary restart activates new SUPER and settles receipt; offline/KULT not-local, no instrument operation.');
 }finally{
  if(child&&child.exitCode===null){child.kill();await Promise.race([closed.catch(()=>{}),delay(5000)]);}
  // Hosted account is disposable. Do not recursively remove any KnownFolder
  // profile; only the exclusively created runner-temp proof directory.
  try{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(error){if(!['EBUSY','EPERM','ENOTEMPTY'].includes(error.code))throw error;}
 }
})().catch(error=>{console.error('Stock DKTS proof failed:',error.message);process.exitCode=1;});
