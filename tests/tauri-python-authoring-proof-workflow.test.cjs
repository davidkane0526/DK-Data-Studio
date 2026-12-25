'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const read=name=>fs.readFileSync(path.resolve(__dirname,'..',name),'utf8');

test('proof is a read-only, exact-branch, opt-in Windows job with no publishing or updater step',()=>{
  const workflow=read('.github/workflows/tauri-python-authoring-proof.yml');
  assert.match(workflow,/permissions:\s*contents: read/);
  assert.match(workflow,/github\.ref == 'refs\/heads\/feat\/tauri-rust-desktop' && \(github\.event_name == 'workflow_dispatch' \|\| contains\(github\.event\.head_commit\.message, '\[python-authoring-proof-once\]'\) \|\| contains\(github\.event\.head_commit\.message, '\[python-authoring-installer-once\]'\) \|\| contains\(github\.event\.head_commit\.message, '\[python-authoring-picker-once\]'\)\)/);
  assert.match(workflow,/runs-on: windows-latest/);
  assert.match(workflow,/cargo \+stable test --locked .* --features top-ci plugin_authoring_source::tests::windows_pinned_resource_authoring_export_acceptance -- --ignored --nocapture --exact/);
  assert.match(workflow,/PASS native Windows Python\/Jupyter authoring/);
  assert.doesNotMatch(workflow,/upload-artifact|create-release|secrets\.|signing|tauri build|gh release/i);
});

