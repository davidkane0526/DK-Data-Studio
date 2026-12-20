'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
function load(pathname='/src/index.html'){
  const calls=[],window={
    location:{hostname:'tauri.localhost',protocol:'http:',pathname},
    navigator:{userAgent:'Windows NT 10.0'},DKDSPlatform:{isTauriPreview:()=>true},
    __TAURI__:{core:{invoke:async(cmd,args)=>{
      calls.push({cmd,args});
      if(cmd==='capture_pick_directory')return {id:'opaque-dir',name:'Pictures'};
      return {path:'C:/test/screenshot.png'};
    }}}
  };
  const ctx=vm.createContext({window,navigator:{},requestAnimationFrame:callback=>queueMicrotask(callback)});
  for(const file of ['src/core/host/tauri-capture-host.js','src/core/host/io-runtime.js'])vm.runInContext(read(file),ctx);
  return {window,calls,capture:window.DKDSIO.capture};
}
test('the original capture surface uses a scoped native screenshot, not desktop recording or browser picker',async()=>{
  const {calls,capture}=load();
  const support=capture.support();
  assert.equal(support.screenshot,'');
  assert.match(support.recording,/不支持录屏/);
  assert.equal(support.directory,true);
  const folder=await capture.chooseDirectory();
  assert.deepEqual(Object.keys(folder),['name']);
  assert.equal(await capture.screenshot({directory:folder}).then(v=>v.path),'C:/test/screenshot.png');
  assert.equal(calls[0].cmd,'capture_pick_directory');
  assert.equal(calls[1].cmd,'capture_screenshot');
  assert.equal(calls[1].args.directoryId,'opaque-dir');
  await assert.rejects(capture.screenshot({directory:{name:'foreign'}}),/重新选择/);
  await assert.rejects(capture.startRecording(()=>{}),/不支持录屏/);
  assert.equal(calls.length,2);
});
test('independent and untrusted origins have no Tauri screenshot capability',()=>{
  const {window,capture}=load('/src/plugin-window/index.html');
  assert.equal(window.DKDSTauriCaptureHost,undefined);
  assert.equal(capture.support().hostUnavailable,true);
  const caps=JSON.parse(read('src-tauri/capabilities/dedicated-activity.json'));
  assert.ok(!caps.permissions.includes('allow-capture-screenshot'));
});
