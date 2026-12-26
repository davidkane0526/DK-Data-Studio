'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),child=require('node:child_process');
const smoke=fs.readFileSync(path.join(__dirname,'../scripts/smoke-tauri-startup.ps1'),'utf8');
test('production 28 second trace polling has an inclusive final read, and acceptance uses only the actual trace clock',()=>{
 const start=smoke.indexOf('while ($elapsed.Elapsed.TotalSeconds -lt 28)');
 const end=smoke.indexOf('$failurePhase = "frame-acceptance"',start);
 assert.ok(start>=0&&end>start);
 const body=smoke.slice(start,end);
 assert.equal((body.match(/Read-StartupTrace \$traceFile \$stages \$webStages/g)||[]).length,2);
 assert.match(body,/\$readySinceLaunchMs = Assert-StartupDeadline \$entryUtcMs \$launchUtcMs \$stages/);
 assert.match(smoke,/\$readySinceLaunchMs -gt 28000/);
 assert.match(smoke,/\$stages\["custom-frame-shown"\] -gt \$stages\["workspace-ready"\]/);
 assert.match(smoke,/\$process.MainWindowHandle -ne \$firstVisibleHandle/);
 assert.match(smoke,/\$process.ExitCode -ne 0/);
});
test('actual PowerShell deadline helper accepts 27999/28000 ms and rejects a 27965 ms Rust offset when launch offset makes it late',{skip:process.platform!=='win32'},()=>{
 const a=smoke.indexOf('function Assert-StartupDeadline'),b=smoke.indexOf('$requiredStages =',a);
 assert.ok(a>=0&&b>a);
 const script="$ErrorActionPreference='Stop'\n"+smoke.slice(a,b)+[
  "if((Assert-StartupDeadline 100035 100000 @{'workspace-ready'=27964}) -ne 27999){throw 'before'}",
  "if((Assert-StartupDeadline 100035 100000 @{'workspace-ready'=27965}) -ne 28000){throw 'inclusive'}",
  "$denied=$false;try{Assert-StartupDeadline 100036 100000 @{'workspace-ready'=27965}}catch{if($_.Exception.Message -notmatch '28001'){throw};$denied=$true};if(!$denied){throw 'late accepted'}",
  "$denied=$false;try{Assert-StartupDeadline 100000 100000 @{}}catch{$denied=$true};if(!$denied){throw 'missing accepted'}",
  "$denied=$false;try{Assert-StartupDeadline $null 100000 @{'workspace-ready'=100}}catch{$denied=$true};if(!$denied){throw 'no entry accepted'}",
  "'deadline-boundary-pass'"
 ].join('\n');
 const r=child.spawnSync('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',timeout:10000});
 assert.equal(r.status,0,r.stdout);assert.equal(r.stdout.trim(),'deadline-boundary-pass');
});
