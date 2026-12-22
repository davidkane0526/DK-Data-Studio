(() => {
  'use strict';
  const w=window,{protocol,hostname,pathname}=w.location,invoke=w.__TAURI__?.core?.invoke;
  if(typeof invoke!=='function'||pathname!=='/src/index.html'||
    !((protocol==='tauri:'&&hostname==='localhost')||(['http:','https:'].includes(protocol)&&hostname==='tauri.localhost')))return;
  const call=(operation,options={})=>invoke('lan_web_service',{request:{operation,...options}});
  Object.defineProperty(w,'DKDSTauriLanWebHost',{value:Object.freeze({
    lanWebGetStatus:()=>call('status'),lanWebGetSettings:()=>call('status'),
    lanWebSetSettings:({enabled,noKey,port,address})=>call('apply',{enabled,noKey,port,address}),
    lanWebStartPrivate:(event,{port,login})=>{
      if(!(event instanceof Event)||event.isTrusted!==true||event.currentTarget!==document.getElementById('lanWebStartPrivateBtn'))return;
      return call('startPrivateProjectTransport',{port,login});
    },
    lanWebStop:()=>call('stop'),lanWebRegenerateKey:()=>call('rotate'),
    lanWebOpen:event=>{
      if(!(event instanceof Event)||event.isTrusted!==true||event.currentTarget!==document.getElementById('lanWebOpenBtn'))return;
      return call('open');
    },
    lanWebShareCurrent:event=>{
      if(!(event instanceof Event)||event.isTrusted!==true||event.currentTarget!==document.getElementById('lanWebShareCurrentBtn'))return;
      return call('shareCurrentProject');
    },
    lanWebSharePublicTables:event=>{
      if(!(event instanceof Event)||event.isTrusted!==true||event.currentTarget!==document.getElementById('lanWebSharePublicTablesBtn'))return;
      return call('sharePublicProjectTables');
    },
    lanWebStopCurrent:()=>call('stopCurrentProject'),
    lanWebMakeQr:({text})=>w.DKDSTauriLanQr?.toDataURL(text,{margin:2,width:240,errorCorrectionLevel:'M'})
  })});
})();
