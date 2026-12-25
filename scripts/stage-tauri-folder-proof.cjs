'use strict';
const fs=require('node:fs'),path=require('node:path');
const checkpoint=require('../tests/fixtures/native-proofs/stage-tauri-top-checkpoint-proof.cjs');
const mainJS="  void chrome?.workspaceReady?.(timings).catch(()=>{});\n  if(window===window.top&&location.href===\"http://tauri.localhost/src/index.html?dkdsNativeOwner=1\")void(async()=>{\n    const report=stage=>window.__TAURI__.core.invoke(\"checkpoint_fixture_report\",{stage});\n    const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));\n    const wait=async(fn)=>{for(let i=0;i<900;i++){if(fn())return;await pause(100);}throw Error(\"folder fixture wait\");};\n    let phase=\"open\";\n    try{\n      const open=require(\"./project-persistence\").openProject;\n      if(!await open())throw Error(\"A open\");\n      const a=state.projectTabs.find(t=>t.id===state.activeProjectTabId);\n      if(!await open())throw Error(\"B open\");\n      const b=state.projectTabs.find(t=>t.id===state.activeProjectTabId);\n      if(a===b||!a.artifactStore.has(\"prior-A\")||!b.artifactStore.has(\"prior-B\"))throw Error(\"fixture identity\");\n      await report(\"ready\");phase=\"stage\";\n      await wait(()=>state.importDraft.files.length===70&&state.importDraft.files.some(f=>f.inspection));\n      const files=state.importDraft.files;\n      if(state.activeProjectTabId!==b.id||files.some(f=>!f.directoryLazy||!/^dkds-folder-data:\\/\\//.test(f.path)||!/^dkds-folder-source:\\/\\//.test(f.sourcePath))||files.filter(f=>f.inspection).length!==1||files.filter(f=>f.text).length!==1)throw Error(\"not lazy metadata\");\n      await report(\"staged\");phase=\"append\";\n      const imported=()=>b.artifactStore.list({includeTransient:false}).filter(r=>r.metadata?.importedSource===true&&/^row-\\d\\d\\.csv$/.test(r.source?.name||\"\"));\n      await wait(()=>imported().length===70);\n      if(a.artifactStore.size()!==1||!a.artifactStore.has(\"prior-A\")||!b.artifactStore.has(\"prior-B\")||state.activeProjectTabId!==b.id||state.importDraft.files.length!==0)throw Error(\"wrong owner\");\n      for(const row of imported()){\n        const values=row.columns.map(c=>Array.from(c.values||[]));\n        if(row.rowCount!==3||!values.some(v=>JSON.stringify(v)===\"[0,1,2]\")||!values.some(v=>JSON.stringify(v)===\"[-3,-4,-5]\")||!String(row.source.path).startsWith(\"dkds-folder-source://\"))throw Error(\"row values\");\n      }\n      await report(\"done\");\n    }catch(_){await report(\"failed-\"+phase);}\n  })();";
function one(s,a,b){if(s.split(a).length!==2)throw Error('Fixture seam missing: '+a);return s.replace(a,b);}
function native(s){
 s=checkpoint.instrumentMain(s).replaceAll('com.dk.datastudio.topcheckpointproof','com.dk.datastudio.folderproof').replaceAll('dkds-top-checkpoint-','dkds-folder-').replaceAll('DKDS_CHECKPOINT_ROOT','DKDS_FOLDER_ROOT');
 return one(s,'"ready"|"chooser"|"saved"|"done"|"failed"','"ready"|"staged"|"done"|"failed-open"|"failed-stage"|"failed-append"');
}
function stage(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Windows only');
 const overlay=path.resolve(process.argv[2]),temp=fs.realpathSync(process.env.RUNNER_TEMP);
 if(path.dirname(path.dirname(overlay)).toLowerCase()!==temp.toLowerCase()||!/^dkds-folder-build-[a-f0-9]{32}$/i.test(path.basename(path.dirname(overlay))))throw Error('Wrong overlay root');
 const conf=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json','utf8')),main=conf.app.windows.find(row=>row.label==='main');
 if(main?.url!=='src/index.html'||main.visible!==false)throw Error('Wrong main');
 fs.writeFileSync(overlay,JSON.stringify({identifier:'com.dk.datastudio.folderproof',app:{windows:conf.app.windows.map(row=>row===main?{...row,title:'DKDS Disposable Folder Main'}:row)}}),{flag:'wx'});
 const edit=(file,fn)=>fs.writeFileSync(file,fn(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')));
 edit('dist/tauri-web/src/generated/runtime/app.js',s=>checkpoint.factory(checkpoint.factory(s,'app/startup','  void chrome?.workspaceReady?.(timings).catch(()=>{});',mainJS),'app/floating-docks','setTimeout(()=>{void checkUpdatesOnStartup();},2000);','/* Hosted fixture: do not poll production update services. */'));
 edit('src-tauri/src/main.rs',native);
 edit('src-tauri/build.rs',s=>one(s,'"top_fixture_report",','"top_fixture_report", "checkpoint_fixture_report",'));
 edit('src-tauri/capabilities/main-project.json',s=>{const j=JSON.parse(s);j.permissions.push('allow-checkpoint-fixture-report');return JSON.stringify(j);});
}
if(require.main===module)stage();
module.exports={native,mainJS};
