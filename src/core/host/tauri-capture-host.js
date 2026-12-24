(() => {
  'use strict';
  const win=window,{invoke}=win.__TAURI__?.core||{},{protocol,hostname,pathname}=win.location;
  if(typeof invoke!=='function'||!/Windows/i.test(win.navigator?.userAgent||'')||
     pathname!=='/src/index.html'||!((protocol==='tauri:'&&hostname==='localhost')||
     (['http:','https:'].includes(protocol)&&hostname==='tauri.localhost')))return;
  const types=['video/webm;codecs=vp8','video/webm'];
  const type=()=>types.find(value=>win.MediaRecorder?.isTypeSupported?.(value))||'';
  async function recordingSource(frameRate,onFailure){
    // CapturePreview is asynchronous and only sees DKDS's own WebView pixels.
    // A fixed-size canvas keeps the video valid through window resizing.
    const bitmap=async()=>win.createImageBitmap(new Blob([await invoke('capture_recording_frame')],{type:'image/png'}));
    const first=await bitmap();
    const canvas=win.document.createElement('canvas');
    const ratio=Math.min(1,1280/first.width,720/first.height);
    canvas.width=Math.max(2,Math.floor(first.width*ratio/2)*2);
    canvas.height=Math.max(2,Math.floor(first.height*ratio/2)*2);
    const context=canvas.getContext('2d',{alpha:false});
    function paint(image){
      const scale=Math.min(canvas.width/image.width,canvas.height/image.height);
      const w=image.width*scale,h=image.height*scale;
      context.fillStyle='#000';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(image,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
    }
    try{paint(first);}finally{first.close();}
    const rate=Math.max(1,Math.min(8,frameRate));
    const stream=canvas.captureStream(rate);
    let stopped=false,paused=false,timer,inFlight=null;
    const schedule=delay=>{timer=win.setTimeout(pump,delay);};
    async function pump(){
      if(stopped)return;
      if(paused){schedule(125);return;}
      const before=win.performance.now();
      inFlight=bitmap();
      try{
        const image=await inFlight;
        try{if(!stopped&&!paused)paint(image);}finally{image.close();}
      }catch(error){if(!stopped&&!paused){onFailure(error);return;}}
      finally{inFlight=null;}
      if(!stopped)schedule(Math.max(0,1000/rate-(win.performance.now()-before)));
    }
    schedule(1000/rate);
    return {stream,pause:value=>{paused=value;},close:async()=>{
      stopped=true;win.clearTimeout(timer);stream.getTracks().forEach(track=>track.stop());
      // The native single-flight permit is released only when CapturePreview
      // returns. Do not let the next recording run ahead of this frame.
      await inFlight?.catch(()=>{});
    }};
  }
  async function encode(blob){
    const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
    for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
    return win.btoa(binary);
  }
  // Native caps remain 256 MiB / 5 minutes. Leave at least 32 MiB for
  // queued/final clusters and stop explicitly before the hard cap.
  const SOFT_RECORDING_BYTES=224*1024*1024;
  const recordingLimitMs=bitsPerSecond=>Math.min(270000,Math.floor(SOFT_RECORDING_BYTES*8/bitsPerSecond/15)*15000);
  async function beginRecordingFile(name,directoryId,onLimit){
    const rpc=request=>invoke('capture_recording_session',{request});
    const {id}=await rpc({action:'begin',name,directoryId});
    let queue=Promise.resolve(),queued=0,sequence=0,error=null,closed=false,aborting=false,received=0,limitNotified=false;
    return {
      push(blob){
        if(closed||error)return Promise.reject(error||new Error('录屏会话已结束。'));
        if(queued+blob.size>8*1024*1024)return Promise.reject(new Error('写盘跟不上录屏速度，请降低画质。'));
        queued+=blob.size;received+=blob.size;
        const write=queue.then(async()=>{
          if(error)throw error;
          for(let start=0;start<blob.size&&!aborting;start+=2*1024*1024){
            const base64=await encode(blob.slice(start,start+2*1024*1024));
            if(aborting)break;
            await rpc({action:'append',id,sequence,base64});
            sequence++;
          }
        }).finally(()=>{queued-=blob.size;});
        queue=write.catch(reason=>{error=reason;});
        if(!limitNotified&&received>=SOFT_RECORDING_BYTES){limitNotified=true;void write.then(()=>onLimit?.(),()=>{});}
        return write;
      },
      async finish(discard=false){
        if(closed)throw new Error('录屏会话已结束。');
        closed=true;aborting=discard;
        await queue;
        if(discard||error){
          await rpc({action:'abort',id}).catch(()=>{});
          if(!discard)throw error;
          return null;
        }
        try{return await rpc({action:'finish',id,count:sequence});}
        catch(reason){await rpc({action:'abort',id}).catch(()=>{});throw reason;}
      }
    };
  }

  // Capability is explicit and side-effect-free. Old signed hosts may not
  // recognize the command; they continue to expose the original WebM UI.
  async function nativeRecordingCapability(){
    try{
      const result=await invoke('capture_native_recording_support');
      const supported=result?.supported===true&&Array.isArray(result.frameRates)&&result.frameRates.length===2&&
        result.frameRates.includes(15)&&result.frameRates.includes(30);
      return {supported,active:supported?result.active:null};
    }catch{return {supported:false,active:null};}
  }
  // This opens a native popup only. Its genuine selection is the authority
  // to start; no renderer FPS, target HWND or raw output path is supplied.
  function chooseNativeRecording({name,directoryId}){
    return invoke('capture_native_recording_choose',{name,directoryId:directoryId??null});
  }
  function nativeRecordingControl(action,id){
    return invoke('capture_native_recording_control',{request:{action,id}});
  }
  Object.defineProperty(win,'DKDSTauriCaptureHost',{value:Object.freeze({
    pickCaptureDirectory:()=>invoke('capture_pick_directory'),
    captureScreenshot:({name,directoryId})=>invoke('capture_screenshot',{name,directoryId}),
    recordingType:type,
    recordingInfo:'仅录制当前 DKDS 窗口（不含声音），最长 4 分 30 秒；高画质或接近容量上限时提前结束并保存。',
    recordingLimitMs,
    recordingFrameRates:Object.freeze([4,8]),
    recordingUnsupported:type()&&typeof win.document?.createElement('canvas').captureStream==='function'&&typeof win.createImageBitmap==='function'
      ?'':'当前 WebView2 不支持录屏编码。',
    recordingSource,beginRecordingFile,nativeRecordingCapability,chooseNativeRecording,nativeRecordingControl
  })});
})();
