'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const stage=require('./stage-tauri-top-actual-ui.cjs'),phase=require('./stage-tauri-top-phase-benchmark.cjs'),runner=require('./benchmark-tauri-top-phases.cjs');
const read=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
test('hosted click stage observes trusted real Activity UI and leaves launch callback/product transport unchanged',()=>{
 const s=stage.native(phase.native(read('src-tauri/src/main.rs')));
 assert.ok(s.includes('trusted_ui_click:bool,menu_clicks:u8'));assert.ok(s.includes('!sample.trusted_ui_click||sample.menu_clicks>1'));assert.ok(s.includes('local_main(&window)?;top_benchmark_root(&app)?;'));
 const generated='({\n'+['dedicated-plugin-windows','startup','floating-docks'].map(id=>'    '+JSON.stringify('app/'+id)+':function(module,exports,require){\n'+read('src/app/modules/'+id+'.js').replace(/\n$/,'').split('\n').map(r=>'      '+r).join('\n')+'\n    },').join('\n')+'\n});';
 const js=stage.generated(phase.generated(generated));assert.doesNotThrow(()=>new Function(js));
 assert.ok(js.includes('!e.isTrusted'));assert.ok(js.includes('document.hasFocus()'));assert.ok(js.includes('document.addEventListener("click",onUiClick,true)'));
 assert.ok(!js.includes('for(let i=0;i<150;i++){main=await invoke'));assert.ok(!js.includes('require("./dedicated-plugin-windows").openPluginActivityWindow("ter")'));
 assert.ok(js.indexOf('const {activity,...childPhases}=child;')<js.indexOf('const mode=await invoke("top_benchmark_mode")'));
 assert.ok(js.includes('const result=await openTauriActivityWindow(native,tab,activityId)'));
 const ps=read('scripts/tauri-top-actual-ui-click.ps1');
 assert.ok(ps.includes('workspace-ready\\t'));assert.ok(ps.includes('GetWindowThreadProcessId'));assert.ok(ps.includes('GetAncestor($hit,2) -ne $hwnd'));assert.ok(ps.includes('GetForegroundWindow() -ne $hwnd'));assert.ok(ps.includes('TryGetClickablePoint'));assert.ok(ps.includes('mouse_event(2'));assert.ok(!ps.includes('InvokePattern.Invoke'));assert.ok(!ps.includes('SetValuePattern'));assert.ok(!ps.includes('DOM dispatchEvent'));
 const runnerText=read('scripts/benchmark-tauri-top-phases.cjs');assert.ok(!runnerText.includes('ExecutionPolicy'));
});
test('actual native input clocks and trusted/no-pre-Ready-mode proof reject wrong scope, route and timing',()=>{
 const value={trustedUiClick:true,menuClicks:1},raw='workspace-ready\t100\t1000\ntop-fixture-mode-enter\t210\t1000\ntop-fixture-mode-enter\t220\t1000\n',native={'open-entry':150,'ready-window-visible':200};
 const witness={failed:false,code:0,value:{ownerPidVerified:true,rootHitVerified:true,focusRequested:false,menuClickUnixMs:1110,terClickUnixMs:1120}};
 assert.deepEqual(runner.verifyActualUiClick(value,raw,native,100,witness),{workspaceToActualClickMs:20,actualClickToNativeOpenMs:30,actualClickToNativeReadyMs:80,menuClicks:1,menuToTerMs:10,focusRequested:false,ownerPidVerified:true,rootHitVerified:true,trustedUiClick:true});
 assert.throws(()=>runner.verifyActualUiClick({...value,trustedUiClick:false},raw,native,100,witness));
 assert.throws(()=>runner.verifyActualUiClick({...value,menuClicks:0},raw,native,100,witness));
 assert.throws(()=>runner.verifyActualUiClick(value,raw,native,100,{...witness,value:{...witness.value,rootHitVerified:false}}));
 assert.throws(()=>runner.verifyActualUiClick(value,raw,native,100,{...witness,value:{...witness.value,terClickUnixMs:1090}}));
 assert.throws(()=>runner.verifyActualUiClick(value,raw.replace('210\t1000','190\t1000'),native,100,witness));
});
