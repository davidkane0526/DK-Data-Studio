(() => {
  'use strict';
  const win=window, invoke=win.__TAURI__?.core?.invoke, {hostname,protocol,pathname}=win.location;
  if(typeof invoke!=='function'||pathname!=='/src/index.html'||
      !((hostname==='localhost'&&protocol==='tauri:')||(hostname==='tauri.localhost'&&['http:','https:'].includes(protocol))))return;
  // Narrow native commands; no caller-supplied URL, key, path, bytes or installer arguments.
  Object.defineProperty(win,'DKDSTauriPreviewUpdateHost',{value:Object.freeze({
    status:()=>invoke('preview_update_status',{check:false}),
    check:()=>invoke('preview_update_status',{check:true}),
    download:()=>invoke('preview_update_download'),
    install:()=>invoke('preview_update_request_install')
  })});
  // The UI update host can return verified CSS only. It accepts no URL, path,
  // version, signature, or content from the renderer.
  Object.defineProperty(win,'DKDSTauriUiHotHost',{value:Object.freeze({
    status:()=>invoke('ui_hot_status'),
    check:()=>invoke('ui_hot_check'),
    css:()=>invoke('ui_hot_css')
  })});
})();
