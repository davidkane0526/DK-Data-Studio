'use strict';
// Language, two-finger zoom, plugin parts, framed TCP replies and the AI light are Core services.
const assert=require('assert'),fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n?/g,'\n');
const CHINESE=/[㐀-鿿]/;

const tables={},window={DKDSLanguage:{register:(id,table)=>{tables[id]=table;}}};
for(const name of ['language-en','language-en-2','language-en-plugins'])vm.runInNewContext(read('src/core/ui/'+name+'.js'),{window});
for(const [id,table] of Object.entries(tables))for(const [zh,en] of Object.entries(table)){
  assert(!CHINESE.test(en),id+': '+zh);
  assert.strictEqual(en.split('§').length,zh.split('§').length,id+': '+zh);
}
const {create}=require('../src/core/ui/language-translate.js'),language=create();
language.build(Object.values(tables));
assert.strictEqual(language.translate('就绪'),'Ready');
assert.strictEqual(language.translate('3 列 · 就绪'),'3 columns · Ready');
assert.strictEqual(language.translate('小王的样品'),'小王的样品','A name somebody typed stays as it is.');
assert.strictEqual(read('mobile/src/host/languageTranslate.js'),read('src/core/ui/language-translate.js'),'The Android shell must use the same translator.');

const {isFramed,readFrame}=require('../desktop/main-modules/tcp-frame');
assert.strictEqual(isFramed({},Buffer.from('A')),false);
assert.strictEqual(isFramed({responseTerminator:'nul'},Buffer.from('A\0')),true);
assert.throws(()=>isFramed({responseTerminator:'nul'},Buffer.from('A')));
let done=0,failed=0;
readFrame(Buffer.from('part'),()=>done++,()=>failed++);
readFrame(Buffer.from('end\0'),()=>done++,()=>failed++);
readFrame(Buffer.from('end\0x'),()=>done++,()=>failed++);
assert.deepStrictEqual([done,failed],[1,1]);

const look=require('../src/core/ui/look.js');
assert.strictEqual(look.layerOf('ui-page.css'),'dkds.plugin-page');
assert.strictEqual(look.layerOf('plugin.css'),'dkds.plugin');
assert.strictEqual(look.layer('anything'),'dkds.plugin');

const stage=require('../tools/mobile/generate-ai-stage.js');
assert.strictEqual(fs.readFileSync(stage.target,'utf8').replace(/\r\n?/g,'\n'),stage.build(),'Run node tools/mobile/generate-ai-stage.js');
const index=read('src/index.html'),dedicated=read('src/plugin-window/index.html');
for(const name of ['ui/plot-pinch','scientific/chart-host','ui/look','ui/parts-runtime','project/recovery-runtime','plugins/package-check-runtime','ui/language-runtime'])
  assert(index.includes('core/'+name+'.js')&&dedicated.includes('core/'+name+'.js'),name+' must load in both windows.');
assert(index.indexOf('scientific/chart-host.js')<index.indexOf('scientific/d3-chart-renderer.js'));

