'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const source=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const nativeHost=require('../src/app/modules/paired-routine-native-host');
const paired=require('../src/app/modules/paired-routine-control');

function livePlatform({tauri=true,label='main',href='http://tauri.localhost/src/index.html?dkdsNativeOwner=1',feature=true,timeSystem=false}={}){
  // Execute the actual packaged compatibility web bridge and platform
  // classifier in their real loading order. The known Tauri native host
  // marker predates the compatibility shim. No fake authorization or IPC.
  const location=new URL(href),classes=new Set();
  const document={documentElement:{dataset:{dkdsHost:tauri?'desktop':'web'},clientWidth:900,clientHeight:700,classList:{
    add:x=>classes.add(x),remove:x=>classes.delete(x)}},addEventListener(){},querySelector(){return null}};
  let invoked=0;
  const window={location,document,innerWidth:900,innerHeight:700,addEventListener(){},dispatchEvent(){},
    matchMedia:()=>({matches:false}),DKDSStyleGate:{set(){},setToken(){}},
    ...(tauri?{DKDSTauriProjectHost:{},__TAURI__:{window:{getCurrentWindow:()=>({label})},core:{invoke(){invoked++;throw Error('No native IPC on mount')}}}}:{}),
    ...(feature?{__DKDSPairedRoutineMountEnabled:true}:{}),
    ...(timeSystem!==false?{__DKDSPairedRoutineSmuTimeSystemEnabled:timeSystem}:{})};
  const context=vm.createContext({window,document,location,navigator:{userAgent:'Windows WebView2',maxTouchPoints:0},
    DKDSStyleGate:window.DKDSStyleGate,URLSearchParams,URL,setTimeout,clearTimeout,CustomEvent:class{},console});
  vm.runInContext(source('src/web-bridge.js'),context,{filename:'src/web-bridge.js'});
  vm.runInContext(source('src/core/host/platform.js'),context,{filename:'src/core/host/platform.js'});
  return {window,invoked:()=>invoked};
}
function actualConfigure(win){
  // Evaluate the exact host configuration expressions used to expose the
  // private SDK. This is not a fake isMain=true unit-test adapter.
  const actual=source('src/app/modules/dedicated-plugin-windows.js');
  const begin=actual.indexOf('    isWebClient:!tauriPreview&&');
  const end=actual.indexOf('    renderActivityNavigation:',begin);
  assert(begin>=0&&end>begin,'actual host configuration boundary changed');
  const config=actual.slice(begin,end);
  return vm.runInNewContext('({'+config+'})',{window:win,tauriPreview:win.DKDSPlatform.isTauriPreview(),state:{},mainCandidateStaged:()=>false,
    require:rel=>rel==='./paired-routine-control'?paired:rel==='./paired-routine-native-host'?nativeHost:assert.fail('unexpected production dependency')});
}
test('real Tauri platform remains main native SDK owner despite packaged compatibility Web Bridge shim',async()=>{
  const h=livePlatform();
  assert.equal(h.window.electronAPI.isWebClient,true,'actual compatibility bridge reports web without Electron/RN bridge');
  assert.equal(h.window.DKDSPlatform.profile.runtime,'tauri','actual platform classifier knows Tauri');
  const host=actualConfigure(h.window);
  assert.equal(host.isWebClient,false,'normalized real host is not remote web');
  assert.equal(typeof host.pairedRoutineControlFor,'function');
  assert.equal(typeof host.pairedArchiveRecoveryFor,'function');
  let cleanup;
  const def={manifest:{id:'com.dkts.keithley-4200',version:'0.8.9000'}};
  const sdk=host.pairedRoutineControlFor(def,()=>true,fn=>{cleanup=fn},'signed-fixture-entry');
  assert.ok(sdk,'actual Tauri config must create private mount facade despite compatibility shim');
  assert.equal(sdk.supportsSmuTimeSystem,false,'older native host without exact marker never advertises time route');
  let started=0;
  const mount=await sdk.bind(()=>{started++;throw Error('No scope event was issued');});
  assert.ok(mount,'private subscriber must bind actual native host');
  assert.equal(started,0,'no scope or execution starts at activation');
  assert.equal(h.invoked(),0,'no native IPC occurs on mount');
  const archive=host.pairedArchiveRecoveryFor(def,()=>true,()=>{},'signed-fixture-entry');
  assert.ok(archive);
  let reads=0;const archiveMount=await archive.bind(()=>{reads++;throw Error('No recovery challenge was issued')});
  assert.ok(archiveMount);assert.equal(reads,0);assert.equal(h.invoked(),0);
  await archiveMount.dispose();
  await mount.dispose();assert.equal(typeof cleanup,'function');
});
test('normal web, auxiliary Tauri, wrong origin and feature-off hosts expose no paired SDK binding',()=>{
  for(const opts of [{tauri:false},{label:'child'},{href:'https://example.invalid/src/index.html'},{feature:false}]){
    const h=livePlatform(opts);
    const cfg=actualConfigure(h.window);
    assert.equal(cfg.pairedRoutineControlFor,undefined,JSON.stringify(opts));
    assert.equal(cfg.pairedArchiveRecoveryFor,undefined,JSON.stringify(opts));
    assert.equal(h.invoked(),0);
  }
});

test('fixed-bias time capability is strict, private and only present with real main native binding',()=>{
  const def={manifest:{id:'com.dkts.keithley-4200',version:'0.8.9000'}};
  for(const [timeSystem,expected] of [[true,true],[false,false],['true',false],[1,false]]){
    const h=livePlatform({timeSystem});const cfg=actualConfigure(h.window);
    const sdk=cfg.pairedRoutineControlFor(def,()=>true,()=>{},'signed-fixture-entry');
    assert.ok(sdk);assert.equal(sdk.supportsSmuTimeSystem,expected);assert.ok(Object.isFrozen(sdk));assert.equal(h.invoked(),0);
    assert.equal(cfg.pairedRoutineControlFor({manifest:{id:'com.example.other'}},()=>true,()=>{},'other-source'),null);
  }
  for(const opts of [{feature:false},{label:'child'},{tauri:false},{href:'https://example.invalid/src/index.html'}]){
    const h=livePlatform({...opts,timeSystem:true});assert.equal(actualConfigure(h.window).pairedRoutineControlFor,undefined);assert.equal(h.invoked(),0);
  }
});
