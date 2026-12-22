'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const source=p=>fs.readFileSync(path.join(root,p),'utf8');
const hostCode=source('src/core/host/tauri-preview-update-host.js'),runtime=source('src/core/host/ui-hot-runtime.js');
const location={hostname:'tauri.localhost',protocol:'http:',pathname:'/src/index.html'};
function host(loc=location){
  const calls=[],window={location:loc,__TAURI__:{core:{invoke:(command,args)=>{calls.push([command,args]);return Promise.resolve({enabled:true});}}}};
  vm.runInNewContext(hostCode,{window});
  return {window,calls};
}
test('only bundled primary page gets fixed no-argument UI update bridge',async()=>{
  const {window,calls}=host(),h=window.DKDSTauriUiHotHost;
  assert(Object.isFrozen(h));
  await h.status('bad');await h.check('https://evil.invalid');await h.css('unverified-css');
  assert.deepEqual(calls,[['ui_hot_status',undefined],['ui_hot_check',undefined],['ui_hot_css',undefined]]);
  for(const loc of [{...location,hostname:'evil.invalid'},{...location,pathname:'/src/activity.html'}])
    assert.equal(host(loc).window.DKDSTauriUiHotHost,undefined);
});
function renderer(enabled,css){
  const style={textContent:''},appended=[],calls=[];
  const window={DKDSTauriUiHotHost:{status:async()=>{calls.push('status');return {enabled}},css:async()=>{calls.push('css');return css}},electronAPI:{uiHotCss:async()=>{throw new Error('wrong channel')}}};
  const document={getElementById:()=>null,createElement:()=>style,head:{appendChild:value=>appended.push(value)}};
  vm.runInNewContext(runtime,{window,document});
  return {window,style,appended,calls};
}
test('unsigned or unavailable native UI channel never applies or fetches CSS',async()=>{
  const {window,calls,appended}=renderer(false,'.bad{}');
  assert.equal(await window.DKDSUIHot.refresh(),false);
  assert(calls.every(x=>x==='status'));assert.equal(appended.length,0);
});
test('verified native CSS uses existing named layer without restarting or Electron fallback',async()=>{
  const {window,style,appended}=renderer(true,'/* DKDS hot UI: src/styles/theme/component-appearance.css */\n.x{color:red}');
  assert.equal(await window.DKDSUIHot.refresh(),true);
  assert.match(style.textContent,/@layer dkds\.theme\{\n\.x\{color:red\}/);
  assert(appended.length>0);
});
test('missing verified CSS is not reported as applied',async()=>{
  const {window,appended}=renderer(true,'');
  assert.equal(await window.DKDSUIHot.refresh(),false);
  assert.equal(appended.length,0);
});
test('explicit revocation or empty cache removes injected style; IPC transport error retains it',async()=>{
  let enabled=true,css='.x{color:red}',fail=false,mounted=null;
  const window={DKDSTauriUiHotHost:{
    status:async()=>{if(fail)throw Error('temporary IPC failure');return {enabled};},
    css:async()=>css
  }};
  const document={getElementById:()=>mounted,createElement:()=>({remove(){mounted=null}}),
    head:{appendChild:style=>{mounted=style}}};
  vm.runInNewContext(runtime,{window,document});
  assert.equal(await window.DKDSUIHot.refresh(),true);assert(mounted);
  fail=true;await assert.rejects(window.DKDSUIHot.refresh(),/temporary IPC failure/);assert(mounted);
  fail=false;enabled=false;assert.equal(await window.DKDSUIHot.refresh(),false);assert.equal(mounted,null);
  enabled=true;assert.equal(await window.DKDSUIHot.refresh(),true);assert(mounted);
  css='';assert.equal(await window.DKDSUIHot.refresh(),false);assert.equal(mounted,null);
});
test('native command permissions are only the bundled main and cannot accept download inputs',()=>{
  const caps=path.join(root,'src-tauri/capabilities');
  const expected=['allow-ui-hot-status','allow-ui-hot-check','allow-ui-hot-css'];
  for(const name of fs.readdirSync(caps).filter(n=>n.endsWith('.json'))){
    const cap=JSON.parse(fs.readFileSync(path.join(caps,name),'utf8'));
    assert.deepEqual(expected.filter(x=>cap.permissions.includes(x)),name==='main-project.json'?expected:[]);
    if(name==='main-project.json')assert.deepEqual(cap.windows,['main']);
  }
  const ipc=source('src-tauri/src/ui_hot_ipc.rs');
  for(const name of ['ui_hot_status','ui_hot_check','ui_hot_css']){
    assert.match(ipc,new RegExp('pub async fn '+name+'\\(app: AppHandle, window: WebviewWindow\\)'));
  }
  assert.equal((ipc.match(/crate::local_main\(&window\)\?/g)||[]).length,4);
});
