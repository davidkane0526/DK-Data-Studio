'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const script=read('src/core/host/tauri-interface-layout-host.js');
const value={schema:1,uiScale:1.25,density:'compact'};
const settled=()=>new Promise(resolve=>setImmediate(resolve));
function start({page='/src/index.html',native=true,invoke}={}){
  const events=new Map(),queue=[],acks=[],calls=[];
  const window={location:{pathname:page},innerWidth:1200,innerHeight:760,devicePixelRatio:1,
    addEventListener:(name,cb)=>events.set(name,cb)};
  if(native)window.__TAURI__={core:{invoke:async(name,args)=>{
    calls.push([name,args]);
    if(invoke)return invoke(name,args);
    if(name==='interface_layout_next')return queue.shift()??null;
    if(name==='interface_layout_ack'){acks.push({...args});return true;}
    return {primary:page==='/src/index.html',windows:1,value:args.value};
  }}};
  vm.runInNewContext(script,{window});
  return {window,api:window.DKDSTauriInterfaceLayout,queue,acks,calls,wake:async()=>{events.get('dkds:tauri-interface-layout')({detail:'ignored'});await settled();}};
}
const row=(id,phase,extra={})=>({id,phase,value,width:1500,height:1200,scaleFactor:1.25,applied:1,...extra});
test('only the two bundled Tauri documents receive the scale bridge',()=>{
  assert.equal(start({native:false}).api,undefined);
  assert.equal(start({page:'/other.html'}).api,undefined);
  assert.ok(start().api);
  assert.ok(start({page:'/src/plugin-window/index.html'}).api);
});
test('requests keep the Electron contract and native errors reach the settings page',async()=>{
  const f=start();
  assert.equal((await f.api.request('project',value)).primary,true);
  assert.equal(f.calls[0][0],'interface_layout_request');
  assert.deepEqual({...f.calls[0][1]},{action:'project',value});
  const refused=start({invoke:async()=>{throw 'INTERFACE_WINDOW_TOO_SMALL';}});
  await assert.rejects(refused.api.request('project',value),error=>error==='INTERFACE_WINDOW_TOO_SMALL');
});
test('messages queued before the page listens are delivered once, with the unzoomed page size',async()=>{
  const f=start(),seen=[];
  f.window.devicePixelRatio=1.25;
  f.queue.push(row(1,'prepare'));
  await f.wake();
  assert.equal(f.calls.length,0,'nothing is taken before the interface is listening');
  f.api.listen(async message=>{seen.push(JSON.parse(JSON.stringify(message)));return true;});
  await settled();
  f.queue.push(row(2,'settle'));
  await f.wake();
  assert.deepEqual(seen,[{phase:'prepare',value},{phase:'settle',value,width:1200,height:960}]);
  assert.deepEqual(f.acks,[{id:1,ok:true},{id:2,ok:true}]);
});
test('Windows text size and an earlier zoom are separated from the new zoom',async()=>{
  const f=start(),seen=[];
  // Monitor 125%, text size 120%, page already at 110%.
  Object.assign(f.window,{devicePixelRatio:1.25*1.2*1.1});
  f.api.listen(message=>{seen.push(message);return true;});
  f.queue.push(row(1,'prepare',{applied:1.1}),row(2,'settle',{applied:1.25}));
  await f.wake();
  assert.ok(Math.abs(seen[1].width-1000)<0.01&&Math.abs(seen[1].height-800)<0.01);
});
test('a minimized window is compared with its own page size',async()=>{
  const f=start(),seen=[];
  Object.assign(f.window,{innerWidth:960,innerHeight:640,devicePixelRatio:1.5625});
  f.api.listen(message=>{seen.push(message);return true;});
  f.queue.push(row(1,'prepare',{applied:1.25,width:0,height:0}),row(2,'settle',{width:0,height:0}));
  await f.wake();
  assert.equal(seen[1].width,1200);assert.equal(seen[1].height,800);
});
test('a page that refuses or throws answers no, so the host restores every window',async()=>{
  const f=start();
  f.api.listen(({phase})=>{if(phase==='prepare')throw Error('page');return false;});
  f.queue.push(row(1,'prepare'),row(2,'settle'));
  await f.wake();
  assert.deepEqual(f.acks,[{id:1,ok:false},{id:2,ok:false}]);
});
test('both documents load the bridge before the UI runtime and hold only its scoped commands',()=>{
  for(const file of ['src/index.html','src/plugin-window/index.html']){
    const html=read(file),bridge=html.indexOf('tauri-interface-layout-host.js'),parts=html.indexOf('core/ui/parts-runtime.js');
    assert.ok(bridge>=0&&parts>bridge,file);
  }
  const commands=['request','next','ack'].map(name=>'allow-interface-layout-'+name);
  for(const id of ['main-project','dedicated-activity']){
    const {permissions}=JSON.parse(read('src-tauri/capabilities/'+id+'.json'));
    for(const command of commands)assert.ok(permissions.includes(command),id+' '+command);
  }
  assert.match(read('src/core/ui/modules/host/interface-appearance.js'),/electronAPI\?\.interfaceLayout\|\|page\?\.DKDSTauriInterfaceLayout/);
  assert.match(read('src-tauri/src/activity_windows.rs'),/interface_layout_ipc::configure_child/);
});

test('native invalid profile validation precedes any projection and Rows never wraps native window operations',()=>{
  const native=read('src-tauri/src/interface_layout_ipc.rs');
  const command=native.slice(native.indexOf('pub async fn interface_layout_request'),native.indexOf('pub fn interface_layout_next'));
  assert(command.indexOf('requested_profile(action,window.label()=="main",value)')>=0);
  assert(command.indexOf('requested_profile(action,window.label()=="main",value)')<command.indexOf('tauri::async_runtime::spawn'));
  const request=native.slice(native.indexOf('async fn request('),native.indexOf('pub async fn configure_child'));
  const snapshot=request.indexOf('let snapshot=state.rows()?.surfaces'),query=request.indexOf('let gone=snapshot.into_iter()'),locked=request.indexOf('let (value,labels,previous)={');
  assert(snapshot>=0&&query>snapshot&&locked>query);
  assert.doesNotMatch(request.slice(locked,request.indexOf('    if action==Action::Project {',locked)),/alive\(|set_zoom\(/);
  const configure=native.slice(native.indexOf('pub async fn configure_child'),native.indexOf('pub async fn interface_layout_request'));
  assert(configure.indexOf('state.serial.lock().await')<configure.indexOf('let scale={'));
  const drop=configure.indexOf('rows.active.ui_scale\n    };'),zoom=configure.indexOf('window.set_zoom(scale)');
  assert(drop>=0&&zoom>drop);
  assert.match(read('src-tauri/src/activity_windows.rs'),/interface_layout_ipc::configure_child\(&child\)\.await/);
});
