'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {setImmediate:next}=require('node:timers/promises');
const root=path.resolve(__dirname,'..');
const bridgeSrc=fs.readFileSync(path.join(root,'src/core/host/tauri-main-window-chrome.js'),'utf8');
const appSrc=fs.readFileSync(path.join(root,'src/app/modules/window-chrome.js'),'utf8');
function setup(options={}){
  const calls=[],payloads=[],handlers=new Map(),listening=new Map(),timers=new Map();
  let maximized=false,serial=0,hidden=true,noDrag=false;
  const window={
    location:{hostname:'tauri.localhost',protocol:'http:',pathname:'/src/index.html',...options.location},
    __TAURI__:{core:{invoke:async(name,payload)=>{
      const {action}=payload;
      calls.push([name,action]);payloads.push(payload);
      if(action==='enable'&&options.block)throw Error('unsupported');
      if(action==='toggleMaximize')maximized=!maximized;
      return {maximized,decorated:false};
    }}},
    addEventListener:(e,fn)=>listening.set(e,fn),
    setTimeout:fn=>{const id=++serial;timers.set(id,fn);return id;},
    clearTimeout:id=>timers.delete(id),
    ...options.window,
  };
  const caption={dataset:{},addEventListener:(e,fn)=>handlers.set(e,fn),style:{getPropertyValue:()=>noDrag?'no-drag':''}};
  const bar={closest:()=>caption,classList:{remove:()=>{hidden=false;},add:()=>{hidden=true;}}};
  const minimize={},close={},maximize={setAttribute(key,value){this[key]=value;},removeAttribute(){}};
  const lookup={'#windowCommandbar':bar,'#windowMinimizeBtn':minimize,'#windowMaximizeBtn':maximize,'#windowCloseBtn':close};
  const module={exports:null};
  vm.runInNewContext(bridgeSrc,{window});
  vm.runInNewContext(appSrc,{window,module,require:()=>({$:name=>lookup[name]})});
  const pointer={isTrusted:true,button:0,buttons:1,pointerType:'mouse',pointerId:5,screenX:8,screenY:10,target:{closest:()=>null}};
  return {window,api:module.exports,calls,payloads,handlers,listening,timers,minimize,close,maximize,hidden:()=>hidden,
    pointer,disableDrag:()=>{noDrag=true;}};
}
test('only local Tauri main entry gets the scoped titlebar adapter',()=>{
  assert.equal(setup({window:{__TAURI__:undefined}}).window.DKDSTauriMainWindowChrome,undefined);
  assert.equal(setup({location:{pathname:'/src/plugin-window/index.html'}}).window.DKDSTauriMainWindowChrome,undefined);
  assert.equal(setup({location:{hostname:'example.com'}}).window.DKDSTauriMainWindowChrome,undefined);
  const cap=name=>JSON.parse(fs.readFileSync(path.join(root,'src-tauri/capabilities',name+'.json'),'utf8'));
  assert.deepEqual(cap('main-project').windows,['main']);
  assert.ok(cap('main-project').permissions.includes('allow-main-window-chrome'));
  assert.ok(!cap('dedicated-activity').permissions.includes('allow-main-window-chrome'));
});
test('existing buttons are connected only after Windows accepts the custom frame',async()=>{
  const x=setup();
  assert.equal(x.hidden(),true);
  assert.equal(await x.api.initializeWindowChrome(),true);
  assert.equal(x.hidden(),false);
  x.minimize.onclick();x.maximize.onclick();await next();
  assert.equal(x.maximize['aria-label'],'还原窗口');
  x.maximize.onclick();await next();
  assert.equal(x.maximize['aria-label'],'最大化窗口');
  x.close.onclick();
  assert.deepEqual(x.calls.map(r=>r.join(':')),['main_window_chrome:enable','main_window_chrome:minimize','main_window_chrome:toggleMaximize','main_window_chrome:toggleMaximize','main_window_chrome:close']);
  const blocked=setup({block:true});
  assert.equal(await blocked.api.initializeWindowChrome(),false);
  assert.equal(blocked.hidden(),true);
});
test('blank caption drags only after motion, not clicks, popups, touch, or synthetic events',async()=>{
  const x=setup();await x.api.initializeWindowChrome();
  const down=x.handlers.get('pointerdown'),move=x.listening.get('pointermove'),up=x.listening.get('pointerup'),p=x.pointer;
  down(p);move({...p,screenX:10});up();move({...p,screenX:20});
  down({...p,target:{closest:()=>true}});move({...p,screenX:20});
  down({...p,pointerType:'touch'});move({...p,screenX:20});
  down({...p,isTrusted:false});move({...p,screenX:20});
  assert.deepEqual(x.calls.map(r=>r[1]),['enable']);
  down(p);move({...p,screenX:20});move({...p,screenX:40});
  x.handlers.get('dblclick')({...p,preventDefault(){}});await next();
  x.disableDrag();down(p);move({...p,screenX:20});
  assert.deepEqual(x.calls.map(r=>r[1]),['enable','drag','toggleMaximize']);
});
test('Electron keeps its existing control API even if an adapter is present',async()=>{
  const actions=[];
  const x=setup({window:{electronAPI:{minimizeCurrentWindow:()=>actions.push('minimize'),closeCurrentWindow:()=>actions.push('close'),
    toggleMaximizeCurrentWindow:async()=>({maximized:true})}}});
  assert.equal(await x.api.initializeWindowChrome(),true);
  x.minimize.onclick();x.close.onclick();await x.maximize.onclick();
  assert.deepEqual(actions,['minimize','close']);
  assert.deepEqual(x.calls,[]);
});

test('workspace readiness carries one bounded startup vector on the existing IPC',async()=>{
  const x=setup();
  const timings=[100,120,140,null,null,160,180,200,220,240,260];
  await x.window.DKDSTauriMainWindowChrome.workspaceReady(timings);
  assert.deepEqual(x.calls,[['main_window_chrome','workspaceReady']]);
  assert.equal(x.payloads[0].startupTimings,timings);
});
