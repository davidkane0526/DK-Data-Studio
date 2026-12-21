(() => {
  'use strict';
  const win=window,invoke=win.__TAURI__?.core?.invoke;
  if(!win.DKDSTauriProjectHost||typeof invoke!=='function')return;
  const host=Object.freeze({
    saveReport:report=>invoke('diagnostics_save_report',{report:JSON.stringify(report)}),
    async openFolder(event){
      if(event?.type!=='click'||event.isTrusted!==true||event.currentTarget?.id!=='automationTestFolderBtn')return false;
      return (await invoke('diagnostics_open_folder'))===true;
    }
  });
  Object.defineProperty(win,'DKDSTauriDiagnosticsHost',{value:host});
})();
