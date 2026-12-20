(() => {
  'use strict';
  const win=window,invoke=win.__TAURI__?.core?.invoke;
  if(!win.DKDSTauriProjectHost||typeof invoke!=='function')return;
  const bridge=Object.freeze({
    async choose(event){
      // Rust also requires a real native file choice and confirmation. This
      // check prevents an ordinary renderer action from opening those dialogs.
      if(event?.type!=='click'||event.isTrusted!==true||event.currentTarget?.id!=='pluginManagerInstallBtn')return null;
      return invoke('plugin_zip_stage');
    }
  });
  Object.defineProperty(win,'DKDSTauriPluginStageHost',{value:bridge});
})();
