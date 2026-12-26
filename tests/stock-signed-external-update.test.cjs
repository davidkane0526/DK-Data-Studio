'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const source=fs.readFileSync(path.join(__dirname,'../scripts/prove-stock-signed-external-update.cjs'),'utf8');
const ui=fs.readFileSync(path.join(__dirname,'fixtures/stock-signed-external-update/native-ui.ps1'),'utf8');
const consent=fs.readFileSync(path.join(__dirname,'fixtures/stock-signed-external-update/native-consent.ps1'),'utf8');
test('both public signed catalogs are pinned, actual .272 local ZIP only and no arbitrary update bytes',()=>{
 assert.match(source,/await pinned\(CHANNEL\+'latest-recovery.json',536,DESC\)/);
 assert.match(source,/await pinned\(OLD_RELEASE\+'latest-recovery.json',16384,OLD_DESC,false\)/);
 assert.match(source,/await pinned\(OLD_RELEASE\+'latest-recovery.json.sig',5500,OLD_SIG,false\)/);
 assert.match(source,/--baseline-signature',keyFile,oldIndexFile,oldSigFile/);
 assert.match(source,/await pinned\(OLD_RELEASE\+OLD_FILE,OLD_BYTES,OLD_SHA\)/);
 assert.match(source,/PickHotZip',\['-Profile',publicSigned.oldFile\]/);
 assert.equal((source.match(/native\(input,'PickHotZip'/g)||[]).length,1);
});
test('exact old card native physical update and parented complete version digest consent',()=>{
 assert.match(ui,/Only exact old running version/);
 assert.match(ui,/StockNodes \$card.Root \$false 180[\s\S]*IsEnabled[\s\S]*-ceq '检查更新'/);
 assert.match(ui,/StockClick \{ \$button=StockUpdateAction/);
 assert.match(consent,/\$title='更新 DKTS 插件'/);
 assert.match(consent,/\$wantedMessage='从 v0.8.272 更新到 v0.8.273，重启后生效。当前插件及工程数据不变。'/);
 assert.match(consent,/\$wantedId='com.dkts.keithley-4200'/);
 assert.match(consent,/\$wantedDigest='22658473655f982d992849fb65e6cfbd86a6c5c2889f7953e46dc91234d363f3'/);
 assert.match(consent,/OwnedConfirmRoots\(\[uint32\]\$OwnerPid,\$title,\$root\)/);
 assert.match(consent,/\$warningCount -ge 1 -and \$currentCount -ge 1 -and \$digestCount -ge 1 -and \$yes.Count -eq 1 -and \$no.Count -eq 1/);
 assert.match(consent,/\$hit=if\(\$Action -ceq 'StockCancelUpdate'\)\{\$cancelRect\}else\{\$rect\}/);
 assert.match(consent,/ClickOwnedConfirm\(\$root,\$dialog,\[uint32\]\$OwnerPid,\$title,\$hit.Left/);
 assert.match(consent,/Unexpected second signed approval window/);
 assert.doesNotMatch(consent,/InvokePattern|Runtime\.evaluate|SendKeys/);
 assert.match(ui,/请重启 DKTS，v0.8.273 将在重启后启用。/);
 assert.match(ui,/StockClick \{StockUpdateAckButton\}/);
});
test('exact ordered actual old/cancel/new consent, new selection only activates after clean restart',()=>{
 const main=source.slice(source.indexOf('(async()=>{'));
 const sequence=["selected(installed,'old')","native(input,'StockCheckUpdate')","native(input,'StockCancelUpdate')","selected(installed,'cancelled')","native(input,'StockCheckUpdate')","native(input,'StockApproveUpdate')","native(input,'StockAcknowledgeUpdate')","selected(installed,'pending')","native(input,'StockInspectSuperCard')","native(input,'StockInspectWorkspace')","saveAndStop(input,'before-restart')","selected(installed,'after-close')","expectedVersion=VERSION;start()","native(input,'StockInspectOffline')","native(input,'StockInspectSuperCard')","native(input,'StockInspectResource')","selected(installed,'after-restart')","saveAndStop(input,'after-restart')","selected(installed,'final-close')"];
 let i=-1;for(const step of sequence){i=main.indexOf(step,i+1);assert(i>=0,step);}
 assert.equal((main.match(/native\(input,'StockCheckUpdate'\)/g)||[]).length,2);
 assert.equal((main.match(/native\(input,'StockApproveUpdate'\)/g)||[]).length,1);
 assert.doesNotMatch(main,/stopDiscardFixture|StockCloseWindow|不保存退出/);
 assert.match(main,/savedProjectBytes\(firstSaved.target\)\.equals\(firstSaved.bytes\)/);
});
test('native selection strict original before cancel, exact signed trial and keep receipt thereafter',()=>{
 const start=source.indexOf('function selected(dir,phase){'),end=source.indexOf('let publicSigned=',start);
 assert(start>=0&&end>start);
 const old=Buffer.from('old synthetic bytes'),next=Buffer.from('new synthetic bytes'),hash=x=>createHash('sha256').update(x).digest('hex');
 const OLD_SHA=hash(old),SHA=hash(next),ID='com.dkts.keithley-4200',dir=path.resolve('stock-synthetic'),parent=path.join(dir,'plugin-installed',ID),rev=path.join(parent,'.revisions'),selection=path.join(parent,'.next-start'),receipt=path.join(parent,'.official-external-v1.json'),oldFile=path.join(parent,OLD_SHA+'.dkplugin'),nextFile=path.join(rev,SHA+'.dkplugin');
 const publicSigned={descriptor:Buffer.from('fixture catalog'),sig:Buffer.from('fixture signature\n')};
 const nodes=new Map([dir,path.join(dir,'plugin-installed'),parent].map(p=>[p,{folder:true}]));
 nodes.set(oldFile,{bytes:old});
 const get=p=>{if(!nodes.has(p))throw Object.assign(Error('not found'),{code:'ENOENT'});return nodes.get(p)};
 const fs={lstatSync:p=>{let n=get(p);return {isSymbolicLink:()=>!!n.link,isFile:()=>!n.folder,isDirectory:()=>!!n.folder,size:n.bytes?.length||0}},realpathSync:{native:p=>get(p).alias||p},readFileSync:(p,enc)=>enc?get(p).bytes.toString(enc):get(p).bytes,readdirSync:p=>[...nodes.keys()].filter(x=>path.dirname(x)===p).map(x=>path.basename(x))};
 const verify=vm.runInNewContext(source.slice(start,end)+';selected',{assert,path,process,Buffer,fs,sha:hash,OLD_SHA,SHA,OLD_BYTES:old.length,BYTES:next.length,ID,publicSigned,console:{log(){}}});
 verify(dir,'old');verify(dir,'cancelled');
 const row={schema:1,previousDigest:OLD_SHA,selectedDigest:SHA,index:publicSigned.descriptor.toString('base64'),signature:publicSigned.sig.toString().trim(),trial:true};
 const setReceipt=()=>nodes.set(receipt,{bytes:Buffer.from(JSON.stringify(row))});
 nodes.set(selection,{bytes:Buffer.from(SHA)});nodes.set(rev,{folder:true});nodes.set(nextFile,{bytes:next});setReceipt();
 assert.throws(()=>verify(dir,'cancelled'),/Unapproved/);verify(dir,'pending');verify(dir,'after-close');
 assert.throws(()=>verify(dir,'after-restart'));row.trial=false;setReceipt();verify(dir,'after-restart');verify(dir,'final-close');
 row.signature='wrong';setReceipt();assert.throws(()=>verify(dir,'after-restart'));row.signature=publicSigned.sig.toString().trim();setReceipt();
 nodes.get(oldFile).bytes=Buffer.alloc(old.length);assert.throws(()=>verify(dir,'after-restart'));nodes.get(oldFile).bytes=old;
 nodes.get(nextFile).link=true;assert.throws(()=>verify(dir,'final-close'),/ordinary/);
});

test('focus readiness is same exact stock HWND only; physical click outside stale retry',()=>{
 const a=ui.indexOf('function StockFocusState'),b=ui.indexOf('function StockAwait',a);assert(a>=0&&b>a);
 const block=ui.slice(a,b);
 assert.match(block,/AddSeconds\(16\)/);assert.match(block,/\$attempts -lt 4/);
 assert.match(block,/\$state -ceq 'changed'\)\{throw/);
 assert.match(block,/\$state -ceq 'inactive' -and \$attempts -lt 4/);
 assert.match(block,/Focus not acquired for exact owned root\./);
 assert.match(block,/\$err.Message -ceq 'Input root changed\.' -and \$state -ceq 'disabled'/);
 assert.match(block,/STOCK_DKTS_FOCUS='\+\$state\+';attempts='\+\$attempts/);
 const click=block.slice(block.indexOf('function StockClick('));
 assert.match(click,/StockHit \$fresh \$point.X \$point.Y/);
 assert.match(click,/\}catch\{if\(!\(StockTransient \$_\)\)\{throw\}\}\s*if\(\$target\)\{/);
 assert.equal((click.match(/ClickPulseManager\(/g)||[]).length,1);
 assert.doesNotMatch(click,/InvokePattern|SendKeys|Runtime\.evaluate/);
 const native=fs.readFileSync(path.join(__dirname,'fixtures/stock-signed-external-update/native-save.cs'),'utf8');
 assert.match(native,/StockFocusState\(IntPtr root,uint pid\)[\s\S]*Roots\(pid,"DK Data Studio \(Tauri preview\)",IntPtr.Zero\)/);
 assert.match(native,/roots.Length!=1\|\|roots\[0\]!=root\)return "changed"/);
 assert.match(native,/!IsWindowEnabled\(root\)\)return "disabled"/);
 assert.match(native,/GetForegroundWindow\(\)==root\?"foreground":"inactive"/);
});

test('physical check status diagnostics are closed, owner-scoped, and do not retry an authorization action',()=>{
 const block=consent.slice(0,consent.indexOf('# Run exclusively'));
 assert.match(block,/StockSignedProcess \$pidValue/);assert.match(block,/AutomationId -ceq 'statusBarMessage'/);
 assert.match(block,/Current.ProcessId -ne \$OwnerPid/);
 assert.match(block,/StockSignedStatusBucket/);
 assert.match(block,/\$phase -cnotin @\('before-check','after-check','wait-consent','consent-timeout'\)/);
 const output=block.split('\n').find(line=>line.includes("Write-Output ('STOCK_SIGNED_UI="));assert(output);
 assert.doesNotMatch(output,/\$text|\$caption|\$error|\.Name|\.Message/);
 assert.match(ui,/StockSignedDiagnostic 'before-check'\s*StockClick[\s\S]*StockSignedDiagnostic 'after-check'/);
 assert.match(consent,/OwnedConfirmShape\(\[uint32\]\$OwnerPid,\$title,\$root\)/);
 assert.match(consent,/AddSeconds\(135\)/);
 assert.match(source,/timeout:\['StockCancelUpdate','StockApproveUpdate'\].includes\(action\)\?155000:100000/);
});
test('actual PowerShell signed update status classifier emits only fixed buckets',{skip:process.platform!=='win32'},()=>{
 const a=consent.indexOf('function StockSignedStatusBucket('),b=consent.indexOf('function StockSignedUiState',a);
 assert(a>=0&&b>a);
 const ps=consent.slice(a,b)+[
  "if((StockSignedStatusBucket '正在检查 DKTS 插件更新…') -cne 'checking'){throw 'checking'}",
  "if((StockSignedStatusBucket 'DKTS 插件有新版本 v0.8.273') -cne 'available'){throw 'available'}",
  "if((StockSignedStatusBucket '正在验证官方 DKTS 插件 v0.8.273') -cne 'verifying'){throw 'verifying'}",
  "if((StockSignedStatusBucket '检查插件更新失败：当前主程序缺少安全恢复能力，请先更新 DKTS。') -cne 'check-error-recovery'){throw 'recovery'}",
  "if((StockSignedStatusBucket '检查插件更新失败：此入口仅用于 DKDS 外部 DKTS 插件。') -cne 'check-error-scope-app-id'){throw 'app-id'}",
  "if((StockSignedStatusBucket '检查插件更新失败：当前外部插件更新范围不可用。') -cne 'check-error-scope-native-store'){throw 'native-store'}",
  "if((StockSignedStatusBucket '检查插件更新失败：当前已批准的 DKTS 外部插件版本已变化。') -cne 'check-error-scope-native-loaded-identity'){throw 'native-loaded-identity'}",
  "if((StockSignedStatusBucket '检查插件更新失败：当前已批准的 DKTS 外部插件已变化。') -cne 'check-error-scope-script-grant'){throw 'script-grant'}",
  "if((StockSignedStatusBucket '检查插件更新失败：只有当前启用的外部插件可以更新。') -cne 'check-error-scope-activation'){throw 'activation'}",
  "if((StockSignedStatusBucket '检查插件更新失败：当前外部插件版本已变化。') -cne 'check-error-scope-definition'){throw 'definition'}",
  "if((StockSignedStatusBucket '检查插件更新失败：插件更新文档身份无效。') -cne 'check-error-scope-token-shape'){throw 'token-shape'}",
  "if((StockSignedStatusBucket '检查插件更新失败：没有可用的 DKDS 主窗口。') -cne 'check-error-scope-document-unready'){throw 'document-unready'}",
  "if((StockSignedStatusBucket '检查插件更新失败：DKDS 主窗口已变化，请重新检查插件更新。') -cne 'check-error-scope-document-boundary'){throw 'document-boundary'}",
  "if((StockSignedStatusBucket '插件更新失败：无法联系 DKTS 官方插件通道。') -cne 'install-error-network'){throw 'network'}",
  "if((StockSignedStatusBucket '检查插件更新失败：private sentinel') -cne 'check-error-other'){throw 'private'}",
  "if((StockSignedStatusBucket 'unrelated private sentinel') -cne 'other'){throw 'other'}",
  "'closed-signed-status-pass'"
 ].join('\n');
 const result=require('node:child_process').spawnSync('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-Command',ps],{encoding:'utf8',timeout:10000});
 assert.equal(result.status,0);assert.equal(result.stdout.trim(),'closed-signed-status-pass');
});

test('the entire native consent script has one terminal block and parses before building the desktop app',()=>{
 assert.equal((consent.match(/STOCK_SIGNED_CONSENT_FAILURE=/g)||[]).length,1);
 assert.match(consent,/\$visible\.status\.StartsWith\('check-error-scope-'\)/);
 if(process.platform!=='win32')return;
 const child=require('node:child_process');
 const outcome=child.spawnSync('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-Command',
  "$text=[Console]::In.ReadToEnd();$errors=$null;$tokens=$null;[void][System.Management.Automation.Language.Parser]::ParseInput($text,[ref]$tokens,[ref]$errors);if($errors.Count){Write-Output ('parse-errors='+$errors.Count);exit 1};Write-Output 'full-consent-syntax-ok'"],
  {encoding:'utf8',input:consent,timeout:10000});
 assert.equal(outcome.status,0,outcome.stdout);assert.equal(outcome.stdout.trim(),'full-consent-syntax-ok');
});