async function checkCapture(){
  let frameRate,recorderOptions,trackStops=0,stoppedByBrowser,recorded,clock=0,saveCalls=0;
  const track={
    stop:()=>{trackStops++;},
    addEventListener:(name,fn)=>{if(name==='ended')stoppedByBrowser=fn;}
  };
  class Recorder {
    static isTypeSupported(type){return type==='video/webm';}
    constructor(_stream,options){recorderOptions=options;}
    start(){this.state='recording';}
    pause(){this.state='paused';}
    resume(){this.state='recording';}
    stop(){
      this.state='inactive';
      this.ondataavailable({data:new Blob(['recording'])});
      this.onstop();
    }
  }
  const host={MediaRecorder:Recorder,performance:{now:()=>clock},electronAPI:{
    pickCaptureDirectory:async()=>({id:'chosen-folder',name:'test-folder'}),
    captureScreenshot:async({name,directoryId})=>{assert.strictEqual(directoryId,'chosen-folder');return {path:name};},
    saveRecording:async({name,bytes,directoryId})=>{
      saveCalls++;
      assert.strictEqual(bytes.length,9);
      assert.strictEqual(directoryId,'chosen-folder');
      return {path:name};
    }
  }};
  const navigator={mediaDevices:{getDisplayMedia:async options=>{
    frameRate=options.video.frameRate.max;
    return {getTracks:()=>[track],getVideoTracks:()=>[track]};
  }}};
  vm.runInNewContext(read('src/core/host/io-runtime.js'),{
    window:host,navigator,MediaRecorder:Recorder,requestAnimationFrame:fn=>fn(),Blob,Uint8Array,console
  });
  const capture=host.DKDSIO.createScope('capture-test').capture;
  const directory=await capture.chooseDirectory();
  assert.strictEqual(directory.name,'test-folder');
  await assert.rejects(capture.screenshot({directory:{name:'not-granted'}}),/请重新选择/);
  const shot=await capture.screenshot({prefix:'test/run',directory});
  assert.match(shot.path,/^test_run-[0-9-]+\.png$/);
  const starting=capture.startRecording((result,error)=>{assert.ifError(error);recorded=result;},{
    frameRate:15,videoBitsPerSecond:2000000,directory
  });
  assert.strictEqual(await capture.startRecording(),false,'A pending source picker blocks another recording request.');
  assert.strictEqual(await starting,true);
  assert.strictEqual(frameRate,15);
  assert.strictEqual(recorderOptions.videoBitsPerSecond,2000000);
  clock=2000;
  assert.strictEqual(capture.pauseRecording(),true);
  clock=8000;
  assert.strictEqual(capture.recording().elapsedMs,2000);
  assert.strictEqual(capture.resumeRecording(),true);
  clock=9000;
  assert.strictEqual(capture.recording().elapsedMs,3000);
  stoppedByBrowser();
  const result=await capture.stopRecording();
  assert.match(result.path,/^录屏-[0-9-]+\.webm$/);
  assert.strictEqual(recorded,result);
  assert.strictEqual(trackStops,1);
  assert.strictEqual(capture.recording(),null);
  assert.strictEqual(await capture.startRecording(undefined,{directory}),true);
  assert.strictEqual(await capture.stopRecording({discard:true}),null);
  assert.strictEqual(saveCalls,1);
  assert.strictEqual(trackStops,2);
  host.electronAPI.recordingUnsupported='Use the Android system recorder';
  assert.strictEqual(capture.support().screenshot,'');
  assert.strictEqual(capture.support().recording,'Use the Android system recorder');
  await assert.rejects(capture.startRecording(),/system recorder/);
}

