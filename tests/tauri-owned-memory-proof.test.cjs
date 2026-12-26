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