test('proof verifies the exact PSF archive before flat no-clobber extraction and passes inventory pin',()=>{
  const stage=read('scripts/fixtures/tauri-python-authoring/stage-official-python.ps1');
  assert.deepEqual(stage.match(/https?:\/\/[^'\s]+/g),['https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip']);
  assert.match(stage,/\$expectedArchive = '[a-f0-9]{64}'/);
  assert.match(stage,/AllowAutoRedirect = \$false/);
  assert.match(stage,/\$count -gt \$maxCompressed/);
  const verify=stage.indexOf('Hash.ToLowerInvariant() -cne $expectedArchive');
  const parse=stage.indexOf('[IO.Compression.ZipFile]::OpenRead');
  const validate=stage.indexOf('$entries.ContainsKey($name)');
  const extract=stage.indexOf('$outputStream = [IO.File]::Open');
  assert(verify>=0&&verify<parse&&parse<validate&&validate<extract);
  assert.match(stage,/\$total -gt \$maxTotal/);
  assert.match(stage,/\$length -gt \$entry\.Length/);
  assert.match(stage,/\$destinationFile, \[IO\.FileMode\]::CreateNew/);
  assert.match(stage,/'LICENSE.txt'/);
  assert.match(stage,/DKDS_TOP_CI_PYTHON_INVENTORY_SHA256=\$inventoryHash/);
});

test('real WebView2 proof isolates each top-ci app profile and exact native ZIP fixture leaf',()=>{
  const workflow=read('.github/workflows/tauri-python-authoring-proof.yml');
  const caseLoop=workflow.indexOf("foreach ($case in @('absent', 'present'))");
  const qa=workflow.indexOf("$env:DKDS_TOP_QA_DIR = Join-Path $caseRoot 'native-zip-fixture'");
  const created=workflow.indexOf('New-Item -ItemType Directory -Path @($env:DKDS_TOP_QA_DIR');
  const launch=workflow.indexOf('Start-Process -FilePath $exe');
  assert(caseLoop>=0&&caseLoop<qa&&qa<created&&created<launch);
  for(const env of ['APPDATA','LOCALAPPDATA','WEBVIEW2_USER_DATA_FOLDER']){
    assert(workflow.indexOf(`$env:${env} = Join-Path $caseRoot`)>=caseLoop);
  }
});

test('unpublished Worker fixture reopens the same generated package without claiming consent',()=>{
  const workflow=read('.github/workflows/tauri-python-authoring-proof.yml');
  const worker=workflow.slice(workflow.indexOf('- name: Run the authored plugin'));
  const smoke=read('tests/fixtures/native-renderers/smoke-tauri-authoring-worker.js');
  assert.match(worker,/'seed', 'reopen'/);
  assert.match(worker,/does not|not a native consent test/);
  assert.match(worker,/\$hash -cne \$seedHash/);
  assert.match(smoke,/registry\.refresh\(\)/);
  assert.match(smoke,/DKDSTasks\.submit\(plugin,task,\{value:4\}/);
  assert.match(smoke,/result\?\.result!==8/);
  assert.match(smoke,/dialogs not exercised/);
});

test('visible CTA proof waits for the original desktop route and Worker reports independently',()=>{
  const smoke=read('tests/fixtures/native-renderers/smoke-tauri-authoring-resource.js');
  const workflow=read('.github/workflows/tauri-python-authoring-proof.yml');
  const settled=smoke.indexOf('deferredPending===false');
  const openMenu=smoke.indexOf("el('#manageMenuBtn').click()");
  const openManager=smoke.indexOf("el('#pluginManagerBtn').click()");
  const visibleManager=smoke.indexOf("visible(el('#pluginManagerPage'))");
  assert(settled>=0&&settled<openMenu&&openMenu<openManager&&openManager<visibleManager);
  assert.match(smoke,/visible\(button\)!==expected/);
  assert.match(workflow,/if: \$\{\{ !cancelled\(\) && steps\.native-window-build\.outcome == 'success' \}\}/);
  assert.doesNotMatch(workflow,/continue-on-error/);
});

test('optional unsigned installer checks exact fixed resources before bundle and actual isolated launch',()=>{
  const workflow=read('.github/workflows/tauri-python-authoring-proof.yml');
  const proof=read('scripts/fixtures/tauri-python-authoring/prove-preview-installer.ps1');
  assert.match(workflow,/preview_installer:[\s\S]*?default: false/);
  assert.match(workflow,/inputs\.preview_installer\) \|\| .*?\[python-authoring-installer-once\]/);
  assert.match(proof,/RUNNER_ENVIRONMENT -ne 'github-hosted'/);
  assert.match(proof,/identifier = 'com\.dk\.datastudio\.authoringinstallerproof'/);
  assert.match(proof,/\$resources\[\$sourceFile\] = "dkds-python-embed\/\$name"/);
  assert.match(proof,/python-3\.14\.11-embed-amd64\.inventory\.json/);
  assert.match(proof,/\$expected\.Contains\('LICENSE\.txt'\)/);
  assert.match(proof,/createUpdaterArtifacts = \$false/);
  assert.match(proof,/--no-sign --no-binary-patching/);
  const staged=proof.indexOf('Assert-ResourceInventory $staged');
  const build=proof.indexOf('cargo +stable build');
  const install=proof.indexOf('Wait-ProofProcess $installers[0].FullName');
  const installed=proof.indexOf('Assert-ResourceInventory $resource');
  const launch=proof.indexOf('Wait-ProofProcess $exe');
  assert(staged>=0&&staged<build&&build<install&&install<installed&&installed<launch);
  assert.match(proof,/authoring-resource-proof-present/);
  assert.match(proof,/Wait-ProofProcess \$uninstall/);
  assert.doesNotMatch(proof,/Write-Output .*\bHash\b|upload-artifact|gh release/i);
});

test('unsigned proof waits for NSIS-owned file deletion and checks the project separately',()=>{
  const proof=read('scripts/fixtures/tauri-python-authoring/prove-preview-installer.ps1');
  const start=proof.indexOf("Wait-ProofProcess $uninstall @('/S')");
  const end=proof.indexOf('PASS unsigned installer',start);
  const cleanup=proof.slice(start,end);
  assert.match(cleanup,/AddSeconds\(20\)/);
  assert.match(cleanup,/Test-Path -LiteralPath \$exe/);
  assert.match(cleanup,/Test-Path -LiteralPath \$uninstall/);
  assert.match(cleanup,/\$inventory\.files \| Where-Object/);
  assert.match(cleanup,/Get-ChildItem -LiteralPath \$resource -Force/);
  assert.match(cleanup,/removed the independent synthetic project sentinel/);
  assert.match(cleanup,/changed the independent synthetic project sentinel/);
  assert.match(cleanup,/left an empty resource directory/);
  assert.doesNotMatch(cleanup,/Remove-Item/);
});

test('UIA discovery observes the exact owned modal and allows only explicit source Cancel',()=>{
  const probe=read('scripts/fixtures/tauri-python-authoring/discover-owned-dialog.ps1');
  assert.match(probe,/RUNNER_ENVIRONMENT -ne 'github-hosted'/);
  assert.match(probe,/ValidateSet\('source','install'\)/);
  assert.match(probe,/ProcessIdProperty,\$AppProcessId/);
  assert.match(probe,/GetWindow\(\$handle,4\) -eq \$main/);
  assert.match(probe,/AddSeconds\(15\)/);
  assert.match(probe,/\$i -lt 160/);
  assert.match(probe,/\$CancelSource -and \$ExpectedDialog -ne 'source'/);
  assert.match(probe,/\$c\.AutomationId -ceq '2'/);
  assert.doesNotMatch(probe,/SendKeys|SendInput|\.SetValue\(|\.CloseMainWindow\(/);
});

test('opt-in source picker driver keeps the trusted CTA and never enters a file or accepts install',()=>{
  const workflow=read('.github/workflows/tauri-python-authoring-proof.yml');
  const driver=read('scripts/fixtures/tauri-python-authoring/prove-native-source-picker.ps1');
  const app=read('src-tauri/src/main.rs');
  assert.match(workflow,/native_source_picker:[\s\S]*?default: false/);
  assert.match(workflow,/Observe and cancel the optional actual native source picker \(no upload\)\s*timeout-minutes: 3/);
  assert.match(driver,/从 Python \/ Jupyter 创建/);
  assert.match(driver,/\$invoke\.Invoke\(\)/);
  assert.match(driver,/-ExpectedDialog source -CancelSource/);
  assert.match(driver,/no file selected and no install consent tested/);
  assert.doesNotMatch(driver,/SendKeys|SendInput|\.SetValue\(|plugin_authoring_install/);
  assert.match(app,/#\[cfg\(all\(windows, feature = "top-ci"\)\)\][\s\S]*?"--authoring-resource-proof-picker"/);
});

test('native picker Cancel requires exact title, class and Rust-owned bounded Win32 ancestry',()=>{
  const probe=read('scripts/fixtures/tauri-python-authoring/discover-owned-dialog.ps1');
  const ipc=read('src-tauri/src/plugin_authoring_ipc.rs');
  assert.match(ipc,/feature = "top-ci"[\s\S]*?window\.hwnd\(\)[\s\S]*?AUTHORING_PICKER_OWNER/);
  assert.match(probe,/depth<8/);
  assert.match(probe,/h=GetWindow\(h,4\)/);
  assert.match(probe,/GetAncestor\(h,3\)==owner/);
  assert.match(probe,/cls\.ToString\(\)=="#32770"/);
  assert.match(probe,/if \(link && root\) found\.Add\(h\)/);
  assert.match(probe,/\$stillOwned\.Count -ne 1 -or \$stillOwned\[0\] -ne \$dialogHandle/);
});

test('Win32 window enumeration uses a native Winapi BOOL callback rather than generic Func',()=>{
  const probe=read('scripts/fixtures/tauri-python-authoring/discover-owned-dialog.ps1');
  assert.match(probe,/\[UnmanagedFunctionPointer\(CallingConvention\.Winapi\)\][\s\S]*?\[return: MarshalAs\(UnmanagedType\.Bool\)\]\s*delegate bool EnumWindowsProc\(IntPtr hwnd, IntPtr lParam\)/);
  assert.match(probe,/\[return: MarshalAs\(UnmanagedType\.Bool\)\]\s*static extern bool EnumWindows\(EnumWindowsProc callback, IntPtr arg\)/);
  assert.doesNotMatch(probe,/EnumWindows\(Func</);
});
