'use strict';
// Hosted-only Wry tracing overlay, independent of product code and ACL.
const fs=require('node:fs'),path=require('node:path');
const {factory}=require('./stage-tauri-top-checkpoint-proof.cjs');
const PINS={'tauri':'2.13.1','tauri-runtime-wry':'2.14.0','wry':'0.58.2','tracing':'0.1.45','tracing-core':'0.1.37'};
const NEW_PIN={'tracing-attributes':'0.1.32'};
function one(s,a,b){if(s.split(a).length!==2)throw Error('Wry trace fixture seam drift: '+a);return s.replace(a,b);}
function parseLock(text){
 const map={};
 for(const block of text.replace(/\r\n/g,'\n').split(/^\[\[package\]\]$/m).slice(1)){
  const pick=key=>new RegExp('^'+key+' = "([^"]+)"$','m').exec(block)?.[1]??null;
  const name=pick('name'),version=pick('version'),source=pick('source'),checksum=pick('checksum');
  if(!name||!version)throw Error('Invalid lock package');
  const key=[name,version,source??''].join('|');
  if(Object.hasOwn(map,key))throw Error('Duplicate lock package');
  const deps=(block.match(/^dependencies = \[\n([\s\S]*?)^\]/m)?.[1]??'').split('\n').map(row=>/^\s*"([^"]+)",$/.exec(row)?.[1]).filter(Boolean).sort();
  map[key]={name,version,source,checksum,deps};
 }
 return map;
}
function checkPins(map,pins=PINS){for(const [name,version] of Object.entries(pins)){
 const rows=Object.values(map).filter(r=>r.name===name);
 if(rows.length!==1||rows[0].version!==version||rows[0].source!=='registry+https://github.com/rust-lang/crates.io-index'||!/^([0-9a-f]{64})$/.test(rows[0].checksum||''))throw Error('Wry trace pinned dependency changed: '+name);
}}
function manifest(s){
 return one(s,'[dependencies]\n','[dependencies]\n# Disposable hosted Wry phase observer only.\nwry = { version = "=0.58.2", default-features = false, features = ["tracing"] }\ntracing = { version = "=0.1.45" }\ntracing-attributes = "=0.1.32"\n');
}
function native(s){s=one(s,'mod startup_trace;','mod startup_trace;\nmod top_wry_ipc_observer;');return one(s,'    startup_trace::start(launched);','    startup_trace::start(launched);\n    top_wry_ipc_observer::install();');}
function mainPollJs(s){
 const patch=(a,b)=>{s=factory(s,'app/startup',a,b);};
 patch('    let main;','    let main,stateCalls=0,firstStateBegin=0,firstStateEnd=0,lastStateBegin=0,lastStateEnd=0;\n    const fixtureStart=Math.round(performance.now());');
 patch('    for(let i=0;i<150;i++){main=await invoke("main_window_chrome",{action:"state"});if(Number.isSafeInteger(main.workspaceMs)&&Number.isSafeInteger(main.firstShownMs))break;await pause(100);}',
  '    for(let i=0;i<150;i++){\n      lastStateBegin=Math.round(performance.now());if(i===0)firstStateBegin=lastStateBegin;\n      main=await invoke("main_window_chrome",{action:"state"});\n      lastStateEnd=Math.round(performance.now());if(i===0)firstStateEnd=lastStateEnd;stateCalls++;\n      if(Number.isSafeInteger(main.workspaceMs)&&Number.isSafeInteger(main.firstShownMs))break;await pause(100);\n    }');
 patch('    const mode=await invoke("top_benchmark_mode");','    const modeBegin=Math.round(performance.now());\n    const mode=await invoke("top_benchmark_mode");\n    const modeEnd=Math.round(performance.now());');
 patch('      await invoke("top_benchmark_report",{sample:{mode,workspaceMs:main.workspaceMs,firstShownMs:main.firstShownMs,',
  '      await invoke("top_benchmark_report",{sample:{mode,workspaceMs:main.workspaceMs,firstShownMs:main.firstShownMs,mainPoll:{fixtureStart,stateCalls,firstStateBegin,firstStateEnd,lastStateBegin,lastStateEnd,modeBegin,modeEnd},');
 return s;
}
function mainPollNative(s){
 s=one(s,'struct TopBenchmarkSample{mode:String,','struct MainPoll{fixture_start:u64,state_calls:u64,first_state_begin:u64,first_state_end:u64,last_state_begin:u64,last_state_end:u64,mode_begin:u64,mode_end:u64}\n#[derive(serde::Deserialize,serde::Serialize)]\n#[serde(rename_all="camelCase",deny_unknown_fields)]\nstruct TopBenchmarkSample{main_poll:MainPoll,mode:String,');
 return one(s,' let mode=top_benchmark_mode(app.clone(),window)?;',' let p=&sample.main_poll;\n if p.state_calls==0||p.state_calls>150||[p.fixture_start,p.first_state_begin,p.first_state_end,p.last_state_begin,p.last_state_end,p.mode_begin,p.mode_end].into_iter().any(|v|v>120_000)||p.fixture_start>p.first_state_begin||p.first_state_begin>p.first_state_end||p.first_state_begin>p.last_state_begin||p.first_state_end>p.last_state_end||p.last_state_begin>p.last_state_end||p.last_state_end>p.mode_begin||p.mode_begin>p.mode_end||(p.state_calls==1&&(p.first_state_begin!=p.last_state_begin||p.first_state_end!=p.last_state_end)){return Err("Invalid main polling timing witness".into());}\n let mode=top_benchmark_mode(app.clone(),window)?;');
}
function mainChromeNative(s){
 s=one(s,'    local_main(&window)?;\n    if !cfg!(windows) {','    let fixture_state=matches!(&action,Action::State);\n    if fixture_state{crate::startup_trace::mark("top-main-state-entry");}\n    local_main(&window)?;\n    if fixture_state{crate::startup_trace::mark("top-main-state-auth");}\n    if !cfg!(windows) {');
 s=one(s,'    Ok(Some(ChromeState {','    let response=ChromeState {');
 return one(s,'        workspace_ms,\n    }))','        workspace_ms,\n    };\n    if fixture_state{crate::startup_trace::mark("top-main-state-reply");}\n    Ok(Some(response))');
}
function trace(s){
 return s+'\n// Disposable hosted trace anchor; earlier event time, fixed names only.\npub(crate) fn fixture_now_ms()->Option<u64>{TRACE.get().map(|trace|trace.entry.elapsed().as_millis().min(u64::MAX as u128) as u64)}\npub(crate) fn fixture_mark_at(stage:&\'static str,ms:u64){\n if !matches!(stage,"top-wry-appearance-event"|"top-wry-state-event"|"top-wry-bootstrap-event"|"top-wry-ready-event"|"top-wry-main-chrome-event"|"top-wry-main-mode-event"){return;}\n let Some(trace)=TRACE.get()else{return;};\n if ms>180_000||u128::from(ms)>trace.entry.elapsed().as_millis(){return;}\n if let Ok(mut file)=trace.file.lock(){let _=writeln!(file,"{stage}\\t{ms}\\t{}",trace.entry_unix_ms);}\n}\n';
}
function verifyLock(before,after){
 checkPins(before);checkPins(after);checkPins(after,NEW_PIN);
 const added=Object.keys(after).filter(k=>!Object.hasOwn(before,k));
 if(added.length!==1||after[added[0]].name!=='tracing-attributes')throw Error('Unexpected unlocked package change');
 const newDeps=after[added[0]].deps;
 if(newDeps.length!==3||!newDeps.includes('proc-macro2')||!newDeps.includes('quote')||!newDeps.some(d=>d==='syn'||d.startsWith('syn 2.')))throw Error('Unexpected pinned tracing macro dependencies');
 const allowed={
  'dkds-tauri-desktop':['wry','tracing','tracing-attributes'],
  wry:['tracing'],
  tracing:['tracing-attributes'],
  'tracing-core':['once_cell']
 };
 for(const [key,old] of Object.entries(before)){
  const now=after[key];if(!now||now.checksum!==old.checksum)throw Error('Existing dependency version/source/checksum changed: '+old.name);
  const dropped=old.deps.filter(d=>!now.deps.includes(d)),addedDeps=now.deps.filter(d=>!old.deps.includes(d));
  if(dropped.length||addedDeps.some(d=>!(allowed[old.name]||[]).includes(d)))throw Error('Unexpected dependency graph change: '+old.name);
 }
 for(const [name,deps] of Object.entries(allowed)){
   const row=Object.values(after).find(r=>r.name===name);
   if(!row||deps.some(d=>!row.deps.includes(d)))throw Error('Required Wry tracing edge missing: '+name);
 }
 return true;
}
function main(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.argv.length!==4)throw Error('Hosted Wry trace fixture only');
 const action=process.argv[2],root=fs.realpathSync(process.argv[3]),temp=fs.realpathSync(process.env.RUNNER_TEMP);
 if(path.dirname(root).toLowerCase()!==temp.toLowerCase()||!/^dkds-top-benchmark-build-[a-f0-9]{32}$/i.test(path.basename(root)))throw Error('Wrong hosted trace root');
 const baseline=path.join(root,'wry-lock-before.json'),lockPath='src-tauri/Cargo.lock';
 if(action==='--verify-lock'){
   verifyLock(JSON.parse(fs.readFileSync(baseline,'utf8')),parseLock(fs.readFileSync(lockPath,'utf8')));
   console.log('PASS exact prior package identities; only pinned tracing feature edges added.');return;
 }
 if(action!=='--stage')throw Error('Unknown Wry trace stage');
 const locked=parseLock(fs.readFileSync(lockPath,'utf8'));checkPins(locked);
 if(Object.values(locked).some(r=>r.name==='tracing-attributes'))throw Error('Tracing graph changed; review fixture baseline');
 fs.writeFileSync(baseline,JSON.stringify(locked),{flag:'wx'});
 const edit=(file,fn)=>fs.writeFileSync(file,fn(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')));
 edit('src-tauri/Cargo.toml',manifest);edit('src-tauri/src/main.rs',s=>mainPollNative(native(s)));edit('src-tauri/src/startup_trace.rs',trace);
 edit('dist/tauri-web/src/generated/runtime/app.js',mainPollJs);edit('src-tauri/src/main_window_chrome.rs',mainChromeNative);
 fs.copyFileSync(path.join(__dirname,'top-wry-ipc-observer.rs'),'src-tauri/src/top_wry_ipc_observer.rs',fs.constants.COPYFILE_EXCL);
}
if(require.main===module)main();
module.exports={parseLock,checkPins,manifest,native,trace,verifyLock,mainPollJs,mainPollNative,mainChromeNative};
