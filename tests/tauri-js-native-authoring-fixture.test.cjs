'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const script=read('scripts/fixtures/tauri-js-authoring/prove-native-save-as.ps1');
test('hosted native chooser uses the exact synthetic SDK fixture bytes',async()=>{
 const manifestText=script.match(/^\$manifest='([^']+)'$/m)?.[1];
 const template=script.match(/^\$script="([^"]+)"$/m)?.[1];
 assert.ok(manifestText&&template);
 const manifest=JSON.parse(manifestText),js=template.replace('$manifest',manifestText);
 const scope={window:{location:{hostname:'tauri.localhost',pathname:'/src/index.html',protocol:'http:'},__TAURI__:{core:{invoke:async()=>{throw Error('no IPC during codec proof');}}},DKDSPackageCheck:{sha256Hex:async bytes=>crypto.createHash('sha256').update(bytes).digest('hex')}},TextEncoder,TextDecoder};
 vm.runInNewContext(require('../scripts/tauri-js-authoring-codec.cjs').source(root),scope);
 const bytes=await scope.window.DKDSTauriJsAuthoringCodec.pack({schema:1,manifest,files:{'plugin.js':js}});
 assert.deepEqual(Buffer.from(bytes),Buffer.from(read('tests/fixtures/tauri-js-draft-format2.b64').trim(),'base64'));
});
test('hosted native proof does not substitute a direct stage/export/install IPC',()=>{
 const fixture=read('tests/fixtures/native-renderers/smoke-tauri-js-authoring-native.js');
 assert.doesNotMatch(fixture,/invoke\s*\(\s*['"]plugin_(?:js_draft|zip_install)/);
 assert.match(fixture,/event\.isTrusted===true/);
 assert.match(fixture,/state\?\.active&&state\.source==='external'/);
 assert.match(script,/FindDialog \$main \$titles \$sameProcess/);
 assert.match(script,/Refusing an existing export destination/);
 assert.match(script,/Plugin persisted before reviewed confirmation/);
 assert.match(script,/GITHUB_ACTIONS -cne 'true'/);
 assert.match(script,/DKDS_JS_AUTHORING_RUNNER -cne 'github-hosted'/);
 assert.match(read('src-tauri/src/main.rs'),/#\[cfg\(all\(windows, feature = "top-ci"\)\)\][\s\S]*?authoring-js-native[\s\S]*?smoke-tauri-js-authoring-native\.js/);
});

test('native filename alias is confined to the exact standard combo ancestry',()=>{
 const nested=script.slice(script.indexOf('static bool IsExactNestedFileName('),script.indexOf('public static IntPtr[] NativeFileNameEdits('));
 assert.match(nested,/IsNativeEdit\(dialog,edit\).*GetDlgCtrlID\(edit\)!=0x47c/);
 assert.match(nested,/var combo=GetAncestor\(edit,1\);\s*var host=GetAncestor\(combo,1\);/);
 assert.match(nested,/OwnedChild\(dialog,combo\)&&Text\(combo,true\)=="ComboBox"&&GetDlgCtrlID\(combo\)==0x47c/);
 assert.match(nested,/OwnedChild\(dialog,host\)&&Text\(host,true\)=="ComboBoxEx32"&&GetDlgCtrlID\(host\)==0x47c/);
 assert.match(nested,/IsChild\(host,combo\)&&IsChild\(combo,edit\)/);
 assert.match(script,/rows\.Length!=1\|\|rows\[0\]!=edit\|\|!IsNativeEdit\(dialog,edit\)/);
});
test('native chooser writes only fixture paths and confirms via exact foreground button hit',()=>{
 const native=script.slice(script.indexOf('public static void ChooseNativeFileNames('),script.indexOf('public static IntPtr[] Dialogs('));
 assert.match(native,/RequireNativeFileName\(owner,ownerPid,dialog,pid,titles,edit,saveAs\);[\s\S]*SendEditSet\(edit,0x000C,/);
 assert.equal((native.match(/ReadExactControlText\(edit,2050\)!=value/g)||[]).length,2);
 assert.match(native,/RequireChooserButton\(dialog,labels\)!=button[\s\S]*WindowFromPoint\(p\)!=button[\s\S]*SendInput\(2,/);
 assert.doesNotMatch(native,/SetForegroundWindow|BM_CLICK/);
 assert.match(script,/AssertFixtureFileNames \$value[\s\S]*if\(\$candidate\.Native -ne \[IntPtr\]::Zero\)/);
 assert.match(script,/\$value -cne \('\x22'\+\$manifestFile\+'\x22 \x22'\+\$sourceFile\+'\x22'\)/);
 assert.match(script,/\$value -cne \$target -or \(Test-Path -LiteralPath \$target\)/);
 assert.match(script,/\$value -cne \$target -or -not \(ExactArchive \$target\)/);
 assert.match(script,/\[JsNativeProof\]::ConfirmReviewedInstall\(\$main,\[uint32\]\$process\.Id,\$dialog\)/);
});

test('Save As alias is restricted to the exact custom dialog and native combo item',()=>{
 const alias=script.slice(script.indexOf('static bool IsSaveAsDialog('),script.indexOf('// WinSDK dlgs.h: edt1'));
 assert.match(alias,/Text\(dialog,false\)=="导出 JS 插件草稿"/);
 assert.match(alias,/!IsSaveAsDialog\(dialog\)\|\|!IsNativeEdit\(dialog,edit\)\|\|GetDlgCtrlID\(edit\)!=1001/);
 assert.match(alias,/var combo=GetAncestor\(edit,1\);[\s\S]*OwnedChild\(dialog,combo\)\|\|Text\(combo,true\)!="ComboBox"\|\|GetDlgCtrlID\(combo\)!=0/);
 assert.match(alias,/IsChild\(combo,edit\)&&GetComboBoxInfo\(combo,ref info\)&&info\.hwndCombo==combo&&info\.hwndItem==edit/);
 assert.match(script,/if\(saveAs!=IsSaveAsDialog\(dialog\)\)throw/);
 assert.match(script,/if\(saveAs\)\{if\(IsExactSaveAsFileName\(dialog,h\)\)result\.Add\(h\);continue;\}/);
 assert.match(script,/saveAs&&\(ownerPid!=pid\|\|!IsSaveAsDialog\(dialog\)\)/);
 assert.match(script,/\$saveAs=\$script:phase -ceq 'actual native Save As'/);
 assert.match(script,/\$saveAs -and \(-not \$sameProcess -or \$dialogPid -ne \$process.Id/);
 assert.match(script,/if\(\$saveAs\)\{return \$null\}/);
 assert.match(script,/row\+=">"\+ProbeControl\(parent\)/);
});

test('Save As timeout evidence is fixed, hosted-only, and does not accept a different path',()=>{
 const native=read('src-tauri/src/plugin_authoring_ipc.rs');
 const diagnostic=native.slice(native.indexOf('fn js_export_proof_trace('),native.indexOf('fn picker_proof_trace('));
 assert.match(diagnostic,/#\[cfg\(all\(windows, feature = "top-ci"\)\)\][\s\S]*DKDS_TOP_QA_PHASE[\s\S]*GITHUB_ACTIONS[\s\S]*RUNNER_ENVIRONMENT/);
 assert.match(diagnostic,/js_export_proof_trace\("dialog_requested"\)[\s\S]*blocking_save_file\(\)[\s\S]*js_export_proof_trace\("dialog_accepted"\)/);
 assert.match(diagnostic,/root\.join\("output"\)\.join\("generated\.js\.fixture\.dkplugin"\)/);
 assert.match(diagnostic,/if !exact \{\s*js_export_proof_trace\("path_unexpected"\);\s*return Err/);
 assert.match(diagnostic,/js_export_proof_trace\("name_double_extension"\)|"name_double_extension"/);
 assert.match(diagnostic,/persist_new\(&path, "dkplugin", candidate\.bytes\(\)\)[\s\S]*js_export_proof_trace\("persist_succeeded"\)/);
 assert.match(script,/saveDialogOpen=.*saveDialogForeground=/);
 assert.match(script,/focusBefore=\$script:saveAsFocusBefore;focusAfter=/);
 assert.match(script,/if\(info\.hwndFocus==edits\[0\]\)return "edit"/);
 assert.match(script,/\^JS_EXPORT_PROOF \(/);
 assert.doesNotMatch(diagnostic,/println!\("\{path/);
});

test('native export failure parser has one intact marker filter and fixture cleanup',()=>{
 assert.equal((script.match(/^} finally \{/gm)||[]).length,1);
 assert.equal((script.match(/^  # Only bounded fixed proof labels;/gm)||[]).length,1);
 assert.equal((script.match(/^  Remove-Item -LiteralPath \$root -Recurse -Force/gm)||[]).length,1);
 assert.match(script,/^\s*Get-Content -LiteralPath \$stdout \| Where-Object \{\$_ -cmatch '\^JS_EXPORT_PROOF \(dialog_requested\|dialog_cancelled\|dialog_accepted\|not_local_path\|name_expected\|name_double_extension\|name_other\|path_unexpected\|path_expected\|path_lexical_expected\|path_lexical_other\|parent_canonical_expected\|parent_canonical_other\|parent_canonical_unavailable\|lease_rejected\|persist_failed\|persist_succeeded\)\$'\} \| Select-Object -Last 12$/m);
});

test('Save As types only the verified exact focused edit, and accepts only the canonical fixture parent',()=>{
 const typing=script.slice(script.indexOf('static void TypeSaveAsFilename('),script.indexOf('public static void ChooseNativeFileNames('));
 assert.match(typing,/RequireNativeFileName\(owner,ownerPid,dialog,pid,titles,edit,true\)/);
 assert.equal((typing.match(/SaveAsFocus\(dialog\)!="edit"/g)||[]).length,3);
 assert.match(typing,/Marshal\.SizeOf<KEYINPUT>\(\)!=Marshal\.SizeOf<INPUT>\(\)/);
 assert.match(typing,/GetAsyncKeyState\(key\)&0x8000/);
 assert.match(typing,/new List<KEYINPUT>\{Key\(0x11,0,0\),Key\(0x41,0,0\),Key\(0x41,0,2\),Key\(0x11,0,2\)\}/);
 assert.match(typing,/foreach\(char ch in value\)\{keys\.Add\(Key\(0,ch,4\)\);keys\.Add\(Key\(0,ch,6\)\);\}/);
 assert.match(typing,/SendKeyboardInput\([\s\S]*ReadExactControlText\(edit,2050\)==value/);
 assert.doesNotMatch(typing,/SendEditSet|SetForegroundWindow/);
 assert.match(script,/if\(saveAs\)TypeSaveAsFilename\(owner,ownerPid,dialog,pid,titles,edit,value\);\s*else\{[\s\S]*SendEditSet/);
 const native=read('src-tauri/src/plugin_authoring_ipc.rs');
 assert.match(native,/actual_parent = path\.parent\(\)\.and_then\(\|parent\| std::fs::canonicalize\(parent\)\.ok\(\)\)/);
 assert.match(native,/expected_parent = expected\.as_ref\(\)[\s\S]*std::fs::canonicalize\(parent\)\.ok\(\)/);
 assert.match(native,/let exact = same_parent && filename == Some\("generated\.js\.fixture\.dkplugin"\);/);
 assert.match(native,/parent_canonical_unavailable"\); false/);
});

test('native install clicks the original stage-aware manager CTA label and fresh geometry',()=>{
 const manager=read('src/core/plugins/manager-ui.js');
 assert.match(manager,/const installBtn=\$\('#pluginManagerInstallBtn'\)/);
 assert.match(manager,/installBtn\.disabled=!installSupported&&!stage;\s*if\(stage\)installBtn\.textContent='安装 \/ 更新 ZIP';/);
 assert.match(script,/ClickButton \$main '安装 \/ 更新 ZIP'/);
 assert.doesNotMatch(script,/ClickButton \$main '安装插件'/);
 const click=script.slice(script.indexOf('function ClickButton('),script.indexOf('function FindDialog('));
 assert.match(click,/\$script:phase -ceq 'normal native install CTA'/);
 assert.match(click,/\$fresh=Button \$main \$name[\s\S]*\[Windows\.Automation\.Automation\]::Compare\(\$button,\$fresh\)[\s\S]*ConfirmProcess \$fresh\.Current\.ProcessId/);
 assert.match(click,/\$button=\$fresh[\s\S]*\$r=\$button\.Current\.BoundingRectangle[\s\S]*\[JsNativeProof\]::Click/);
 const renderer=read('tests/fixtures/native-renderers/smoke-tauri-js-authoring-native.js');
 assert.match(renderer,/clicks\[2\]\[0\]!=='pluginManagerInstallBtn'\|\|clicks\[2\]\[1\]!==true/);
});

test('reviewed install consent asks in the host-owned confirmation window',()=>{
 const stage=read('src-tauri/src/plugin_stage_ipc.rs');
 assert.match(stage,/Plan::New => \("安装插件","安装"/);
 assert.match(stage,/if !ask\(&window,prompt\)\.await\? \{\s*return Ok\(None\);/);
 const proof=script.slice(script.indexOf('static readonly string[] InstallConsentTitle'),script.indexOf('public static IntPtr[] Dialogs('));
 assert.match(proof,/InstallConsentTitle=\{"安装插件 ZIP"\}/);
 assert.match(proof,/InstallConsentOk=\{"OK","&OK","确定","确定\(O\)","确定\(&O\)"\}/);
 assert.match(proof,/InstallConsentCancel=\{"Cancel","&Cancel","取消","取消\(C\)","取消\(&C\)"\}/);
 const pair=proof.slice(proof.indexOf('static IntPtr[] RequireInstallConsentButtons('),proof.indexOf('static void RequireInstallConsentRoot('));
 assert.match(pair,/kind=="ok"&&ok==IntPtr.Zero/);
 assert.match(pair,/kind=="cancel"&&cancel==IntPtr.Zero/);
 assert.match(pair,/else throw new InvalidOperationException\("Unexpected native install consent button."\)/);
 assert.match(pair,/count!=2\|\|ok==IntPtr.Zero\|\|cancel==IntPtr.Zero\|\|ok==cancel/);
 assert.doesNotMatch(pair,/GetDlgCtrlID/);
 assert.match(proof,/Pid\(owner\)!=pid\|\|Pid\(dialog\)!=pid/);
 assert.match(proof,/dialogs\.Length!=1\|\|dialogs\[0\]!=dialog/);
 assert.match(proof,/var buttons=RequireInstallConsentButtons\(dialog\);\s*var button=buttons\[0\]/);
 assert.match(script,/GetDlgCtrlID\(h\)==1&&Text\(h,true\)=="Button"/);
 assert.match(proof,/var fresh=RequireInstallConsentButtons\(dialog\);\s*if\(fresh\[0\]!=button\|\|fresh\[1\]!=buttons\[1\][\s\S]*WindowFromPoint\(p\)!=button[\s\S]*SendInput\(2,/);
 assert.doesNotMatch(proof,/SetForegroundWindow|BM_CLICK|InvokePattern/);
 assert.match(script,/Generated JS[\s\S]*generated\\\.js\\\.fixture[\s\S]*Plugin persisted before reviewed confirmation[\s\S]*ConfirmReviewedInstall/);
});
