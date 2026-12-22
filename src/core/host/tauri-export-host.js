(() => {
  'use strict';
  const win=window;
  const main=!!win.DKDSTauriProjectHost,child=win.DKDSTauriActivityHost?.child===true;
  if((!main&&!child)||typeof win.__TAURI__?.core?.invoke!=='function')return;
  const intent=win.DKDSNativeUserIntent.createController();
  win.DKDSNativeUserIntent.install(intent);
  async function save(options,format){
    if(!intent.consume('export',{source:options.source}))return false;
    const request={defaultName:options.defaultName,format,content:format==='text'?options.content:options.base64};
    return (await win.__TAURI__.core.invoke('export_save',{request}))||false;
  }
  async function exportSdkBundle(event){
    const control=event?.currentTarget;
    if(event?.isTrusted!==true||event.type!=='click'||control?.id!=='pluginManagerExportSdkBtn')return null;
    const grant=intent.consume('export',{source:'core.plugin-manager.export-sdk'});
    if(!grant||grant.control!==win.DKDSNativeUserIntent.describeControl(control))return null;
    return win.__TAURI__.core.invoke('sdk_export');
  }
  const exportHost=Object.freeze({
    saveText:options=>save(options,'text'),
    saveBase64:options=>save(options,'base64'),
    ...(main?{exportSdkBundle}:{})
  });
  Object.defineProperty(win,'DKDSTauriExportHost',{value:exportHost});
})();
