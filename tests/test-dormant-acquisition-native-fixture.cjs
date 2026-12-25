'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),fixtures=path.join(__dirname,'fixtures/native-guard');
const stage=require('./fixtures/native-guard/stage-tauri-native-guard-proof.cjs');
test('actual Store round trip classifies fixture historical raw and preserves unrelated rows',()=>{
 const window={},ctx=vm.createContext({window,console,structuredClone,queueMicrotask});
 for(const f of ['data/edit-memory.js','data/artifact-store.js','data/model.js'])vm.runInContext(fs.readFileSync(path.join(root,'src/core',f),'utf8'),ctx,{filename:f});
 const D=window.DKDSData,tab={artifactStore:D.createStore()};
 stage.seed(D,tab);
 assert(tab.artifactStore.hasProtectedAcquisition(stage.RAW));
 assert(!tab.artifactStore.hasProtectedAcquisition('guard-unrelated'));
 const raw=JSON.parse(JSON.stringify(tab.artifactStore.get(stage.RAW)));
 assert.deepEqual(raw.columns.map(c=>c.values),[[-1,0,2],[-1e-8,0,3e-8]]);
 assert.equal(raw.metadata.fixtureOnly,true);assert.equal(raw.metadata.acquisition.runId,'proof-native-archive');
 assert.deepEqual(raw.rowIds,['guard-a','guard-b','guard-c']);
});
test('exact fresh startup seam seeds only staged normal root before mounting, no action hooks',()=>{
 const factory=(id,source)=>'    '+JSON.stringify(id)+':function(module,exports,require){\n'+source.trimEnd().split('\n').map(line=>'      '+line).join('\n')+'\n    },';
 const input=factory('app/startup',fs.readFileSync(path.join(root,'src/app/modules/startup.js'),'utf8'))+'\n'+factory('app/floating-docks',fs.readFileSync(path.join(root,'src/app/modules/floating-docks.js'),'utf8'));
 const output=stage.instrument(input);
 assert.match(output,/if\(window===window.top&&location.href==="http:\/\/tauri.localhost\/src\/index.html"\)/);
 assert.match(output,/seed\(D,tab\)/);
 assert.match(output,/state\.projectTabs\.push\(initialTab\);state\.activeProjectTabId=initialTab\.id;mountProjectTab\(initialTab\);/);
 assert.doesNotMatch(output,/__dkdsGuard|mcpStart\(|__TAURI__\.core\.invoke|setTimeout\(\(\)=>\{void checkUpdatesOnStartup/);
 assert.throws(()=>stage.instrument(input.replace("else{const initialTab=", "else{ const initialTab=")),/Unique proof staging hook/);
});
test('actual hosted script requires both ordinary MCP authentication and owned physical UI input',()=>{
 const driver=fs.readFileSync(path.join(fixtures,'prove-tauri-native-guard.cjs'),'utf8'),ui=fs.readFileSync(path.join(fixtures,'tauri-native-guard-input.ps1'),'utf8');
 new vm.Script(driver);
 assert.match(driver,/127\.0\.0\.1:8766\/mcp/);
 assert.match(driver,/LocalAddress -cne '127\.0\.0\.1'/);
 assert.match(driver,/data\.artifacts\.remove'\s*,\{id:RAW\}/);
 assert.match(driver,/data\.artifacts\.upsert'\s*,\{artifact:ordinary\(raw,RAW\)\}/);
 assert.match(driver,/await call\('project\.switch',\{id:owner\}\);await sameRaw\(raw\)/);
 assert.match(driver,/await native\('StopMcp'\)/);
 assert.match(ui,/SendInput\(2,input/);assert.match(ui,/GetAncestor\(WindowFromPoint\(p\),2\)==root/);
 assert.match(ui,/访问 Token/);assert.match(ui,/Click \$root \{MainButton @\('启动 MCP','Start MCP'\)\}/);
 assert.doesNotMatch(driver,/--remote-debugging|Runtime\.evaluate|mcp_fixture_probe/);
 assert.doesNotMatch(ui,/InvokePattern|Runtime\.evaluate|Start-Process/);
});

test('native geometry initializes RECT before conditional native read and only closed diagnostics leave driver',()=>{
 const body=fs.readFileSync(path.join(fixtures,'prove-tauri-native-guard.cjs'),'utf8'),native=fs.readFileSync(path.join(fixtures,'tauri-native-guard-input.ps1'),'utf8');
 assert.match(native,/RECT r=new RECT\(\);Require\(Live\(root,pid\)&&GetForegroundWindow\(\)==root&&GetWindowRect\(root,out r\)/);
 assert.match(native,/\$script:ProofPhase='setup-csharp'/);
 assert.match(native,/Write-Output \('NATIVE_GUARD_INPUT='\+\$Action\+':begin'\)\s*try\{/);
 assert.match(native,/err\.GetType\(\)\.FullName -ceq 'System\.Windows\.Automation\.ElementNotAvailableException'/);
 assert.match(native,/if\(!\(NativeTransient \$_\)\)\{throw\}/);
 const diag=native.slice(native.indexOf('function NativeDiagnostic'),native.indexOf("Write-Output ('NATIVE_GUARD_INPUT="));
 assert.doesNotMatch(diag,/\.Message|\.Name|TOKEN|Out-String|ScriptStackTrace/);
 const start=body.indexOf('function nativeReceipts'),end=body.indexOf('async function native',start);assert(start>=0&&end>start);
 const receipts=vm.runInNewContext(body.slice(start,end)+';nativeReceipts');
 const facts='owner=0,root=0,candidate=0,geometry=0,refreshed=0,stable=0,pointOwned=0,runtimeMatch=0,hit=0,clicked=0,presenceVisible=0,settings=0,statusStopped=0,statusError=0,fieldId=0,fieldName=0,maskedEdit=0,fieldEnabled=0,pattern=0,readOnly=0,remote=0,remotePattern=0,remoteBlank=0,valueSet=0,start=0,stop=0,close=0';
 const accepted=['NATIVE_GUARD_INPUT=StartMcp:begin','NATIVE_GUARD_DIAGNOSTIC=StartMcp:phase=setup-csharp:'+facts,'NATIVE_GUARD_INPUT=StartMcp:failed:phase=setup-csharp:kind=csharp:line=60'];
 assert.deepEqual(Array.from(receipts('StartMcp',[...accepted,'raw-secret-token=forbidden','NATIVE_GUARD_INPUT=StartMcp:failed:phase=secret:kind=runtime:line=20','NATIVE_GUARD_DIAGNOSTIC=StartMcp:phase=dispatch:'+facts+'extra'].join('\r\n'))),accepted);
});

test('human toolbar transition waits the actual source idle plus fade, never retries an action or skips the owned hit',async()=>{
 const body=fs.readFileSync(path.join(fixtures,'prove-tauri-native-guard.cjs'),'utf8'),native=fs.readFileSync(path.join(fixtures,'tauri-native-guard-input.ps1'),'utf8');
 const presence=fs.readFileSync(path.join(root,'src/core/host/ai-presence.js'),'utf8');
 assert.match(presence,/const IDLE_MS=20000,HIDE_MS=700/);
 assert.match(presence,/if\(lit&&!active\)idle\(\)/);
 assert.match(body,/const MCP_VISUAL_IDLE_MS=20000\+700\+250/);
 assert.match(body,/if\(method==='tools\/call'\)lastMcpResponseAt=Date.now\(\)/);
 assert.match(body,/await waitForMcpVisualIdle\(\);await native\('StopMcp'\)/);
 
 const a=body.indexOf('async function waitForMcpVisualIdle'),b=body.indexOf('\nlet child=',a);assert(a>=0&&b>a);
 let waits=[],now=1000;const f=vm.runInNewContext(body.slice(a,b)+';waitForMcpVisualIdle',{MCP_VISUAL_IDLE_MS:20950,lastMcpResponseAt:1000,Date:{now:()=>now},delay:async ms=>{waits.push(ms);},console:{log(){}}});
 await f();assert.deepEqual(waits,[20950]);now=22000;await f();assert.deepEqual(waits,[20950]);
 assert.match(native,/McpPresenceVisible[\s\S]*\^MCP · \[A-Za-z0-9_.:-\]\{1,100\} · /);
 assert.match(native,/AwaitMcpVisualIdle[\s\S]*Wait-Exact \{if\(!\(McpPresenceVisible\)\)\{return \$true\}\} 5/);
 assert.match(native,/if\(\$stable -and \(Hit \$fresh \$pt\)\)/);
 assert.match(native,/Fact 'runtimeMatch' \$true;return \$owned/);
 assert.doesNotMatch(native,/Fact 'password'/);
});
