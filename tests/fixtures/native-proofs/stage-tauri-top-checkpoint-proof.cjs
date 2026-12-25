'use strict';
// Disposable hosted proof only. Never bundle or publish this overlay.
const fs=require('node:fs'),path=require('node:path');
const APP='com.dk.datastudio.topcheckpointproof';
const nativeHelper="\nfn checkpoint_fixture_root(app:&AppHandle)->Result<PathBuf,String>{\n if app.config().identifier!=\"com.dk.datastudio.topcheckpointproof\"||\n     std::env::var(\"GITHUB_ACTIONS\").as_deref()!=Ok(\"true\")||\n     std::env::var(\"RUNNER_ENVIRONMENT\").as_deref()!=Ok(\"github-hosted\"){return Err(\"Disposable checkpoint proof only\".into());}\n let temp=std::fs::canonicalize(std::env::var_os(\"RUNNER_TEMP\").ok_or(\"Runner temp missing\")?).map_err(|e|e.to_string())?;\n let root=std::fs::canonicalize(std::env::var_os(\"DKDS_CHECKPOINT_ROOT\").ok_or(\"Fixture root missing\")?).map_err(|e|e.to_string())?;\n let name=root.file_name().and_then(|x|x.to_str()).ok_or(\"Invalid fixture directory\")?;\n if root.parent()!=Some(temp.as_path())||!name.strip_prefix(\"dkds-top-checkpoint-\").is_some_and(|tail|!tail.is_empty()&&tail.bytes().all(|b|b.is_ascii_alphanumeric())){return Err(\"Outside disposable checkpoint root\".into());}\n Ok(root)\n}\nfn checkpoint_fixture_pick(app:&AppHandle)->Result<PathBuf,String>{\n static NEXT:std::sync::atomic::AtomicUsize=std::sync::atomic::AtomicUsize::new(0);\n let root=checkpoint_fixture_root(app)?;\n let leaf=match NEXT.fetch_add(1,std::sync::atomic::Ordering::SeqCst){0=>\"A.dkds.json\",1=>\"B.dkds.json\",_=>return Err(\"No more fixture files\".into())};\n let exact=std::fs::canonicalize(root.join(leaf)).map_err(|e|e.to_string())?;\n if exact.parent()!=Some(root.as_path())||exact.file_name().and_then(|x|x.to_str())!=Some(leaf){return Err(\"Fixture file escaped\".into());}\n Ok(exact)\n}\n#[tauri::command]\nfn checkpoint_fixture_report(app:AppHandle,window:WebviewWindow,stage:String)->Result<(),String>{\n local_main(&window)?;\n if !matches!(stage.as_str(),\"ready\"|\"chooser\"|\"saved\"|\"done\"|\"failed\"){return Err(\"Invalid fixture stage\".into());}\n let root=checkpoint_fixture_root(&app)?;\n std::fs::OpenOptions::new().create_new(true).write(true).open(root.join(format!(\"{stage}.flag\"))).map_err(|e|e.to_string())?;\n Ok(())\n}\n";
const mainJS="  void chrome?.workspaceReady?.(timings).catch(()=>{});\n  if(window===window.top&&location.href===\"http://tauri.localhost/src/index.html?dkdsNativeOwner=1\")void (async()=>{\n    const report=stage=>window.__TAURI__.core.invoke(\"checkpoint_fixture_report\",{stage});\n    const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));\n    const wait=async(fn)=>{for(let i=0;i<600;i++){if(fn())return;await pause(100);}throw Error(\"fixture wait\");};\n    const events=new Set(),bus=new BroadcastChannel(\"dkds-checkpoint-proof\");\n    bus.onmessage=({data})=>{if(data===\"auto-ack\"||data===\"save-ack\")events.add(data);};\n    try{\n      const open=require(\"./project-persistence\").openProject;\n      if(!await open())throw Error(\"A failed\");\n      const a=state.projectTabs.find(t=>t.id===state.activeProjectTabId);\n      if(!await open())throw Error(\"B failed\");\n      const b=state.projectTabs.find(t=>t.id===state.activeProjectTabId);\n      if(a===b||!a.artifactStore.has(\"prior-A\")||!b.artifactStore.has(\"prior-B\"))throw Error(\"wrong fixtures\");\n      await require(\"./dedicated-plugin-windows\").openPluginActivityWindow(\"data-center\");\n      switchProjectTab(a.id);\n      await wait(()=>events.has(\"auto-ack\")&&b.artifactStore.has(\"dkts:kxci:checkpoint-fixture-final\"));\n      if(a.artifactStore.has(\"dkts:kxci:checkpoint-fixture-final\")||b.artifactStore.has(\"checkpoint-fixture-generic\")||b.artifactStore.has(\"checkpoint-fixture-transient\"))throw Error(\"premature or foreign merge\");\n      await report(\"ready\");\n      await wait(()=>document.querySelector(\"#projectSaveChoiceDialog:not(.hidden)\"));await report(\"chooser\");\n      await wait(()=>events.has(\"save-ack\")&&b.savedProject?.dataModel?.artifacts?.some(r=>r.id===\"checkpoint-fixture-generic\"));\n      if(state.activeProjectTabId!==a.id||!b.savedProject.dataModel.artifacts.some(r=>r.id===\"prior-B\")||b.savedProject.dataModel.artifacts.some(r=>r.id===\"checkpoint-fixture-transient\"))throw Error(\"wrong persistent owner\");\n      await report(\"saved\");\n      await wait(()=>!window.DKDSTauriActivityHost.hasTab(b.id));\n      if(state.activeProjectTabId!==a.id||!b.artifactStore.has(\"prior-B\")||!b.artifactStore.has(\"checkpoint-fixture-generic\")||a.artifactStore.has(\"checkpoint-fixture-generic\"))throw Error(\"dirty handback\");\n      await report(\"done\");\n    }catch(_){await report(\"failed\");}finally{bus.close();}\n  })();";
const childAdd="\n    if(T&&bootstrap.activityId==='data-center'){\n      const add=(id,transient,done)=>artifactsApi.publish(window.DKDSData.createTable({\n        id,name:id,semanticType:'science.transport.iv',transient,\n        metadata:done?{dktsRun:{finishedAt:'2026-12-22T00:00:00Z',runState:'completed'}}:{},\n        columns:[{id:'v',key:'Vd',role:'x',values:[0,1,2]},\n          {id:'i',key:'Id',role:'y',values:[-3,-4,-5]}]}));\n      add('dkts:kxci:checkpoint-fixture-final',false,true);\n      add('checkpoint-fixture-generic',false,false);\n      add('checkpoint-fixture-transient',true,false);\n      document.body.tabIndex=-1;document.body.focus({preventScroll:true});\n    }";
const childAck="\n        const witness=new BroadcastChannel('dkds-checkpoint-proof');\n        if(rows.some(r=>r.id==='dkts:kxci:checkpoint-fixture-final'))witness.postMessage('auto-ack');\n        if(rows.some(r=>r.id==='checkpoint-fixture-generic'))witness.postMessage('save-ack');\n        setTimeout(()=>witness.close(),100);\n";

