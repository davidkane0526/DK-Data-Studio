'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),{test}=require('node:test');
const src=fs.readFileSync('scripts/prove-tauri-owned-memory.cjs','utf8'),ps=fs.readFileSync('tests/fixtures/tauri-owned-memory/native-ui.ps1','utf8');
test('actual ordinary native memory proof uses independent profiles and exact physical status bar controls only',()=>{
 assert.match(src,/WEBVIEW2_USER_DATA_FOLDER:profile/);
 assert.match(src,/const a1=capture\(a,\{open:true\}\),b1=capture\(b,\{open:true\}\);/);
 assert.match(src,/!b1.includes\(pid\)&&!b0.includes\(pid\)/);
 assert.match(src,/ParseFile\(\$env:DKDS_MEMORY_DRIVER/);
 assert.match(src,/await ordinaryClose\(b\);await ordinaryClose\(a\)/);
 assert.match(ps,/Current.ProcessId -ne \$OwnerPid/);
 assert.match(ps,/ClickPulseManager\(\$root,\[uint32\]\$OwnerPid/);
 assert.match(ps,/ExactDisplayedProfile \$id/);
 assert.match(ps,/Win32_Process -Filter "ProcessId=\$cursor"/);
 assert.match(ps,/未计入共享浏览器、GPU 等/);
 assert.doesNotMatch(src+ps,/Runtime\.evaluate|InvokePattern|SendKeys|Get-Process msedge|Get-CimInstance Win32_Process[\s]*(?:\r?\n|\|)/);
});

test('physical memory button uses the real accessibility title, not the short visible label; terminal diagnostics are closed',()=>{
 const status=fs.readFileSync('src/core/plugins/kernel/modules/project/status.js','utf8');
 assert.match(status,/accessibleName=String\(current.title\|\|current.label\|\|''\)/);
 assert.match(ps,/function MemoryScope\(/);
 assert.match(ps,/\^主进程和已归属 WebView2 渲染进程私有内存/);
 assert.match(ps,/MemoryScope \(\[string\]\$button.Current.Name\)/);
 assert.match(ps,/MEMORY_UI_SHAPE=/);
 const line=ps.split('\n').find(l=>l.includes('MEMORY_UI_SHAPE='));
 assert.doesNotMatch(line,/\$captions|\.Name|\.Message|\$id\b|\$expected/);
});

test('physical UI reads only the current exact root button type and the exact memory panel, no whole-tree repeated scan',()=>{
 assert.match(ps,/AutomationElement\]::AutomationIdProperty,'statusBar'/);
 assert.match(ps,/AutomationElement\]::NameProperty,'应用状态栏'/);
 assert.match(ps,/\$zone.FindAll/);
 assert.match(ps,/AutomationElement\]::AutomationIdProperty,'dkdsMemoryBreakdownPanel'/);
 assert.match(ps,/AutomationElement\]::NameProperty,'内存占用明细'/);
 assert.match(ps,/\$panel.FindAll/);
 assert.match(ps,/MEMORY_EXCEPTION=kind:/);
});

test('independent disposable WebView profile witness admits only exact UDF root or ordinary documented EBWebView child',()=>{
 assert.match(ps,/\$actual -ieq \$want/);assert.match(ps,/Join-Path \$want 'EBWebView'/);
 assert.match(ps,/\$actual -ieq \$embedded/);
 assert.match(ps,/\$item.Attributes -band \[IO.FileAttributes\]::ReparsePoint/);
 assert.doesNotMatch(ps,/\$actual\.StartsWith\(\$want/);
});
