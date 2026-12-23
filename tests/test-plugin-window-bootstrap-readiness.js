'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const { createAuxiliaryWindowRuntime } = require('../desktop/main-modules/auxiliary-window-runtime');

function host(){
  const owner = Object.assign(new EventEmitter(), {webContents:{id:1}});
  class Window extends EventEmitter {
    static getAllWindows(){ return []; }
    constructor(){
      super();
      this.shows = 0;
      this.messages = [];
      this.webContents = Object.assign(new EventEmitter(), {id:2, send:name=>this.messages.push(name)});
    }
    isDestroyed(){ return false; }
    isMinimized(){ return false; }
    show(){ this.shows++; }
    focus(){}
    loadFile(){}
    setMenuBarVisibility(){}
  }
  const service = createAuxiliaryWindowRuntime({
    BrowserWindow:Window, appRoot:__dirname, nativeWindowBackground:()=>'', commonWindowPreferences:()=>({}),
    resolveConfiguredPluginWindow:()=>({pluginId:'example.chart', reuse:true})
  });
  const request = prewarm=>service.createOrFocusAuxiliaryWindow(owner, {
    activityId:'chart', projectTabId:'one', project:{plugins:{}}, prewarm
  });
  const current = ()=>[...service.auxiliaryWindows.values()][0];
  const signal = prewarmMode=>service.markAuxiliaryWindowReady(current(), {startupProfile:{prewarmMode}});
  const fail = error=>service.markAuxiliaryWindowFailed(current(), {error});
  return {request, current, signal, fail, service};
}

test('a delayed runtime-only signal cannot display a window promoted during boot', ()=>{
  const {request, current, signal, service} = host();
  request(true);
  assert.equal(request(false).warming,true);
  signal('runtime-only');
  assert.equal(current().shows,0);
  assert.equal(service.auxiliaryReady.has(2),false);
  assert.equal(service.auxiliaryPendingShow.has(2),true);
  assert(!current().messages.includes('windows:activityWillShow'));
  signal('hydrated-open');
  assert.equal(current().shows,1);
  assert.equal(service.auxiliaryReady.has(2),true);
  assert.equal(service.auxiliaryPendingShow.has(2),false);
  assert.equal(request(true).prewarmSkipped,true);
  assert.equal(request(false).ready,true);
  assert.equal(current().shows,2);
});

test('ordinary prewarm, explicit promotion and cold open keep their ready boundaries', ()=>{
  const warm = host();
  warm.request(true);
  warm.signal('runtime-only');
  assert.equal(warm.service.auxiliaryReady.has(2),true);
  assert.equal(warm.current().shows,0);
  warm.request(false);
  assert.equal(warm.service.auxiliaryReady.has(2),false);
  warm.signal('hydrated-open');
  assert.equal(warm.current().shows,1);
  const cold = host();
  cold.request(false);
  cold.signal('full-open');
  assert.equal(cold.current().shows,1);
});

test('a real startup failure stays actionable whether it precedes or follows the click', ()=>{
  for(const alreadyRequested of [false,true]){
    const {request,current,fail,service} = host();
    request(true);
    if(alreadyRequested)request(false);
    fail('missing local script');
    assert.equal(current().shows,Number(alreadyRequested));
    const result = request(false);
    assert.equal(result.failed,true);
    assert.equal(result.error,'missing local script');
    assert.equal(current().shows,Number(alreadyRequested)+1);
    assert.equal(service.auxiliaryPendingShow.has(2),false);
    assert.equal(service.auxiliaryReady.has(2),false);
  }
});

