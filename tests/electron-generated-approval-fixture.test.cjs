'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{createHash}=require('node:crypto');
const ROOT=path.resolve(__dirname,'..'),dir=path.join(__dirname,'fixtures');
const source=fs.readFileSync(path.join(dir,'prove-electron-generated-approval.cjs'),'utf8');
const ui=fs.readFileSync(path.join(dir,'electron-generated-approval-native.ps1'),'utf8');
const {normalizePluginPackage}=require('../desktop/plugin-package'),{writePluginPackage,readPluginPackageBytes}=require('../desktop/plugin-package-reader');
const ID='org.example.generated-approval-proof',sha=b=>createHash('sha256').update(b).digest('hex');
test('actual deterministic canonical baseline and generated candidate leave no private or mutable capabilities',()=>{
 const a=source.indexOf('function model(version){'),b=source.indexOf('const old=model(',a);assert(a>=0&&b>a);
 const model=vm.runInNewContext(source.slice(a,b)+';model',{normalizePluginPackage,ID});
 const expected=[['1.0.0','ca9b0db339145bff1782c1376d6cbe61d5f656c58c2fe2f19c66d075942f4fc5'],['1.0.1','b678dd4a5fa94de69d8a9c94523af1afe0ec4432287d28fb696777570b7bb82d']];
 for(const [version,digest] of expected){
  const modelValue=model(version),raw=writePluginPackage(modelValue),view=readPluginPackageBytes(raw);
  assert.equal(raw.length,1105);assert.equal(sha(raw),digest);assert.equal(view.manifest.id,ID);assert.equal(view.manifest.version,version);
  assert.equal(view.manifest.requiresCore.length,0);assert.deepEqual(view.files,modelValue.files);
  assert(writePluginPackage({...modelValue,installedAt:'2026-01-01T00:00:00Z',generatedBy:'native-reviewed-generated'}).equals(raw));
 }
});
test('actual ordinary synthetic raw/derived model uses signed values and preserves lineage',()=>{
 const a=source.indexOf('function synthetic(){'),b=source.indexOf('let snapshots;',a);assert(a>=0&&b>a);
 const synthetic=vm.runInNewContext(source.slice(a,b)+';synthetic',{fs,path,vm,ROOT,structuredClone,console});
 const [raw,derived]=JSON.parse(JSON.stringify(synthetic()));
 assert.deepEqual(raw.columns.map(c=>c.values),[[-.75,1.25],[-1e-7,2e-7]]);
 assert(derived.lineage.parents.includes(raw.id));assert.equal(raw.metadata.importedSource,true);
});
test('dedicated same-owner framework approval, protected loopback isolation and exact UI only',()=>{
 new vm.Script(source);
 assert.match(source,/127\.0\.0\.1:8766\/mcp/);assert.match(source,/Get-NetFirewallRule -PolicyStore ActiveStore/);
 assert.match(source,/0\.0\.0\.0-126\.255\.255\.255/);assert.match(source,/128\.0\.0\.0-255\.255\.255\.255/);
 assert.match(source,/await isolate\(\);[\s\S]*?child=spawn\(electron,\[ROOT,'--user-data-dir='/);
 assert.match(source,/await review\('CancelGenerated'\)/);assert.match(source,/await review\('AcceptGenerated'\)/);
 assert.match(source,/assert\.equal\(canceled\.mtime,before\.mtime\);await preserved\(ids\)/);
 assert.match(source,/await native\('StopMcp'\)/);assert.doesNotMatch(source,/remote-debugging|Runtime\.evaluate|executeJavaScript/);
 assert.match(ui,/mode=="review"&&o==owner&&c=="Chrome_WidgetWin_1"/);
 assert.match(ui,/GetWindow\(root,4\)==owner&&Caption\(root,true\)=="Chrome_WidgetWin_1"&&!IsWindowEnabled\(owner\)/);
 assert.match(ui,/confirmAccept/);assert.match(ui,/confirmCancel/);assert.match(ui,/SHA-256',\$Digest/);
 assert.match(ui,/SendInput\(2,input/);assert.match(ui,/GetAncestor\(WindowFromPoint\(p\),2\)==root/);
 assert.doesNotMatch(ui,/InvokePattern|Runtime\.evaluate|Start-Process/);
});

test('native geometry initializes RECT before conditional native read and only closed diagnostics leave driver',()=>{
 const body=source,native=ui;
 assert.match(native,/RECT r=new RECT\(\);Require\(Live\(root,pid\)&&GetForegroundWindow\(\)==root&&GetWindowRect\(root,out r\)/);
 assert.match(native,/\$script:ProofPhase='setup-csharp'/);
 assert.match(native,/Write-Output \('GENERATED_NATIVE_INPUT='\+\$Action\+':begin'\)\s*try\{/);
 assert.match(native,/err\.GetType\(\)\.FullName -ceq 'System\.Windows\.Automation\.ElementNotAvailableException'/);
 assert.match(native,/if\(!\(NativeTransient \$_\)\)\{throw\}/);
 const diag=native.slice(native.indexOf('function NativeDiagnostic'),native.indexOf("Write-Output ('GENERATED_NATIVE_INPUT="));
 assert.doesNotMatch(diag,/\.Message|\.Name|TOKEN|Out-String|ScriptStackTrace/);
 const start=body.indexOf('function nativeReceipts'),end=body.indexOf('async function native',start);assert(start>=0&&end>start);
 const receipts=vm.runInNewContext(body.slice(start,end)+';nativeReceipts');
 const facts='owner=0,root=0,candidate=0,geometry=0,refreshed=0,stable=0,pointOwned=0,runtimeMatch=0,hit=0,clicked=0,presenceVisible=0,settings=0,statusStopped=0,statusError=0,fieldId=0,fieldName=0,maskedEdit=0,fieldEnabled=0,pattern=0,readOnly=0,remote=0,remotePattern=0,remoteBlank=0,valueSet=0,start=0,stop=0,close=0,overlayVisible=0,managerVisible=0,menuVisible=0,idMatch=0';
 const accepted=['GENERATED_NATIVE_INPUT=StartMcp:begin','GENERATED_NATIVE_DIAGNOSTIC=StartMcp:phase=setup-csharp:'+facts,'GENERATED_NATIVE_INPUT=StartMcp:failed:phase=setup-csharp:kind=csharp:line=60'];
 assert.deepEqual(Array.from(receipts('StartMcp',[...accepted,'raw-secret-token=forbidden','GENERATED_NATIVE_INPUT=StartMcp:failed:phase=secret:kind=runtime:line=20','GENERATED_NATIVE_DIAGNOSTIC=StartMcp:phase=dispatch:'+facts+'extra'].join('\r\n'))),accepted);
});

test('manual manager closes only its own MCP overlay, tracks exact phase and requires a current owned UIA hit',()=>{
 const start=ui.indexOf('function MainNamedControl('),end=ui.indexOf('function ReviewRoot',start);assert(start>=0&&end>start);
 const manager=ui.slice(start,end);
 assert.match(manager,/manual-manager-overlay[\s\S]*Wait-Exact \{if\(!\(McpOverlayPresent\)\)/);
 assert.match(manager,/AutomationId -ceq \$id/);assert.match(manager,/!\$_.Current.AutomationId/);
 assert.match(manager,/manual-manage-trigger[\s\S]*MainNamedControl 'manageMenuBtn' @\('软件管理 ▾','软件管理'\)/);
 assert.match(manager,/manual-manager-item[\s\S]*MainNamedControl 'pluginManagerBtn' @\('插件管理'\)/);
 assert.match(ui,/manual-install-cta';Click \$root \{MainNamedControl 'pluginManagerInstallBtn' @\('安装插件'\)\}/);
 assert.match(ui,/settings-hidden'[\s\S]*Wait-Exact \{if\(!\(McpOverlayPresent\)\)/);
 assert.match(ui,/Fact 'refreshed' \$true[\s\S]*Fact 'stable' \$true[\s\S]*if\(\$stable -and \(Hit \$fresh \$pt\)\)/);
 assert.match(ui,/if\(\(\$node.GetRuntimeId\(\)-join ','\) -ceq \$rid\)\{Fact 'runtimeMatch' \$true;return \$owned\}/);
 assert.match(ui,/Fact 'hit' \$true[\s\S]*GeneratedProofInput\]::Click/);
 assert.doesNotMatch(manager,/InvokePattern|\.Invoke\(|\.click\(|Runtime\.evaluate/);
});

test('human toolbar transition waits the actual source idle plus fade, never retries an action or skips the owned hit',async()=>{
 const body=source,native=ui,presence=fs.readFileSync(path.join(ROOT,'src/core/host/ai-presence.js'),'utf8');
 assert.match(presence,/const IDLE_MS=20000,HIDE_MS=700/);
 assert.match(presence,/if\(lit&&!active\)idle\(\)/);
 assert.match(body,/const MCP_VISUAL_IDLE_MS=20000\+700\+250/);
 assert.match(body,/if\(method==='tools\/call'\)lastMcpResponseAt=Date.now\(\)/);
 assert.match(body,/await waitForMcpVisualIdle\(\);await native\('StopMcp'\)/);
 assert.match(body,/await waitForMcpVisualIdle\(\);await native\('OpenManager'\)/);
 const a=body.indexOf('async function waitForMcpVisualIdle'),b=body.indexOf('\nlet child=',a);assert(a>=0&&b>a);
 let waits=[],now=1000;const f=vm.runInNewContext(body.slice(a,b)+';waitForMcpVisualIdle',{MCP_VISUAL_IDLE_MS:20950,lastMcpResponseAt:1000,Date:{now:()=>now},delay:async ms=>{waits.push(ms);},console:{log(){}}});
 await f();assert.deepEqual(waits,[20950]);now=22000;await f();assert.deepEqual(waits,[20950]);
 assert.match(native,/McpPresenceVisible[\s\S]*\^MCP · \[A-Za-z0-9_.:-\]\{1,100\} · /);
 assert.match(native,/AwaitMcpVisualIdle[\s\S]*Wait-Exact \{if\(!\(McpPresenceVisible\)\)\{return \$true\}\} 5/);
 assert.match(native,/if\(\$stable -and \(Hit \$fresh \$pt\)\)/);
 assert.match(native,/Fact 'runtimeMatch' \$true;return \$owned/);
 assert.doesNotMatch(native,/Fact 'password'/);
});

test('manual native picker diagnostics distinguish exact parent/title and filename stages, cleanup never clicks other dialogs',()=>{
 const main=fs.readFileSync(path.join(ROOT,'desktop/main.js'),'utf8');
 assert.match(main,/dialog\.showOpenDialog\(BrowserWindow\.fromWebContents\(event\.sender\),\{title:'选择 DK Data Studio 插件',properties:\['openFile'\]/);
 assert.match(ui,/mode=="picker"&&o==owner&&c=="#32770"/);
 assert.doesNotMatch(ui,/mode=="picker"&&\(o==owner\|\|o==IntPtr.Zero\)/);
 assert.match(ui,/if\(!samePid&&!parent\)return true/);
 assert.match(ui,/caption=="Open"\|\|caption=="打开"\)openTitle\+\+/);
 assert.match(ui,/samePid&&parent&&dlg&&caption==title/);
 assert.match(ui,/manual-picker-root'[\s\S]*\$dlg=Wait-Exact \{ExactPicker\}/);
 assert.match(ui,/manual-picker-file-edit'[\s\S]*\$selection=Wait-Exact[\s\S]*\$edit=PickerFilenameEdit \$dlg/);
 assert.match(ui,/manual-picker-value'[\s\S]*\$value.SetValue\(\$fixture\)/);
 assert.match(ui,/manual-picker-open'[\s\S]*Click \$dlg \{PickerButton \$dlg 'open'\}/);
 assert.match(ui,/Click \$dlg \{PickerButton \$dlg 'cancel'\}/);
 assert.match(ui,/elseif\(\[GeneratedProofInput\]::OwnerDisabled\(\$root,\[uint32\]\$OwnerPid\)\)\{throw 'Other modal blocks exact picker cleanup\.'\}/);
 assert.match(source,/pickerExpected=true;await native\('PickBaseline'[\s\S]*pickerExpected=false/);
 assert.match(source,/if\(child&&exit===null&&pickerExpected\)\{try\{await native\('CancelPicker'\)/);
 assert.doesNotMatch(ui,/SendKeys|InvokePattern|Runtime\.evaluate/);
 const a=source.indexOf('function nativeReceipts'),b=source.indexOf('async function native',a);
 const receipts=vm.runInNewContext(source.slice(a,b)+';nativeReceipts');
 const exact='GENERATED_PICKER_DIAGNOSTIC=PickBaseline:samePid=1,sameDialog=1,parented=1,parentedDialog=1,exactTitle=1,openTitle=1,exactParentTitle=1,foreignParented=1,expected=1,foregroundExpected=1,ownerDisabled=1,editSeen=1,editLabel=1,editKnownId=1,editNested=1,editCandidate=1,openCandidate=1,cancelCandidate=1,nativeEdit=1,nativeCancel=1';
 assert.deepEqual(Array.from(receipts('PickBaseline',[exact,exact+'raw title','GENERATED_PICKER_DIAGNOSTIC=OpenManager:'+exact.split(':')[1]].join('\n'))),[exact]);
});

test('reuse proven exact native common-dialog filename identity and native Cancel, never arbitrary edit or generic key',()=>{
 assert.match(ui,/if\(!ExactPickerIdentity\(root,dialog,pid\)\)return IntPtr.Zero/);
 assert.match(ui,/OwnerDisabled\(root,pid\)&&Live\(dialog,pid\)&&GetWindow\(dialog,4\)==root&&[\s\S]*Caption\(dialog,true\)=="#32770"&&Caption\(dialog,false\)=="选择 DK Data Studio 插件"/);
 assert.match(ui,/Caption\(h,true\)!="Edit"\)return true/);
 assert.match(ui,/GetDlgCtrlID\(h\);bool matched=id==1148/);
 assert.match(ui,/GetDlgCtrlID\(ancestor\)==1148&&\(cls=="ComboBox"\|\|cls=="ComboBoxEx32"\)/);
 assert.match(ui,/return !limited&&answers.Count==1\?answers\[0\]:IntPtr.Zero/);
 assert.match(ui,/GetGUIThreadInfo\(thread,ref info\)&&info.Focus==edit/);
 assert.match(ui,/Require\(LocalFocus\(root,dialog,edit,pid\),"Native filename focus changed\."\)/);
 assert.match(ui,/SendMessageTimeout\(edit,0x000D[\s\S]*observed.ToString\(\)==fixture/);
 assert.match(ui,/Require\(exact,"Native filename does not match selected fixture\."\)[\s\S]*LocalKeys\(root,dialog,edit,pid,new\[\]\{LocalKey\(0x0D,0,0\),LocalKey\(0x0D,0,2\)\}\)/);
 assert.match(ui,/stillExact\(\)&&WindowFromPoint\(point\)==target&&Hit\(dialog,pid,point\)/);
 assert.match(ui,/OwnedPickerCancel[\s\S]*Caption\(h,true\)!="Button"\|\|GetDlgCtrlID\(h\)!=2/);
 assert.match(ui,/ClickExactPickerChild\(root,dialog,button,pid,point,\(\)=>OwnedPickerCancel\(root,dialog,pid\)==button\)/);
 assert.match(ui,/manual-picker-native-file'[\s\S]*TypeOwnedFileAndOpen\(\$root,\$dlg,\$selection.native,\[uint32\]\$OwnerPid,\$fixture\)/);
 assert.match(ui,/manual-picker-native-cancel'[\s\S]*ClickOwnedPickerCancel\(\$root,\$dlg,\$nativeCancel,\[uint32\]\$OwnerPid\)/);
 assert.doesNotMatch(ui,/SendKeys|InvokePattern|Runtime\.evaluate/);
 assert.match(source,/nativeEdit=\[012\],nativeCancel=\[012\]/);
});
