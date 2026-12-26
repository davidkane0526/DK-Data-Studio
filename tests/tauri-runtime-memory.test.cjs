'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const adapter=read('src/app/modules/dedicated-plugin-windows.js');
const monitor=read('src/plugins/status-monitor/plugin.js');
function section(source,start,end){
 const i=source.indexOf(start),j=source.indexOf(end,i+start.length);
 assert(i>=0&&j>i);return source.slice(i,j);
}
const getRuntimeStatus=section(adapter,'async function getRuntimeStatus(){','  async function readMonitorStatus');
const primary=section(monitor,'function primaryMemoryBytes(status,memory){','    function renderMemoryPanel');
const apply=section(monitor,'function applyRuntime(status){','    function applyLan');
const synthetic=()=>({runtime:'tauri',memoryScope:'host-only',processCount:1,memory:{privateBytes:110,workingSetBytes:95,peakWorkingSetBytes:120},components:[{id:'tauri:host',type:'host',pid:100,label:'Rust 主进程',privateBytes:110,workingSetBytes:95,peakWorkingSetBytes:120}]});
test('native process counts and JS heap are disjoint, failed polls never reuse stale native totals',async()=>{
 let fail=false,bridgeFails=false;
 const calls=[];
 const window={electronAPI:{getRuntimeStatus:async()=>{if(bridgeFails)throw Error('no JS heap');return {platform:'win32',memory:{jsHeapUsedBytes:40,jsHeapLimitBytes:300,workingSetBytes:40}};}},__TAURI__:{core:{invoke:async(...args)=>{calls.push(args);if(fail)throw Error('native absent');return synthetic();}}}};
 const get=vm.runInNewContext(getRuntimeStatus+'\ngetRuntimeStatus',{window,tauriPreview:true});
 let host=await get();assert.equal(host.memory.privateBytes,110);assert.equal(host.memory.jsHeapUsedBytes,40);assert.equal(host.components.length,1);
 fail=true;const fallback=await get();assert.equal(fallback.memoryScope,'js-only');assert.equal(fallback.memory.privateBytes,undefined);assert.equal(fallback.memory.workingSetBytes,undefined);assert.equal(fallback.processCount,null);assert.equal(fallback.components[0].jsHeapUsedBytes,40);
 fail=false;bridgeFails=true;host=await get();assert.equal(host.memory.privateBytes,110);assert.equal(host.memory.jsHeapUsedBytes,0);
 assert.deepEqual(calls,[['runtime_native_memory'],['runtime_native_memory'],['runtime_native_memory']]);
});
test('existing Electron metrics untouched; partial and fallback labels never claim total',async()=>{
 const electron={runtime:'desktop',memory:{privateBytes:200,workingSetBytes:300}};
 const get=vm.runInNewContext(getRuntimeStatus+'\ngetRuntimeStatus',{window:{electronAPI:{getRuntimeStatus:async()=>electron}},tauriPreview:false});
 assert.equal(await get(),electron);
 const labels=[];
 const sandbox={runtimeStatus:null,available:()=>true,memoryItem:{update:row=>labels.push(row)},formatBytes:String,panel:{classList:{contains:()=>true}},ctx:{runtime:{isWebClient:true}}};
 const run=vm.runInNewContext(primary+'\n'+apply+'\napplyRuntime',sandbox);
 run(synthetic());run({runtime:'tauri',memoryScope:'js-only',memory:{jsHeapUsedBytes:40}});run(electron);
 assert.match(labels[0].label,/主进程 110/);assert.match(labels[0].title,/不含 WebView2 原生进程/);
 assert.match(labels[1].label,/JS 堆 40/);assert.match(labels[1].title,/不含原生进程/);
 assert.equal(labels[2].label,'内存 200');assert.equal(labels[2].title,'应用私有内存 200');
 assert.match(monitor,/hostOnly\?'主进程私有'/);assert.match(monitor,/WebView JS 堆（单独统计）/);
});
test('native memory route is zero-argument and limited to trusted bundled main',()=>{
 const main=JSON.parse(read('src-tauri/capabilities/main-project.json'));
 assert.deepEqual(main.windows,['main']);assert.equal(main.remote,undefined);assert.equal(main.permissions.filter(p=>p==='allow-runtime-native-memory').length,1);
 for(const name of ['dedicated-activity','confirm-dialog','official-hot-main-preview'])
   assert(!JSON.parse(read('src-tauri/capabilities/'+name+'.json')).permissions.includes('allow-runtime-native-memory'));
 const native=read('src-tauri/src/runtime_native_memory.rs');
 assert.match(native,/fn runtime_native_memory\(window: WebviewWindow\)/);
 assert.match(native,/crate::local_main\(&window\)\?/);
 assert.match(native,/memory_counters\(unsafe\{GetCurrentProcess\(\)\}/);
 assert.doesNotMatch(native,/\bOpenProcess\s*\(|\bTerminateProcess\s*\(/);
 const owned=read('src-tauri/src/runtime_webview_memory.rs');
 assert.match(owned,/GetProcessExtendedInfos\(&done\)/);
 assert.match(owned,/FrameId\(&mut frame\)/);
 assert.match(owned,/OpenProcess\(PROCESS_QUERY_LIMITED_INFORMATION\|WAIT_ACCESS,0,pid\)/);
 assert.match(owned,/second!=first\|\|owners\(app\)\.await\?!=new_owners/);
 assert.match(owned,/created>not_after/);
 assert.doesNotMatch(owned,/CreateToolhelp32Snapshot|EnumProcesses|TerminateProcess|ReadProcessMemory|PROCESS_ALL_ACCESS|PROCESS_VM_WRITE/);
});

test('owned renderer subtotal accepts exact unique host/renderer rows, not shared browser or fake aggregate',async()=>{
 const sample=synthetic(),renderer={id:'tauri:renderer:200',type:'renderer',pid:200,label:'WebView2 渲染进程',privateBytes:70,workingSetBytes:45,peakWorkingSetBytes:80};
 sample.memoryScope='owned-renderers';sample.processCount=2;sample.components.push(renderer);
 sample.memory={privateBytes:180,workingSetBytes:140};
 const window={electronAPI:{getRuntimeStatus:async()=>({memory:{jsHeapUsedBytes:33}})},__TAURI__:{core:{invoke:async()=>sample}}};
 const get=vm.runInNewContext(getRuntimeStatus+'\ngetRuntimeStatus',{window,tauriPreview:true});
 let value=await get();assert.equal(value.memory.privateBytes,180);assert.equal(value.memory.jsHeapUsedBytes,33);
 for(const invalid of [()=>{sample.memory.privateBytes=181;return ()=>sample.memory.privateBytes=180},()=>{renderer.pid=100;return ()=>renderer.pid=200},()=>{renderer.type='gpu';return ()=>renderer.type='renderer'},()=>{sample.components.pop();return ()=>sample.components.push(renderer)}]){
  const reset=invalid();value=await get();assert.equal(value.memoryScope,'js-only');assert.equal(value.memory.privateBytes,undefined);reset();
 }
 const labels=[],sandbox={runtimeStatus:null,available:()=>true,memoryItem:{update:v=>labels.push(v)},formatBytes:String,panel:{classList:{contains:()=>true}},ctx:{runtime:{isWebClient:true}}};
 vm.runInNewContext(primary+'\n'+apply+'\napplyRuntime',sandbox)(sample);
 assert.equal(labels[0].label,'内存 已归属 180');assert.match(labels[0].title,/不含未能单独归属的共享浏览器、GPU/);
 assert.match(monitor,/ownedRenderers\?'已归属私有'/);
});

test('native WebView COM collection and ancestor lifetimes are explicit across iteration',()=>{
 const owner=read('src-tauri/src/runtime_webview_memory.rs');
 assert.match(owner,/let frame_infos=unsafe\{row.AssociatedFrameInfos\(\).ok\(\)\?\};\s*let iter=unsafe\{frame_infos.GetIterator\(\).ok\(\)\?\};/);
 assert.match(owner,/drop\(iter\);\s*drop\(frame_infos\);\s*group.insert\(pid,roots\)/);
 assert.match(owner,/let parent=unsafe\{info.ParentFrameInfo\(\).ok\(\)\?\};\s*chain.push\(\(frame,info\)\);\s*frame=parent/);
 assert.doesNotMatch(owner,/AssociatedFrameInfos\(\).ok\(\)\?\.GetIterator\(/);
});
