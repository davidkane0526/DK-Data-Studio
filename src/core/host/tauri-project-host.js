(() => {
  'use strict';
  const win=window, invoke=win.__TAURI__?.core?.invoke;
  const host=win.location.hostname, scheme=win.location.protocol;
  if(typeof invoke!=='function'||
      !((host==='localhost'&&scheme==='tauri:')||(host==='tauri.localhost'&&['http:','https:'].includes(scheme))))return;
  const format=win.DKDSProjectFormat;
  if(!format)throw Error('DKDS project format must load before the Tauri project host.');
  const projects=Object.freeze({
    async openProject(){
      const value=await invoke('project_open');
      if(!value)return null;
      const raw=atob(value.base64),bytes=new Uint8Array(raw.length);
      for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
      return {path:value.path,...format.parseProjectBytes(bytes)};
    },
    async saveProject({mode,path,defaultName,project}){
      const current=typeof path==='string'&&path&&!/^(?:web|webfs|native|remote|provider):\/\//i.test(path)?path:null;
      return invoke('project_save',{request:{mode:mode==='saveAs'?'saveAs':'current',path:current,
        defaultName:String(defaultName||'dk_data_project.dkds.json'),content:format.serializeProject(project)}});
    }
  });
  Object.defineProperty(win,'DKDSTauriProjectHost',{value:projects});
})();
