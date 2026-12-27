'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
function load(pathname='/src/index.html',recording=false,options={}){
  const calls=[],window={
    location:{hostname:'tauri.localhost',protocol:'http:',pathname},
    navigator:{userAgent:'Windows NT 10.0'},DKDSPlatform:{isTauriPreview:()=>true},
    __TAURI__:{core:{invoke:async(cmd,args)=>{
      calls.push({cmd,args});
      if(cmd.startsWith('capture_native_recording_'))return options.onNative?options.onNative(cmd,args):{supported:false};
      if(cmd==='capture_recording_frame')return options.onFrame?options.onFrame():Uint8Array.from([137,80,78,71]).buffer;
      if(cmd==='capture_recording_session'){
        if(options.onRequest)await options.onRequest(args.request);
        if(args.request.action==='begin')return {id:'session'};
        if(args.request.action==='finish')return {path:'C:/test/recording.webm'};
        return true;
      }
      if(cmd==='capture_pick_directory')return options.cancelFolder?null:{id:'opaque-dir',name:'Picked'};
      return {path:'C:/test/screenshot.png'};
    }}}
  };
  class MediaRecorder {
    constructor(){this.state='inactive';}
    static isTypeSupported(type){return type==='video/webm;codecs=vp8';}
    start(){this.state='recording';}
    pause(){this.state='paused';}
    resume(){this.state='recording';}
    stop(){this.state='inactive';this.ondataavailable({data:new Blob([Uint8Array.from([26,69,223,163])])});this.onstop();}
  }
  const track={stops:0,stop(){this.stops++;},addEventListener(){}};
  if(recording)Object.assign(window,{MediaRecorder,btoa,performance,setTimeout,clearTimeout,
    createImageBitmap:async()=>({width:1680,height:1000,close(){}}),
    document:{createElement:()=>({getContext:()=>({fillRect(){},drawImage(){}}),
      captureStream:()=>({getTracks:()=>[track],getVideoTracks:()=>[track]})})}});
  Object.assign(window,options.window);
  const ctx=vm.createContext({window,navigator:{},Blob,Uint8Array,MediaRecorder,
    requestAnimationFrame:callback=>queueMicrotask(callback)});
  for(const file of ['src/core/host/tauri-capture-host.js','src/core/host/io-runtime.js'])vm.runInContext(read(file),ctx);
  return {window,calls,capture:window.DKDSIO.capture,track};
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
test('Tauri recording uses only own-window frames, opaque folder and existing controls',async()=>{
  const {capture,calls,track}=load('/src/index.html',true);
  const support=capture.support();
  assert.equal(support.recording,'');
  assert.deepEqual(Array.from(support.recordingFrameRates),[4,8]);
  const directory=await capture.chooseDirectory();
  assert.equal(await capture.startRecording(null,{directory,frameRate:8}),true);
  assert.equal(capture.recording().state,'recording');
  assert.equal(capture.pauseRecording(),true);
  assert.equal(capture.recording().state,'paused');
  assert.equal(capture.resumeRecording(),true);
  assert.equal((await capture.stopRecording()).path,'C:/test/recording.webm');
  assert.ok(track.stops>0);
  const requests=calls.filter(row=>row.cmd==='capture_recording_session').map(row=>row.args.request);
  assert.deepEqual(requests.map(row=>row.action),['begin','append','finish']);
  assert.equal(requests[0].directoryId,'opaque-dir');
  assert.match(requests[0].name,/^录屏-.*\.webm$/);
  assert.equal(requests[1].sequence,0);
  assert.equal(requests[2].count,1);
  assert.equal(await capture.startRecording(null,{frameRate:8}),true);
  assert.equal(await capture.stopRecording({discard:true}),null);
  assert.equal(calls.filter(row=>row.args?.request?.action==='finish').length,1);
  assert.equal(calls.at(-1).args.request.action,'abort');
});
test('a stopped recording drains an in-flight frame before allowing another capture',async()=>{
  let resolveFrame,frameCount=0,timerId=0;
  const waitingFrame=new Promise(resolve=>{resolveFrame=resolve;});
  const timers=new Map();
  const bytes=Uint8Array.from([137,80,78,71]).buffer;
  const {capture,calls}=load('/src/index.html',true,{
    onFrame:()=>++frameCount===2?waitingFrame:bytes,
    window:{setTimeout:callback=>{timers.set(++timerId,callback);return timerId;},clearTimeout:id=>timers.delete(id)}
  });
  assert.equal(await capture.startRecording(null,{frameRate:8}),true);
  const pump=timers.get(1);
  timers.delete(1);
  void pump();
  assert.equal(frameCount,2);
  let stopped=false;
  const end=capture.stopRecording({discard:true}).then(result=>{stopped=true;return result;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(stopped,false);
  assert.equal(capture.recording().state,'aborting');
  assert.equal(await capture.startRecording(null,{frameRate:8}),false);
  resolveFrame(bytes);
  assert.equal(await end,null);
  assert.equal(await capture.startRecording(null,{frameRate:8}),true);
  assert.equal(await capture.stopRecording({discard:true}),null);
  assert.equal(calls.filter(row=>row.cmd==='capture_recording_frame').length,3);
});
test('cancelling the folder chooser leaves recording on its native default',async()=>{
  const {capture,calls}=load('/src/index.html',true,{cancelFolder:true});
  const folder=await capture.chooseDirectory();
  assert.equal(folder,null);
  assert.equal(await capture.startRecording(null,{directory:folder,frameRate:8}),true);
  assert.equal((await capture.stopRecording()).path,'C:/test/recording.webm');
  const save=calls.find(row=>row.args?.request?.action==='begin');
  assert.ok(save);
  assert.equal(save.args.request.directoryId,undefined);
});
test('recording sink caps pending bytes, waits for the ordered chunk queue and finishes once',async()=>{
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  const {window,calls}=load('/src/index.html',true,{onRequest:async req=>{
    if(req.action==='append'&&req.sequence===0)await wait;
  }});
  const sink=await window.DKDSTauriCaptureHost.beginRecordingFile('clip.webm');
  const first=sink.push(new Blob([new Uint8Array(3*1024*1024)]));
  const second=sink.push(new Blob([new Uint8Array(4*1024*1024)]));
  await assert.rejects(sink.push(new Blob([new Uint8Array(2*1024*1024)])),/写盘跟不上/);
  const done=sink.finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(!calls.some(row=>row.args.request.action==='finish'));
  release();
  await Promise.all([first,second,done]);
  const rows=calls.map(row=>row.args.request);
  assert.deepEqual(rows.map(row=>row.action),['begin','append','append','append','append','finish']);
  assert.deepEqual(rows.slice(1,-1).map(row=>row.sequence),[0,1,2,3]);
  assert.ok(rows.slice(1,-1).every(row=>Buffer.from(row.base64,'base64').length<=2*1024*1024));
  assert.equal(rows.at(-1).count,4);
  await assert.rejects(sink.finish(),/已结束/);
});
test('independent and untrusted origins have no Tauri screenshot capability',()=>{
  const {window,capture}=load('/src/plugin-window/index.html');
  assert.equal(window.DKDSTauriCaptureHost,undefined);
  assert.equal(capture.support().hostUnavailable,true);
  const caps=JSON.parse(read('src-tauri/capabilities/dedicated-activity.json'));
  for(const command of ['screenshot','recording-frame','save-recording','recording-session','native-recording-support','native-recording-choose','native-recording-control'])assert.ok(!caps.permissions.includes('allow-capture-'+command));
});

const nativeSupport={supported:true,frameRates:[15,30]};
const waitFor=async(predicate)=>{
  for(let n=0;n<160;n++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}
  assert.fail('native state was not observed');
};
test('old Tauri capability probe does not expose native mode or start any capture',async()=>{
  const {capture,calls}=load('/src/index.html',true);
  assert.equal(await capture.nativeRecordingSupport(),false);
  assert.deepEqual(Array.from(capture.support().recordingFrameRates),[4,8]);
  assert.deepEqual(calls.map(row=>row.cmd),['capture_native_recording_support']);
  await assert.rejects(capture.startRecording(null,{nativeMode:true,frameRate:8}),/不支持原生/);
  assert.ok(!calls.some(row=>row.cmd==='capture_native_recording_choose'||row.cmd==='capture_recording_frame'));
});
test('native menu selects real owner session and uses only exact native control, no WebM frames',async()=>{
  let state='starting';
  const {capture,calls}=load('/src/index.html',true,{onNative:(cmd,args)=>{
    if(cmd.endsWith('_support'))return nativeSupport;
    if(cmd.endsWith('_choose')){state='recording';return {state:'starting',id:'17'};}
    const {action,id}=args.request;assert.equal(id,'17');
    if(action==='pause')state='paused';
    if(action==='resume')state='recording';
    if(action==='stop')state='saved';
    return {id,state,...state==='saved'?{name:'clip.mp4',path:'C:/test/clip.mp4'}:{}};
  }});
  assert.equal(await capture.nativeRecordingSupport(),true);
  const directory=await capture.chooseDirectory();
  const ended=[];
  assert.equal(await capture.startRecording((result,error)=>ended.push({result,error}),{directory,frameRate:8,nativeMode:true}),true);
  await waitFor(()=>capture.recording()?.state==='recording');
  assert.equal(capture.recording().native,true);
  assert.equal(capture.pauseRecording(),true);
  await waitFor(()=>capture.recording()?.state==='paused');
  assert.equal(capture.resumeRecording(),true);
  await waitFor(()=>capture.recording()?.state==='recording');
  assert.equal((await capture.stopRecording()).path,'C:/test/clip.mp4');
  assert.equal(capture.recording(),null);
  await waitFor(()=>ended.length===1);
  assert.equal(ended[0].error,null);
  const choose=calls.find(row=>row.cmd==='capture_native_recording_choose');
  assert.equal(choose.args.directoryId,'opaque-dir');
  assert.match(choose.args.name,/^录屏-.*\.mp4$/);
  assert.deepEqual(Object.keys(choose.args).sort(),['directoryId','name']);
  assert.ok(!calls.some(row=>row.cmd==='capture_recording_frame'||row.cmd==='capture_recording_session'));
});
test('a native recorder that auto-commits while paused completes once without a renderer stop',async()=>{
  let state='recording';const ended=[];
  const {capture,calls}=load('/src/index.html',true,{onNative:(cmd,args)=>{
    if(cmd.endsWith('_support'))return nativeSupport;
    if(cmd.endsWith('_choose'))return {state:'starting',id:'71'};
    const {action,id}=args.request;assert.equal(id,'71');
    if(action==='pause')state='paused';
    else assert.equal(action,'status');
    return {id,state,...(state==='saved'?{name:'deadline.mp4',path:'C:/test/deadline.mp4'}:{})};
  }});
  assert.equal(await capture.startRecording((result,error)=>ended.push({result,error}),{nativeMode:true}),true);
  await waitFor(()=>capture.recording()?.state==='recording');
  assert.equal(capture.pauseRecording(),true);
  await waitFor(()=>capture.recording()?.state==='paused');
  state='saved';
  await waitFor(()=>ended.length===1);
  assert.equal(ended[0].result.path,'C:/test/deadline.mp4');
  assert.equal(ended[0].result.committed,true);assert.equal(ended[0].error,null);
  assert.equal(capture.recording(),null);
  assert.ok(!calls.some(r=>['stop','cancel'].includes(r.args?.request?.action)));
});
test('native resize reason is returned only with a committed old-size clip',async()=>{
  const ended=[];let done=false;
  const {capture}=load('/src/index.html',true,{onNative:(cmd,args)=>{
    if(cmd.endsWith('_support'))return nativeSupport;
    if(cmd.endsWith('_choose'))return {state:'starting',id:'72'};
    assert.equal(args.request.action,'status');
    return done?{id:'72',state:'saved',name:'prior.mp4',stopReason:'window-resized'}:{id:'72',state:'recording'};
  }});
  assert.equal(await capture.startRecording((r,e)=>ended.push({r,e}),{nativeMode:true}),true);
  await waitFor(()=>capture.recording()?.state==='recording');done=true;
  await waitFor(()=>ended.length===1);assert.equal(ended[0].e,null);
  assert.equal(ended[0].r.stopReason,'window-resized');assert.equal(ended[0].r.committed,true);
  assert.equal(ended[0].r.name,'prior.mp4');
});
test('dismissed or unsupported native menu never silently starts WebM; only explicit fallback may',async()=>{
  let choice={state:'dismissed'};
  const {capture,calls}=load('/src/index.html',true,{onNative:(cmd)=>cmd.endsWith('_support')?nativeSupport:choice});
  assert.equal(await capture.startRecording(null,{nativeMode:true,frameRate:8}),false);
  choice={state:'unsupported',error:'请选择本地文件夹'};
  await assert.rejects(capture.startRecording(null,{nativeMode:true,frameRate:8}),/本地文件夹/);
  choice={state:'starting'};
  await assert.rejects(capture.startRecording(null,{nativeMode:true,frameRate:8}),/未开始/);
  assert.ok(!calls.some(row=>row.cmd==='capture_recording_frame'));
  choice={state:'fallback'};
  assert.equal(await capture.startRecording(null,{nativeMode:true,frameRate:8}),true);
  assert.equal((await capture.stopRecording()).path,'C:/test/recording.webm');
  assert.ok(calls.some(row=>row.cmd==='capture_recording_frame'));
});
test('native status mismatch and transport failure cannot release or silently replace a session; retry exact id',async()=>{
  let stopAttempts=0,wrong=true;
  const {capture,calls}=load('/src/index.html',true,{onNative:(cmd,args)=>{
    if(cmd.endsWith('_support'))return nativeSupport;
    if(cmd.endsWith('_choose'))return {state:'starting',id:'27'};
    const {action,id}=args.request;
    assert.equal(id,'27');
    if(action==='status')return {state:'recording',id:wrong?'older':'27'};
    if(action==='stop'){
      if(++stopAttempts===1)throw Error('transport unavailable');
      return {state:'saved',id,name:'saved.mp4',cleanupError:'cleanup warning'};
    }
    throw Error('unexpected action');
  }});
  assert.equal(await capture.startRecording(null,{nativeMode:true}),true);
  await waitFor(()=>!!capture.recording()?.transportError);
  assert.equal(await capture.startRecording(null,{nativeMode:true}),false);
  wrong=false;
  await waitFor(()=>capture.recording()?.state==='recording');
  await assert.rejects(capture.stopRecording(),/transport unavailable/);
  assert.ok(capture.recording());
  assert.equal(await capture.startRecording(null,{nativeMode:true}),false);
  const saved=await capture.stopRecording();
  assert.equal(saved.committed,true);assert.equal(saved.path,null);assert.equal(saved.name,'saved.mp4');
  assert.equal(saved.cleanupError,'cleanup warning');
  assert.equal(capture.recording(),null);
  assert.ok(!calls.some(row=>row.cmd==='capture_recording_frame'));
});
test('native cancel terminal and asynchronous failure are reported without fallback',async()=>{
  let state='recording';
  const {capture,calls}=load('/src/index.html',true,{onNative:(cmd,args)=>{
    if(cmd.endsWith('_support'))return nativeSupport;
    if(cmd.endsWith('_choose'))return {state:'starting',id:'44'};
    if(args.request.action==='cancel')state='cancelled';
    return {id:'44',state,error:state==='failed'?'窗口不可见':undefined};
  }});
  assert.equal(await capture.startRecording(null,{nativeMode:true}),true);
  await waitFor(()=>capture.recording()?.state==='recording');
  assert.equal(await capture.stopRecording({discard:true}),null);
  state='recording';const ended=[];
  assert.equal(await capture.startRecording((r,e)=>ended.push({r,e}),{nativeMode:true}),true);
  await waitFor(()=>capture.recording()?.state==='recording');
  state='failed';
  await waitFor(()=>ended.length===1);
  assert.match(ended[0].e.message,/窗口不可见/);
  assert.equal(capture.recording(),null);
  assert.ok(!calls.some(row=>row.cmd==='capture_recording_frame'));
});

test('capture panel prefers native MP4 after positive support, preserving explicit WebM and legacy controls',async()=>{
  const setup=(supported,frameRates=[4,8],result=null)=>{
    const fields=new Map(),actions=new Map(),statuses=[];
    const element=()=>({dataset:{},classList:{toggle(){},contains(){return false;}},setAttribute(){}});
    const slot=()=>({value:{},update(){}});
    let activate,open,startOptions,close;
    const units={
      popover:{detached(spec){close=spec.onClose;return {header:{element:element(),actionHost:element()},element:element(),body:element(),reposition(){},close};}},
      movableWindow:{adopt(){return {dispose(){},clamp(){}};}},
      action:{create(_host,spec){const button=element();actions.set(spec.id,{button,spec});return {button};}},
      layout:{create:element,apply(){}},panel:{create:()=>({body:element()})},note:{create:element},
      field:{create(_host,spec){
        const row={spec,options:spec.options,control:{disabled:spec.disabled},setOptions(options,value){row.options=options;row.selected=value?.value;}};
        fields.set(spec.id,row);return row;
      }}
    };
    vm.runInNewContext(read('src/plugins/screen-capture/plugin.js'),{DKDSPlugins:{define(_m,fn){activate=fn;}}});
    const provider=activate({runtime:{},io:{capture:{support:()=>({recordingFrameRates:frameRates,recording:'',recordingInfo:'WebM'}),
      nativeRecordingSupport:async()=>supported,recording:()=>null,startRecording:async(callback,options)=>{startOptions=options;if(result)callback(result,null);return false;}}},
      status:{set(value){statuses.push(value);}},ui:{unitTemplates:units,dom:{create:element,append(){},query:()=>null},
        statusBar:{add:slot},menus:{add(spec){open=()=>spec.onClick({currentTarget:{getBoundingClientRect:()=>({left:24,bottom:42})}});}}}});
    open();return {fields,actions,statuses,provider,open:()=>open(),close:()=>close(),get startOptions(){return startOptions;}};
  };
  const resized=setup(true,[4,8],{committed:true,path:'C:/test/clip.mp4',stopReason:'window-resized'});
  await new Promise(resolve=>setImmediate(resolve));
  await resized.actions.get('screen-capture-recording').spec.onInvoke();
  assert.equal(resized.statuses.at(-1),'窗口大小已改变，原尺寸录屏已保存到 C:/test/clip.mp4');
  const old=setup(false);
  const oldRates=old.fields.get('screenCaptureFrameRate');
  assert.deepEqual(Array.from(oldRates.options,x=>x.value),['4','8']);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(Array.from(oldRates.options,x=>x.value),['4','8']);
  assert.equal(old.fields.get('screenCaptureQuality').control.disabled,false);
  const current=setup(true),rates=current.fields.get('screenCaptureFrameRate');
  assert.deepEqual(Array.from(rates.options,x=>x.value),['4','8']);
  assert.equal(current.actions.get('screen-capture-recording').button.disabled,true);
  await current.actions.get('screen-capture-recording').spec.onInvoke();assert.equal(current.startOptions,undefined,'no premature fallback before native capability is known');
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(Array.from(rates.options,x=>x.value),['4','8','native-mp4']);
  const quality=current.fields.get('screenCaptureQuality').control;
  assert.equal(rates.selected,'native-mp4');assert.equal(quality.disabled,true);assert.equal(current.actions.get('screen-capture-recording').button.disabled,false);
  await current.actions.get('screen-capture-recording').spec.onInvoke();
  assert.equal(current.startOptions.nativeMode,true);assert.equal(current.startOptions.frameRate,8);
  rates.spec.onChange({target:{value:'4'}});assert.equal(quality.disabled,false);
  await current.actions.get('screen-capture-recording').spec.onInvoke();
  assert.equal(current.startOptions.nativeMode,false);assert.equal(current.startOptions.frameRate,4);
  // A user may choose WebM before the asynchronous native capability arrives.
  const defaultNative=setup(true);
  await new Promise(resolve=>setImmediate(resolve));
  defaultNative.close();
  const update=defaultNative.provider.prepareMainHotUpdate({pluginId:'builtin.screen-capture',version:'1.1.4'});
  assert.equal(update.ready,true,'automatic native default must not block idle hot updates');assert.equal(update.release(),true);
  const explicit=setup(true),explicitRates=explicit.fields.get('screenCaptureFrameRate');
  explicitRates.spec.onChange({target:{value:'4'}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(explicitRates.selected,'4');
  assert.equal(explicit.fields.get('screenCaptureQuality').control.disabled,false);
  await explicit.actions.get('screen-capture-recording').spec.onInvoke();
  assert.equal(explicit.startOptions.nativeMode,false);assert.equal(explicit.startOptions.frameRate,4);
  explicit.close();explicit.open();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(explicit.fields.get('screenCaptureFrameRate').selected,'4');
  await explicit.actions.get('screen-capture-recording').spec.onInvoke();
  assert.equal(explicit.startOptions.nativeMode,false);assert.equal(explicit.startOptions.frameRate,4);
  // Electron has no native-MP4 capability; its 30 fps default is unchanged.
  const electron=setup(false,[15,30,60]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(electron.fields.get('screenCaptureFrameRate').spec.value,'30');
  await electron.actions.get('screen-capture-recording').spec.onInvoke();
  assert.equal(electron.startOptions.nativeMode,false);assert.equal(electron.startOptions.frameRate,30);
});

test('lost native chooser response reattaches exact same-page active session without a second start',async()=>{
  let active=false,chooses=0;
  const {capture,calls}=load('/src/index.html',true,{onNative:(cmd,args)=>{
    if(cmd.endsWith('_support'))return {...nativeSupport,active:active?{state:'recording',id:'90'}:null};
    if(cmd.endsWith('_choose')){chooses++;active=true;throw Error('response disconnected');}
    assert.equal(args.request.id,'90');
    if(args.request.action==='stop'){active=false;return {state:'saved',id:'90',name:'native.mp4'};}
    return {state:'recording',id:'90'};
  }});
  assert.equal(await capture.startRecording(null,{nativeMode:true}),true);
  assert.equal(capture.recording().state,'recording');
  assert.equal(chooses,1);
  assert.equal((await capture.stopRecording()).name,'native.mp4');
  assert.ok(!calls.some(row=>row.cmd==='capture_recording_frame'));
});

test('native recording ACL grants exactly capability probe, real popup choice and session control to bundled MAIN only',()=>{
  const expected=['capture_native_recording_support','capture_native_recording_choose','capture_native_recording_control'].sort();
  const manifest=read('src-tauri/build.rs');
  const declared=Array.from(manifest.matchAll(/"([a-z_]*capture_native_recording_[a-z_]*)"/g),row=>row[1]).sort();
  assert.deepEqual(declared,expected,'application command manifest must register exact IPC commands');
  const handlers=read('src-tauri/src/main.rs');
  const registered=Array.from(handlers.matchAll(/screenshot_ipc::(capture_native_recording_[a-z_]+)/g),row=>row[1]).sort();
  assert.deepEqual(registered,expected,'exact native recording handlers; no direct start command');
  const main=JSON.parse(read('src-tauri/capabilities/main-project.json'));
  assert.deepEqual(main.windows,['main']);
  assert.equal(main.remote,undefined);assert.notEqual(main.local,false);
  assert.deepEqual(main.permissions.filter(p=>p.startsWith('allow-capture-native-recording-')).sort(),
    expected.map(command=>'allow-'+command.replaceAll('_','-')).sort());
  for(const name of ['dedicated-activity','confirm-dialog','official-hot-main-preview']){
    const scope=JSON.parse(read('src-tauri/capabilities/'+name+'.json'));
    assert.ok(!scope.permissions.some(p=>p.startsWith('allow-capture-native-recording-')),name+' must not receive native recording rights');
  }
});

test('native recording prepares the exact private encoder before capture and rechecks owner and dimensions',()=>{
  const worker=read('src-tauri/src/native_recording_host_worker.rs');
  const start=worker.slice(worker.indexOf('fn start(reservation:NativeReservation,requested_name:String,fps:u32)'),worker.indexOf('fn tick(&mut self)'));
  assert.match(start,/Owner::new\(reservation\)[\s\S]*!\[15,30\]\.contains\(&fps\)[\s\S]*target_preflight\(&owner\.target\(\)\?\)\?[\s\S]*frames::encoded_dimensions\(source_width,source_height\)\?[\s\S]*with_directory\(encoder::HandleOutput::from_directory\)[\s\S]*Encoder::new_product\(output,width,height,fps,clock\.period\(\)\)\?[\s\S]*Capture::start\(owner\.target\(\)\?\)\?/);
  assert.match(start,/capture\.size\.Width as usize,capture\.size\.Height as usize\)\s*!=\s*\(source_width,source_height\)[\s\S]*capture\.encoded_size!=\(width,height\)[\s\S]*return Err[\s\S]*owner\.target\(\)\?;\s*owner\.get\(\)\.started\(\)\?/);
  assert.doesNotMatch(start,/clock\.offer|\.push\(|frame\.Close|thread::sleep/,'startup must not trim or invent frames');
  const tick=worker.slice(worker.indexOf('fn tick(&mut self)'),worker.indexOf('fn pause(&mut self)'));
  assert.match(tick,/SystemRelativeTime\(\)[\s\S]*clock\.offer\(stamp\)\?[\s\S]*\.push\(time,data\)\?/);
  assert.match(tick,/frame_geometry_matches\(&frame\)\?[\s\S]*clock\.offer\(stamp\)\?[\s\S]*read_current_nv12\(&frame\)\?/,
    'even throttled frames check dimensions, but only accepted authentic frames are copied');
  assert.match(tick,/frame\.Close\(\)[\s\S]*self\.owner\.target\(\)\?[\s\S]*\.push\(time,data\)\?/);
});