function replace(s,a,b){if(s.split(a).length!==2)throw Error('Unique proof seam required: '+a);return s.replace(a,b);}
function factory(runtime,id,needle,replacement){
 const rows=runtime.split('\n'),header='    '+JSON.stringify(id)+':function(module,exports,require){';
 const matches=rows.flatMap((row,i)=>row.replace(/\r$/,'')===header?[i]:[]);
 if(matches.length!==1)throw Error('Expected generated factory '+id);
 const begin=matches[0]+1,end=rows.findIndex((row,i)=>i>=begin&&/^    \},?\r?$/.test(row));
 if(end<begin||rows.slice(begin,end).some(row=>!row.startsWith('      ')))throw Error('Unexpected factory framing');
 const source=rows.slice(begin,end).map(row=>row.slice(6).replace(/\r$/,''));
 const at=source.flatMap((row,i)=>row===needle?[i]:[]);
 if(at.length!==1)throw Error('Missing fixture seed seam');
 source.splice(at[0],1,...replacement.split('\n'));rows.splice(begin,end-begin,...source.map(row=>'      '+row));return rows.join('\n');
}
function instrumentMain(s){
 const signature="async fn project_open(app: AppHandle, window: WebviewWindow, files: State<'_, Projects>) -> Result<Option<ProjectBytes>, String> {\n    local_main(&window)?;";
 s=replace(s,signature,signature+'\n    if app.config().identifier=="com.dk.datastudio.topcheckpointproof" {\n        let picked=checkpoint_fixture_pick(&app)?;\n        let (path,bytes)=files.open(&picked)?;\n        return Ok(Some(ProjectBytes{path:path.to_string_lossy().into(),base64:STANDARD.encode(bytes)}));\n    }');
 s=replace(s,'window_catalog::activity_window_catalog, top_fixture_report,','window_catalog::activity_window_catalog, top_fixture_report, checkpoint_fixture_report,');
 return s+nativeHelper;
}
function childJS(s){
 const paired="    if(T)await T.markActivityWindowReady(spec.artifactHydration==='live'?appendTauriOwnerArtifact:null);\n    else window.electronAPI?.markActivityWindowReady?.({startupProfile});";
 s=replace(s,paired,paired+childAdd);
 const ack="for(const row of rows){artifactUpserts.delete(String(row.id));artifactRemovals.delete(String(row.id));}";
 return replace(s,ack,ack+childAck);
}
function stage(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Windows only');
 const overlay=path.resolve(process.argv[2]),temp=fs.realpathSync(process.env.RUNNER_TEMP);
 if(path.dirname(path.dirname(overlay)).toLowerCase()!==temp.toLowerCase()||!/^dkds-top-checkpoint-build-[a-f0-9]{32}$/i.test(path.basename(path.dirname(overlay))))throw Error('Wrong overlay root');
 const conf=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json','utf8')),main=conf.app.windows.find(row=>row.label==='main');
 if(main?.url!=='src/index.html'||main.visible!==false)throw Error('Wrong main');
 fs.writeFileSync(overlay,JSON.stringify({identifier:APP,app:{windows:conf.app.windows.map(row=>row===main?{...row,title:'DKDS Disposable TOP Checkpoint Main'}:row)}}),{flag:'wx'});
 const edit=(file,fn)=>fs.writeFileSync(file,fn(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')));
 edit('dist/tauri-web/src/generated/runtime/app.js',s=>factory(factory(s,'app/startup','  void chrome?.workspaceReady?.(timings).catch(()=>{});',mainJS),'app/floating-docks','setTimeout(()=>{void checkUpdatesOnStartup();},2000);','/* Hosted fixture: do not poll production update services. */'));
 edit('dist/tauri-web/src/plugin-window/runtime.js',childJS);
 edit('src-tauri/src/main.rs',instrumentMain);
 edit('src-tauri/src/activity_windows.rs',s=>replace(s,'.title(format!("DK Data Studio · {}", spec["title"].as_str().unwrap_or("插件")))','.title("DKDS Disposable TOP Checkpoint Child")'));
 edit('src-tauri/build.rs',s=>replace(s,'"top_fixture_report",','"top_fixture_report", "checkpoint_fixture_report",'));
 edit('src-tauri/capabilities/main-project.json',s=>{const j=JSON.parse(s);j.permissions.push('allow-checkpoint-fixture-report');return JSON.stringify(j);});
}
if(require.main===module)stage();
module.exports={factory,mainJS,instrumentMain,childJS};