function deferred(){
  let resolve, reject;
  const promise = new Promise((yes,no)=>{resolve=yes; reject=no;});
  return {promise,resolve,reject};
}
function renderer(){
  const listeners = {}, reads = [], writes = [], errors = [];
  let notify;
  const window = {
    addEventListener:(event,callback)=>{listeners[event]=callback;},
    electronAPI:{
      onActivityBootstrapChanged(callback){ notify=callback; return ()=>{notify=null;}; },
      getActivityWindowBootstrap(){const read=deferred();reads.push(read);return read.promise;}
    }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/plugin-window/lifecycle.js'),'utf8'),{window});
  const changes = window.DKDSPluginWindowLifecycle.watchBootstrap(snapshot=>{
    const write=deferred(); writes.push({snapshot,...write}); return write.promise;
  },err=>errors.push(err.message));
  return {reads,writes,errors,notify:()=>notify?.(),start:changes.start,unload:()=>listeners.beforeunload()};
}
const turn = ()=>new Promise(resolve=>setImmediate(resolve));

test('bootstrap requests wait for registration, skip stale reads and serialize replacement', async ()=>{
  const {reads,writes,errors,notify,start} = renderer();
  notify(); notify();
  assert.equal(reads.length,0);
  start();
  assert.equal(reads.length,1);
  notify();
  reads[0].resolve('superseded');
  await turn();
  assert.equal(writes.length,0);
  assert.equal(reads.length,2);
  reads[1].resolve('first');
  await turn();
  notify(); notify();
  assert.equal(reads.length,2);
  writes[0].resolve();
  await turn();
  assert.equal(reads.length,3);
  reads[2].resolve('latest');
  await turn();
  writes[1].resolve();
  await turn();
  assert.deepEqual(writes.map(item=>item.snapshot),['first','latest']);
  assert.deepEqual(errors,[]);
});

test('unload discards outstanding snapshots; actual read and hydration errors are reported', async ()=>{
  const {reads,writes,errors,notify,start,unload} = renderer();
  start();
  notify();
  reads[0].reject(new Error('snapshot unavailable'));
  await turn();
  notify();
  reads[1].resolve('active');
  await turn();
  writes[0].reject(new Error('activity unavailable'));
  await turn();
  assert.deepEqual(errors,['snapshot unavailable','activity unavailable']);
  notify(); unload(); notify();
  reads[2].resolve('late');
  await turn();
  assert.equal(reads.length,3);
  assert.equal(writes.length,1);
});

// Run the unmodified renderer entry points, with only the browser, IPC and
// plugin implementation replaced. Hold registration at the real script load.
async function shell({canOpen=true,earlyClick=false}={}){
  const restored=[],capabilities=[],phases=[],failures=[],errors=[];
  const pluginId='example.chart';
  let notify,held,reads=0;
  let snapshot={
    activityId:'chart', pluginWindow:{pluginId,entry:'chart.js',pluginFolder:'chart'},
    project:{plugins:{}}, prewarm:true, capabilitySnapshot:{revision:1}
  };
  const document={
    body:{dataset:{}},querySelector(){return null;},addEventListener(){},
    querySelectorAll(){return [{dataset:{pluginId}}];},
    createElement(){return {};},
    head:{appendChild(script){
      if(script.src.endsWith('/plugin-kernel.js'))held=script;
      else script.onload();
    }}
  };
  const window={
    document,location:{href:'file:///example/index.html'},URL,performance,
    console:{error:(...args)=>errors.push(args)},requestAnimationFrame:fn=>fn(),addEventListener(){},
    DKDSPluginWindowDockLayout:{},DKDSPluginWindowChrome:{configure(){}},
    DKDSCapabilities:{importRemote:value=>capabilities.push(value.revision)},
    electronAPI:{
      onActivityBootstrapChanged(fn){notify=fn;return ()=>{notify=null;};},
      getActivityWindowBootstrap(){
        const current=snapshot;
        if(++reads===1&&earlyClick){
          snapshot={...snapshot,prewarm:false,project:{plugins:{[pluginId]:'early'}}};
          notify?.();
        }
        return current;
      },
      markActivityWindowReady:({startupProfile})=>phases.push(startupProfile.prewarmMode),
      markActivityWindowFailed:({error})=>failures.push(error)
    }
  };
  window.window=window;
  const context=vm.createContext(window);
  for(const file of ['lifecycle','artifact-input-runtime','hot-update-owner','hot-update-candidate','dependency-scripts','runtime']){
    const src=fs.readFileSync(require.resolve('../src/plugin-window/'+file+'.js'),'utf8');
    vm.runInContext(src,context);
  }
  await turn();
  assert(held,'the normal dependency list should reach plugin-kernel');
  const update=async change=>{snapshot={...snapshot,...change};notify?.();await turn();};
  const register=async()=>{
    window.DKDSPlugins={
      configure(){},activateAll(){},manager:{get:()=>({active:true})},events:{emit(){}},
      project:{restore:plugins=>restored.push(plugins[pluginId])},
      activities:{list:()=>[{id:'chart',pluginId}],set:()=>canOpen}
    };
    held.onload();
    await turn();
  };
  return {
    phases,failures,errors,restored,capabilities,document,register,reads:()=>reads,
    refresh:revision=>update({capabilitySnapshot:{revision}}),
    open:()=>update({prewarm:false,project:{plugins:{[pluginId]:'owner state'}}})
  };
}

test('actual renderer: hidden owner changes update capabilities only, then mount the owner project once',async()=>{
  const page=await shell();
  await page.refresh(2);
  assert.equal(page.reads(),1);
  await page.register();
  await page.refresh(3);
  assert.deepEqual(page.capabilities,[1,2,3]);
  assert.deepEqual(page.phases,['runtime-only']);
  assert.deepEqual(page.restored,[]);
  await page.open();
  assert.deepEqual(page.phases,['runtime-only','hydrated-open']);
  assert.deepEqual(page.restored,['owner state']);
  assert.deepEqual(page.errors,[]);
  assert.deepEqual(page.failures,[]);
});

test('actual renderer: opening during registration waits, and a failed mount stays visible',async()=>{
  for(const canOpen of [true,false]){
    const page=await shell({canOpen});
    await page.open();
    assert.deepEqual(page.phases,[]);
    assert.deepEqual(page.failures,[]);
    await page.register();
    assert.deepEqual(page.restored,['owner state']);
    if(canOpen){
      assert.deepEqual(page.phases,['runtime-only','hydrated-open']);
      assert.deepEqual(page.errors,[]);
    }else{
      assert.deepEqual(page.phases,['runtime-only']);
      assert.equal(page.document.body.dataset.dkdsPluginStartup,'error');
      assert.equal(page.failures.length,1);
      assert.match(page.failures[0],/chart/);
      await page.refresh(4);
      assert.equal(page.failures.length,1);
      assert.equal(page.errors.length,1);
    }
  }
});

test('an open delivered while the initial snapshot is returning is not lost',async()=>{
  const page=await shell({earlyClick:true});
  await page.register();
  assert.deepEqual(page.phases,['runtime-only','hydrated-open']);
  assert.deepEqual(page.restored,['early']);
  assert.deepEqual(page.errors,[]);
});
