(() => {
  'use strict';
  const win=window,invoke=win.__TAURI__?.core?.invoke,{protocol,hostname,pathname}=win.location;
  if(typeof invoke!=='function'||!/Windows/i.test(win.navigator?.userAgent||'')||
     !['/src/index.html','/src/plugin-window/index.html'].includes(pathname)||
     !((protocol==='tauri:'&&hostname==='localhost')||(['http:','https:'].includes(protocol)&&hostname==='tauri.localhost')))return;
  Object.defineProperty(win,'DKDSTauriTcpHost',{value:Object.freeze({
    supportsRelay:true,
    open:request=>invoke('tcp_open',{request:request||{}}),
    exchange:request=>invoke('tcp_exchange',{request:request||{}}),
    close:request=>invoke('tcp_close',{request:request||{}})
  })});
})();
