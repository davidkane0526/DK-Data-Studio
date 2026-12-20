(() => {
  'use strict';
  const win=window,{invoke}=win.__TAURI__?.core||{},{protocol,hostname,pathname}=win.location;
  if(typeof invoke!=='function'||!/Windows/i.test(win.navigator?.userAgent||'')||
     pathname!=='/src/index.html'||!((protocol==='tauri:'&&hostname==='localhost')||
     (['http:','https:'].includes(protocol)&&hostname==='tauri.localhost')))return;
  Object.defineProperty(win,'DKDSTauriCaptureHost',{value:Object.freeze({
    pickCaptureDirectory:()=>invoke('capture_pick_directory'),
    captureScreenshot:({name,directoryId})=>invoke('capture_screenshot',{name,directoryId}),
    recordingUnsupported:'Tauri 预览暂不支持录屏。'
  })});
})();
