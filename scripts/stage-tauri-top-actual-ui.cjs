'use strict';
// Hosted-only actual Windows click benchmark. Keep original product transport and page assets.
const fs=require('node:fs'),path=require('node:path');
const {factory}=require('../tests/fixtures/native-proofs/stage-tauri-top-checkpoint-proof.cjs');
function one(s,a,b){if(s.split(a).length!==2)throw Error('Actual UI click fixture seam drift: '+a);return s.replace(a,b);}
function generated(s){
 const patch=(a,b)=>{if(!a.includes('\n'))s=factory(s,'app/startup',a,b);else{const pad=x=>x.split('\n').map(row=>'      '+row).join('\n');s=one(s,pad(a),pad(b));}};
 patch('    let main;\n    for(let i=0;i<150;i++){main=await invoke("main_window_chrome",{action:"state"});if(Number.isSafeInteger(main.workspaceMs)&&Number.isSafeInteger(main.firstShownMs))break;await pause(100);}\n    if(!Number.isSafeInteger(main.workspaceMs)||!Number.isSafeInteger(main.firstShownMs))throw Error("benchmark main readiness");\n    fixturePhase=1;\n    const mode=await invoke("top_benchmark_mode");\n    fixturePhase=2;',
 '    // Actual UIA/OS input is driven by the native workspace-ready trace.\n    // No observer state/mode IPC on the timed launch path.\n    fixturePhase=2;');
 patch('    let child=null,receivedAt=0,started=performance.now();',
 '    let child=null,receivedAt=0,started=null,menuClicks=0,ownerReturnMs=null,trustedUiClick=false;\n    let markClicked,markOpened;\n    const clicked=new Promise(resolve=>{markClicked=resolve;});\n    const opened=new Promise(resolve=>{markOpened=resolve;});\n    const onUiClick=e=>{\n      if(!e.isTrusted||e.button!==0||!(e.target instanceof Element))return;\n      if(e.target.closest("#toolsMenuBtn")){if(started===null)menuClicks++;return;}\n      const button=e.target.closest("button[data-activity-id=\\\"ter\\\"]");\n      if(!button||started!==null||button.disabled||!button.getClientRects().length||!document.hasFocus())return;\n      trustedUiClick=true;started=performance.now();markClicked();\n    };\n    document.addEventListener("click",onUiClick,true);\n    Object.defineProperty(window,"__DKDSTopPhaseOpenResult",{configurable:true,value:result=>{if(started===null||ownerReturnMs!==null)throw Error("Unexpected actual UI owner result");ownerReturnMs=Math.round(performance.now()-started);markOpened(result);}});');
 patch('      if(!ownerNames.includes(name)||Object.hasOwn(owner,name))throw Error("unexpected benchmark owner phase");',
 '      if(started===null||!ownerNames.includes(name)||Object.hasOwn(owner,name))throw Error("unexpected benchmark owner phase");');
 patch('      const result=await require("./dedicated-plugin-windows").openPluginActivityWindow("ter");\n      const ownerReturnMs=Math.round(performance.now()-started);',
 '      await clicked;const result=await opened;\n      if(!trustedUiClick||!Number.isSafeInteger(ownerReturnMs)||menuClicks>1)throw Error("Missing trusted native UI click");');
 patch('      const {activity,...childPhases}=child;\n      fixturePhase=5;',
 '      const {activity,...childPhases}=child;\n      // Report-only IPC runs after actual Ready/frame, not before launch.\n      const main=await invoke("main_window_chrome",{action:"state"});\n      const mode=await invoke("top_benchmark_mode");\n      if(!Number.isSafeInteger(main.workspaceMs)||!Number.isSafeInteger(main.firstShownMs))throw Error("benchmark main readiness");\n      fixturePhase=5;');
 patch('        ownerReturnMs,firstOpenReadyFrameMs:Math.round(receivedAt-started),owner,child:childPhases}});',
 '        trustedUiClick,menuClicks,ownerReturnMs,firstOpenReadyFrameMs:Math.round(receivedAt-started),owner,child:childPhases}});');
 patch('    }finally{delete window.__DKDSTopPhaseMark;bus.close();}',
 '    }finally{delete window.__DKDSTopPhaseMark;delete window.__DKDSTopPhaseOpenResult;document.removeEventListener("click",onUiClick,true);bus.close();}');
 return factory(s,'app/dedicated-plugin-windows','  if(native?.experimentalEnabled)return openTauriActivityWindow(native,tab,activityId);',
 '  if(native?.experimentalEnabled){const result=await openTauriActivityWindow(native,tab,activityId);if(activityId==="ter")window.__DKDSTopPhaseOpenResult?.(result);return result;}');
}
function native(s){
 s=one(s,'struct TopBenchmarkSample{mode:String,','struct TopBenchmarkSample{trusted_ui_click:bool,menu_clicks:u8,mode:String,');
 return one(s,' if pre_invalid||sample.mode!=mode||',' if !sample.trusted_ui_click||sample.menu_clicks>1||pre_invalid||sample.mode!=mode||');
}
function main(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.argv.length!==3)throw Error('Hosted actual UI click fixture only');
 const root=fs.realpathSync(process.argv[2]),temp=fs.realpathSync(process.env.RUNNER_TEMP);
 if(path.dirname(root).toLowerCase()!==temp.toLowerCase()||!/^dkds-top-benchmark-build-[a-f0-9]{32}$/i.test(path.basename(root)))throw Error('Wrong hosted fixture root');
 if(JSON.parse(process.env.TAURI_CONFIG).identifier!=='com.dk.datastudio.topbenchmark')throw Error('Not benchmark app identifier');
 const edit=(file,fn)=>fs.writeFileSync(file,fn(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')));
 edit('src-tauri/src/main.rs',native);edit('dist/tauri-web/src/generated/runtime/app.js',generated);
}
if(require.main===module)main();
module.exports={generated,native};
