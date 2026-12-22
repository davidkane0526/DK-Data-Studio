(() => {
  'use strict';
  const win=window;
  if((!win.DKDSTauriProjectHost&&win.DKDSTauriActivityHost?.child!==true)||typeof win.__TAURI__?.core?.invoke!=='function')return;
  const intent=win.DKDSNativeUserIntent.createController();
  win.DKDSNativeUserIntent.install(intent);
  const clipboard=Object.freeze({
    async writeText(text){
      if(!intent.consume('clipboard',{source:'core.io.clipboard.writeText'}))return false;
      return (await win.__TAURI__.core.invoke('clipboard_write_text',{text:String(text??'')}))===true;
    }
  });
  Object.defineProperty(win,'DKDSTauriClipboardHost',{value:clipboard});
})();
