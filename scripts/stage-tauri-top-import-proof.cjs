'use strict';
const fs=require('node:fs'),path=require('node:path');
const checkpoint=require('../tests/fixtures/native-proofs/stage-tauri-top-checkpoint-proof.cjs');
const mainJS="  void chrome?.workspaceReady?.(timings).catch(()=>{});\n  if(window===window.top&&location.href===\"http://tauri.localhost/src/index.html?dkdsNativeOwner=1\")void (async()=>{\n    const report=stage=>window.__TAURI__.core.invoke(\"checkpoint_fixture_report\",{stage});\n    const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));\n    const wait=async(fn)=>{for(let i=0;i<600;i++){if(fn())return;await pause(100);}throw Error(\"fixture wait\");};\n    const bus=new BroadcastChannel(\"dkds-top-import-proof\"),events=new Set();\n    bus.onmessage=({data})=>{if(data===\"child-imported\")events.add(data);};\n    let phase=\"open\";\n    try{\n      const open=require(\"./project-persistence\").openProject;\n      if(!await open())throw Error(\"A open\");\n      const a=state.projectTabs.find(t=>t.id===state.activeProjectTabId);\n      if(!await open())throw Error(\"B open\");\n      const b=state.projectTabs.find(t=>t.id===state.activeProjectTabId);\n      if(a===b||!a.artifactStore.has(\"prior-A\")||!b.artifactStore.has(\"prior-B\"))throw Error(\"fixture identity\");\n      phase=\"top\";\n      const opened=await require(\"./dedicated-plugin-windows\").openPluginActivityWindow(\"pulse-sampler-tool\");\n      if(!opened?.label)throw Error(\"no native TOP\");\n      switchProjectTab(a.id);\n      await report(\"ready\");\n      phase=\"scope\";\n      await wait(()=>state.activeProjectTabId===b.id&&state.importDraft.scope?.consumerId===\"com.dkds.tools.pulse-sampler\"&&document.querySelector(\"#importPanel:not(.hidden)\"));\n      const accepts=[\"data.table\",\"science.transport.iv\",\"science.transport.transfer\"];\n      if(JSON.stringify(state.importDraft.scope.accepts)!==JSON.stringify(accepts)||JSON.stringify(state.importDraft.targets)!==JSON.stringify([\"com.dkds.tools.pulse-sampler\"]))throw Error(\"catalog scope mismatch\");\n      await report(\"scoped\");\n      phase=\"append\";\n      const imported=()=>b.artifactStore.list({includeTransient:false}).find(r=>r.metadata?.importedSource===true&&String(r.source?.name||\"\").toLowerCase()===\"fixture.csv\");\n      await wait(()=>imported()&&events.has(\"child-imported\"));\n      const row=imported();\n      if(state.activeProjectTabId!==b.id||a.artifactStore.list().some(r=>r.metadata?.importedSource===true)||a.artifactStore.size()!==1||!a.artifactStore.has(\"prior-A\")||!b.artifactStore.has(\"prior-B\")||!row.metadata.dataAssignments.includes(\"com.dkds.tools.pulse-sampler\")||row.rowCount!==3)throw Error(\"wrong import owner\");\n      const numbers=row.columns.map(c=>Array.from(c.values||[]));\n      if(!numbers.some(v=>JSON.stringify(v)===\"[0,1,2]\")||!numbers.some(v=>JSON.stringify(v)===\"[-3,-4,-5]\"))throw Error(\"imported values mismatch\");\n      await report(\"done\");\n    }catch(_){await report(\"failed-\"+phase);}finally{bus.close();}\n  })();";
const childAdd="\n    if(artifact.metadata?.importedSource===true&&String(artifact.source?.name||'').toLowerCase()==='fixture.csv'){\n      const bus=new BroadcastChannel('dkds-top-import-proof');bus.postMessage('child-imported');setTimeout(()=>bus.close(),100);\n    }";

function one(s,a,b){if(s.split(a).length!==2)throw Error('Fixture seam missing: '+a);return s.replace(a,b);}
function child(s){
 const seam="    artifactStore.add(artifact);\n    // Do not treat imported owner data as a child edit or return it on close.";
 return one(s,seam,"    artifactStore.add(artifact);"+childAdd+"\n    // Do not treat imported owner data as a child edit or return it on close.");
}
function native(s){
 s=checkpoint.instrumentMain(s).replaceAll('com.dk.datastudio.topcheckpointproof','com.dk.datastudio.topimportproof').replaceAll('dkds-top-checkpoint-','dkds-top-import-').replaceAll('DKDS_CHECKPOINT_ROOT','DKDS_IMPORT_ROOT');
 return one(s,'"ready"|"chooser"|"saved"|"done"|"failed"','"ready"|"scoped"|"done"|"failed-open"|"failed-top"|"failed-scope"|"failed-append"');
}
function stage(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Windows only');
 const overlay=path.resolve(process.argv[2]),temp=fs.realpathSync(process.env.RUNNER_TEMP);
 if(path.dirname(path.dirname(overlay)).toLowerCase()!==temp.toLowerCase()||!/^dkds-top-import-build-[a-f0-9]{32}$/i.test(path.basename(path.dirname(overlay))))throw Error('Wrong overlay root');
 const conf=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json','utf8')),main=conf.app.windows.find(row=>row.label==='main');
 if(main?.url!=='src/index.html'||main.visible!==false)throw Error('Wrong main');
 fs.writeFileSync(overlay,JSON.stringify({identifier:'com.dk.datastudio.topimportproof',app:{windows:conf.app.windows.map(row=>row===main?{...row,title:'DKDS Disposable TOP Import Main'}:row)}}),{flag:'wx'});
 const edit=(file,fn)=>fs.writeFileSync(file,fn(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')));
 edit('dist/tauri-web/src/generated/runtime/app.js',s=>checkpoint.factory(checkpoint.factory(s,'app/startup','  void chrome?.workspaceReady?.(timings).catch(()=>{});',mainJS),'app/floating-docks','setTimeout(()=>{void checkUpdatesOnStartup();},2000);','/* Hosted fixture: do not poll production update services. */'));
 edit('dist/tauri-web/src/plugin-window/runtime.js',child);
 edit('src-tauri/src/main.rs',native);
 edit('src-tauri/src/activity_windows.rs',s=>one(s,'.title(format!("DK Data Studio · {}", spec["title"].as_str().unwrap_or("插件")))','.title("DKDS Disposable TOP Import Child")'));
 edit('src-tauri/build.rs',s=>one(s,'"top_fixture_report",','"top_fixture_report", "checkpoint_fixture_report",'));
 edit('src-tauri/capabilities/main-project.json',s=>{const j=JSON.parse(s);j.permissions.push('allow-checkpoint-fixture-report');return JSON.stringify(j);});
}
if(require.main===module)stage();
module.exports={child,native,mainJS};