// Disposable pure IPC model: exercise real host queue and byte-budget admission,
// without invoking capture_recording_frame or acquiring any screen pixels.
async function checkTauriRecordingBudget(){
  const calls=[];
  const host={location:{protocol:'http:',hostname:'tauri.localhost',pathname:'/src/index.html'},navigator:{userAgent:'Windows'},__TAURI__:{core:{invoke:async(command,{request})=>{
    assert.strictEqual(command,'capture_recording_session');calls.push(request);
    if(request.action==='begin')return {id:'test-id'};
    if(request.action==='finish')return {path:'test.webm'};
    return true;
  }}},MediaRecorder:{isTypeSupported:()=>true},document:{createElement:()=>({captureStream(){}})},createImageBitmap(){throw Error('No frame capture in this test');},btoa:binary=>'model-'+binary.length};
  vm.runInNewContext(read('src/core/host/tauri-capture-host.js'),{window:host,Uint8Array});
  const native=host.DKDSTauriCaptureHost;
  assert.strictEqual(native.recordingLimitMs(2000000),270000);
  assert.strictEqual(native.recordingLimitMs(4000000),270000);
  assert.strictEqual(native.recordingLimitMs(8000000),225000);
  assert(read('src-tauri/src/screenshot_file.rs').includes('RECORDING_MAX_BYTES: usize = 256 * 1024 * 1024'),'Keep the early-stop headroom below the actual hard native byte limit.');
  let stops=0,slices=[];
  const sink=await native.beginRecordingFile('test.webm','folder',()=>{stops++;});
  // Model the encoded Blob byte lengths without allocating 232 MiB or uploading
  // real pixels; representative bytes are sufficient for the IPC order test.
  const blob=size=>({size,slice(start,end){slices.push([start,end]);return {arrayBuffer:async()=>new ArrayBuffer(1)};}});
  for(let i=0;i<28;i++){
    await sink.push(blob(8*1024*1024));await Promise.resolve();
    assert.strictEqual(stops,i===27?1:0);
  }
  // The finishing recorder's final cluster is still accepted and explicitly
  // committed rather than discarded when the soft cap requests normal stop.
  await sink.push(blob(8*1024*1024));
  assert.strictEqual(stops,1);
  assert.deepStrictEqual(await sink.finish(false),{path:'test.webm'});
  assert.strictEqual(calls.filter(row=>row.action==='abort').length,0);
  assert.strictEqual(calls.at(-1).action,'finish');
  assert.strictEqual(calls.at(-1).count,116);
  assert.strictEqual(slices.length,116);
  assert(calls.filter(row=>row.action==='append').every((row,index)=>row.sequence===index));
  // Core connects the advertised time limit and soft byte callback to ordinary
  // MediaRecorder.stop, not discard; browser/electron behavior is independent.
  const notices=[],timers=[];let softStop,saved=0,pushed=0,trackStops=0;
  const track={stop(){trackStops++;},addEventListener(){}};
  class Recorder{
    constructor(){this.state='inactive';}
    start(){this.state='recording';}
    stop(){this.state='inactive';this.ondataavailable({data:new Blob(['final cluster'])});this.onstop();}
  }
  const ui={MediaRecorder:Recorder,performance:{now:()=>0},setTimeout(fn,delay){timers.push({fn,delay});return timers.length;},clearTimeout(){},
    DKDSTauriCaptureHost:{recordingType:()=> 'video/webm',recordingLimitMs:native.recordingLimitMs,recordingSource:async()=>({stream:{getTracks:()=>[track],getVideoTracks:()=>[track]},pause(){},close:async()=>{}}),beginRecordingFile:async(_name,_directory,onLimit)=>{softStop=onLimit;return {push:async()=>{pushed++;},finish:async discard=>{assert.strictEqual(discard,false);saved++;return {path:'bounded.webm'};}};}}};
  vm.runInNewContext(read('src/core/host/io-runtime.js'),{window:ui,navigator:{mediaDevices:{}},MediaRecorder:Recorder,requestAnimationFrame:fn=>fn(),Blob,Uint8Array,console});
  const core=ui.DKDSIO.createScope('tauri-budget').capture;
  assert.strictEqual(await core.startRecording((result,error)=>{assert.ifError(error);notices.push(result?.path);},{frameRate:8,videoBitsPerSecond:8000000}),true);
  assert.strictEqual(timers.at(-1).delay,225000);
  softStop();
  assert.strictEqual((await core.stopRecording()).path,'bounded.webm');
  assert.strictEqual(saved,1);assert.strictEqual(pushed,1);assert.strictEqual(trackStops,1);
  assert.deepStrictEqual(notices,['bounded.webm']);
}

// Automation may install plugins; a measurement plugin closes the ways around its authorization.
(async()=>{
  await checkCapture();
  await checkTauriRecordingBudget();
  const host={};
  const context=vm.createContext({window:host,structuredClone,console});host.window=host;
  vm.runInContext(read('src/core/host/automation-data-policy.js'),context);
  vm.runInContext(read('src/core/host/studio-kernel-runtime.js'),context);
  const kernel=host.DKDSKernel;
  assert.strictEqual(kernel.automationAllows('core.capabilities.invoke',{}),true);
  host.DKDSCapabilities={localProxy:()=>({tools:()=>[],guide:()=>'guide'})};
  assert.strictEqual(kernel.guide(),'guide');
  for(const id of ['plugin.package.install','plugin.package.validate'])assert.strictEqual(kernel.automationAllows(id,{}),true);
  assert.strictEqual(kernel.automationAllows('plugin.enable',{enabled:true}),true);
  assert.strictEqual(kernel.automationAllows('plugin.enable',{enabled:false}),false);
  for(const id of ['core.capabilities.invoke','plugin.uninstall','runtime.automation.run']){
    assert.strictEqual(kernel.automationAllows(id,{}),false);
    for(const source of ['mcp','ai-agent'])await assert.rejects(kernel.call(id,{},{source}),/测量插件/);
  }
  console.log('Core UI services PASS');
})().catch(error=>{console.error(error);process.exitCode=1;});
