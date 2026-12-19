'use strict';
// Cross-platform source contract for the independently exercised Windows fixture.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

const windows=read('.github/workflows/build-windows.yml');
const probe=read('tools/windows/PackagedShutdownProbe.cs');
const smoke=read('tools/windows/test-packaged-shutdown.ps1');
const fixture=read('tools/windows/test-packaged-shutdown-probe-fixtures.ps1');
const chrome=read('src/app/modules/window-chrome.js');
const preload=read('desktop/preload.js');
const main=read('desktop/main.js');

const start=windows.indexOf('- name: Verify isolated Desktop shutdown probe fixtures');
const gate=windows.indexOf('- name: Verify packaged Desktop process tree exits');
const end=windows.indexOf('- name: Stage Windows artifacts');
assert(start>=0&&start<gate&&gate<end&&end<windows.indexOf('- name: Sign Windows packages with the pinned certificate'));
const smokeStep=windows.slice(gate,end), fixtureStep=windows.slice(start,gate);
assert.match(fixtureStep,/timeout-minutes: 3/);
assert.match(fixtureStep,/node tests\/test-windows-packaged-shutdown-probe\.js/);
assert.match(fixtureStep,/test-packaged-shutdown-probe-fixtures\.ps1/);
assert.match(smokeStep,/timeout-minutes: 4/);
assert.deepEqual([...smokeStep.matchAll(/test-packaged-shutdown\.ps1' -ExecutablePath (\$runtime|\$portable\.FullName) -StartupTimeoutSeconds (25|45) -ExitTimeoutSeconds (12|15)( -CommandCloseSmoke)?/g)].map(m=>m.slice(1,5)),[
  ['$runtime','25','12',undefined],['$portable.FullName','45','15',undefined],['$runtime','25','12',' -CommandCloseSmoke']
]);

const assign=probe.indexOf('if (!AssignProcessToJobObject');
assert(assign>probe.indexOf('if (!CreateProcessW')&&assign<probe.indexOf('if (ResumeThread('));
assert.match(probe,/CreateSuspended, IntPtr\.Zero/);
assert.match(probe,/limits\.Basic\.LimitFlags = KillOnJobClose;/);
assert.doesNotMatch(probe,/Breakaway|Get-CimInstance|Stop-Process/);
assert.match(probe,/TerminateProcess\(info\.Process, 1\);/);
assert.match(probe,/IsProcessInJob\(process, Job\(\), out contained\) && contained/);
assert.match(probe,/GetProcessTimes\(process, out creation,/);
assert.match(probe,/start != expected\.CreationTime/);
assert.match(probe,/GetCounts\(\)\.Active == 0/);
assert.match(probe,/Stopwatch\.StartNew\(\)/);
assert.match(probe,/PostMessageW\(expected\.Handle, WmClose/);
assert.doesNotMatch(smoke,/Get-CimInstance|Stop-Process|taskkill|Start-Process/);
assert.match(smoke,/WaitForWindow\('DK Data Studio\.exe'/);
assert.match(smoke,/if \(\$CommandCloseSmoke\) \{\s*Write-Host "Waiting for renderer titlebar close command[^\n]*\n\s*\} else \{[\s\S]*?\.RequestClose\(\$window\)/);
assert.match(smoke,/if \(-not \$probe\.WaitForEmpty\(\$ExitTimeoutSeconds \* 1000\)\)[\s\S]*?throw "Residual owned application processes/);
assert(smoke.indexOf('WaitForEmpty(')<smoke.indexOf('$probe.Dispose()'));
assert.match(smoke,/DKDS_WINDOW_COMMAND_CLOSE_SMOKE = '1'/);
assert.match(preload,/shutdownSmokeMode: process\.env\.DKDS_WINDOW_COMMAND_CLOSE_SMOKE === '1'/);
assert.match(main,/shutdownRuntime\.requestQuit\('primary-window-command'\)/);
assert.match(chrome,/if\(smokeMode\)\{[^\n]*setTimeout\(\(\)=>void api\.closeCurrentWindow\(\),1500\)/);
assert.match(fixture,/Spawn-And-Leave \(Spawn-And-Leave \(Hold /);
assert.match(fixture,/WaitForEmpty\(250\)\) \{ throw/);
assert.match(fixture,/WaitForEmpty\(8000\)/);
assert.match(fixture,/if \(\$outside\.HasExited\) \{ throw/);
assert.match(fixture,/WaitForExit\(8000\)/);
console.log('Windows packaged shutdown probe source contract PASS (three unchanged close paths; native negative and positive fixtures required before signing)');
