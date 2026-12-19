(() => {
  'use strict';
  const win=window;
  if(!win.DKDSTauriProjectHost||typeof win.__TAURI__?.core?.invoke!=='function')return;
  const intent=win.DKDSNativeUserIntent.createController();
  win.DKDSNativeUserIntent.install(intent);
  async function save(options,format){
    if(!intent.consume('export',{source:options.source}))return false;
    const request={defaultName:options.defaultName,format,content:format==='text'?options.content:options.base64};
    return (await win.__TAURI__.core.invoke('export_save',{request}))||false;
  }
  const exportHost=Object.freeze({
    saveText:options=>save(options,'text'),
    saveBase64:options=>save(options,'base64')
  });
  Object.defineProperty(win,'DKDSTauriExportHost',{value:exportHost});
})();
