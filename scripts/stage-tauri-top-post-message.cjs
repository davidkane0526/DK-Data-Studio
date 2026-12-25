'use strict';
// Disposable hosted-only comparison, using Tauri's own authenticated fallback transport.
const fs=require('node:fs'),path=require('node:path');
const {factory}=require('../tests/fixtures/native-proofs/stage-tauri-top-checkpoint-proof.cjs');
function one(s,a,b){if(s.split(a).length!==2)throw Error('PostMessage fixture seam drift: '+a);return s.replace(a,b);}
function selectStartupRoute(w,message){
 if(w!==w.top||w.__TAURI_INTERNALS__?.__TAURI_PATTERN__?.pattern!=='brownfield')return null;
 const m=w.__TAURI_INTERNALS__.metadata,wl=m?.currentWindow?.label,vl=m?.currentWebview?.label;
 if(typeof wl!=='string'||wl!==vl||!message||typeof message.cmd!=='string')return null;
 const plain=x=>x!==null&&typeof x==='object'&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
 const empty=x=>x==null||plain(x)&&Object.keys(x).length===0;
 if(!empty(message.options))return null;
 const noArgs=empty(message.payload),state=plain(message.payload)&&Object.keys(message.payload).length===1&&message.payload.action==='state';
 if(w.location.href==='http://tauri.localhost/src/index.html?dkdsNativeOwner=1'&&wl==='main'){
   if(message.cmd==='main_window_chrome'&&state)return 'mainState';
   if(message.cmd==='top_benchmark_mode'&&noArgs)return 'mainMode';
 }
 if(w.location.href==='http://tauri.localhost/src/plugin-window/index.html'&&wl.startsWith('dkds-top-')){
   if(message.cmd==='activity_window_control'&&state)return 'state';
   if(noArgs&&message.cmd==='appearance_get')return 'appearance';
   if(noArgs&&message.cmd==='activity_window_bootstrap')return 'bootstrap';
   if(noArgs&&message.cmd==='activity_window_ready')return 'ready';
 }
 return null;
}
function render(protocol,processor){
 let s=protocol.replace(/\r\n/g,'\n');
 const proc=processor.replace(/\r\n/g,'\n');
 if(!proc.includes('const SERIALIZE_TO_IPC_FN =')||!proc.includes('JSON.stringify(message,'))throw Error('Pinned Tauri processor drift');
 s=one(s,'__TEMPLATE_invoke_key__','__INVOKE_KEY__');
 s=one(s,'__RAW_process_ipc_message_fn__',proc.trim());
 s=one(s,'__TEMPLATE_os_name__','"windows"');
 s=one(s,'__TEMPLATE_fetch_channel_data_command__','"plugin:__TAURI_CHANNEL__|fetch"');
 s=one(s,'  function sendIpcMessage(message) {',
 '  const selectStartupRoute='+selectStartupRoute.toString()+'\n'+
 '  const witness={mainState:0,mainMode:0,state:0,appearance:0,bootstrap:0,ready:0};\n'+
 '  Object.defineProperty(window,"__DKDSHostedPostWitness",{value:()=>({...witness})});\n'+
 '  function sendIpcMessage(message) {\n    const selected=selectStartupRoute(window,message);');
 s=one(s,'      !customProtocolIpcFailed\n','      !selected && !customProtocolIpcFailed\n');
 s=one(s,'      // otherwise use the postMessage interface','      // otherwise use the postMessage interface\n      if(selected){if(witness[selected]>=150)throw Error("Hosted startup transport witness bound");witness[selected]++;}');
 s=one(s,'customProtocolIpcBlocked: customProtocolIpcFailed','customProtocolIpcBlocked: customProtocolIpcFailed || selected!==null');
 if(s.includes('__TEMPLATE_')||s.includes('__RAW_')||s.split('__INVOKE_KEY__').length!==2||
    !s.includes("'Tauri-Invoke-Key', __TAURI_INVOKE_KEY__")||!s.includes('window.ipc.postMessage(data)')||
    !s.includes('payload,\n        __TAURI_INVOKE_KEY__'))throw Error('Pinned authenticated Tauri bridge drift');
 return s;
}
function native(s){
 s=one(s,'    let builder = tauri::Builder::default();','    let builder = tauri::Builder::default();\n    let builder = if std::env::var("DKDS_TOP_BENCH_MODE").as_deref()==Ok("B") {\n        assert!(cfg!(windows)&&std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted"),"Hosted transport fixture only");\n        startup_trace::mark("top-post-message-treatment");\n        builder.invoke_system(include_str!("top-post-message-template.js"))\n    }else{builder};');
 s=one(s,'struct MainPoll{fixture_start:u64,','struct MainPoll{post_state_count:u64,post_mode_count:u64,negative_checks:[bool;3],negative_ms:u64,fixture_start:u64,');
 return one(s,' let mode=top_benchmark_mode(app.clone(),window)?;',' let mode=top_benchmark_mode(app.clone(),window)?;\n if p.negative_checks!=[true;3]||p.negative_ms>120_000||p.post_state_count>150||p.post_mode_count>1||(mode=="B"&&(p.post_state_count<p.state_calls||p.post_mode_count!=1))||(mode=="A"&&(p.post_state_count!=0||p.post_mode_count!=0)){return Err("Invalid hosted transport witness".into());}');
}
function generated(s){
 const patch=(a,b)=>{s=factory(s,'app/startup',a,b);};
 patch('      await invoke("top_benchmark_report",{sample:{mode,workspaceMs:main.workspaceMs,firstShownMs:main.firstShownMs,mainPoll:{fixtureStart,stateCalls,firstStateBegin,firstStateEnd,lastStateBegin,lastStateEnd,modeBegin,modeEnd},',
 '      const post=window.__DKDSHostedPostWitness?.()??{mainState:0,mainMode:0};\n'+
 '      // Negative witnesses after actual Ready/frame; not included in first-open time.\n'+
 '      await pause(200);const negativeStart=performance.now();\n'+
 '      const rejected=(name,args)=>invoke(name,args).then(()=>false,()=>true);\n'+
 '      const negativeChecks=await Promise.all([rejected("activity_window_bootstrap"),rejected("main_window_chrome",{action:"fixture-invalid-state"}),rejected("dkds_hosted_unknown_probe")]);\n'+
 '      const negativeMs=Math.round(performance.now()-negativeStart);\n'+
 '      await invoke("top_benchmark_report",{sample:{mode,workspaceMs:main.workspaceMs,firstShownMs:main.firstShownMs,mainPoll:{postStateCount:post.mainState,postModeCount:post.mainMode,negativeChecks,negativeMs,fixtureStart,stateCalls,firstStateBegin,firstStateEnd,lastStateBegin,lastStateEnd,modeBegin,modeEnd},');
 return s;
}
function readPinned(){
 const cargo=process.env.CARGO_HOME||path.join(process.env.USERPROFILE,'.cargo');
 const registry=path.join(cargo,'registry','src');
 const dirs=fs.readdirSync(registry,{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>path.join(registry,x.name,'tauri-2.13.1')).filter(x=>fs.existsSync(path.join(x,'scripts','ipc-protocol.js')));
 if(dirs.length!==1)throw Error('Expected unique Cargo checksum-verified Tauri 2.13.1 source');
 const read=name=>fs.readFileSync(path.join(dirs[0],'scripts',name),'utf8');
 return {protocol:read('ipc-protocol.js'),processor:read('process-ipc-message-fn.js')};
}
function main(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.argv.length!==3)throw Error('Hosted transport fixture only');
 const root=fs.realpathSync(process.argv[2]),temp=fs.realpathSync(process.env.RUNNER_TEMP);
 if(path.dirname(root).toLowerCase()!==temp.toLowerCase()||!/^dkds-top-benchmark-build-[a-f0-9]{32}$/i.test(path.basename(root)))throw Error('Wrong hosted fixture root');
 if(JSON.parse(process.env.TAURI_CONFIG).identifier!=='com.dk.datastudio.topbenchmark')throw Error('Not benchmark app identifier');
 const {protocol,processor}=readPinned(),template=render(protocol,processor);
 new Function(template.replace('__INVOKE_KEY__','"synthetic-test-key"'));
 const edit=(file,fn)=>fs.writeFileSync(file,fn(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')));
 edit('src-tauri/src/main.rs',native);edit('dist/tauri-web/src/generated/runtime/app.js',generated);
 fs.writeFileSync('src-tauri/src/top-post-message-template.js',template,{flag:'wx'});
}
if(require.main===module)main();
module.exports={selectStartupRoute,render,native,generated,readPinned};
