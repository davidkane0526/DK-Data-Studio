(() => {
  'use strict';
  const win=window,invoke=win.__TAURI__?.core?.invoke;
  if(!win.DKDSTauriProjectHost||!win.DKDSTauriPluginStageHost||typeof invoke!=='function')return;
  const valid=token=>typeof token==='string'&&/^[a-f0-9]{48}$/.test(token);
  const failed=error=>({ok:false,error:{message:String(error?.message||error||'插件生成操作失败。').slice(0,256)}});
  const bridge=Object.freeze({
    nativeInstallConsent:true,
    preflight:()=>invoke('plugin_authoring_preflight'),
    async pluginAuthoringSelectSource(event){
      if(event?.type!=='click'||event.isTrusted!==true||event.currentTarget?.id!=='pluginManagerAuthorPythonBtn')return {canceled:true};
      try{return await invoke('plugin_authoring_select_source');}catch(error){return failed(error);}
    },
    async pluginAuthoringBuild({token,functionId,rootIds=null}={}){
      if(rootIds!==null||!valid(token)||typeof functionId!=='string'||functionId.length>256)return failed('无效的插件生成会话。');
      try{return await invoke('plugin_authoring_build',{token,functionId});}catch(error){return failed(error);}
    },
    async pluginAuthoringExport({token}={}){
      if(!valid(token))throw Error('无效的插件生成会话。');
      return invoke('plugin_authoring_export',{token});
    },
    async pluginAuthoringInstall({token}={}){
      if(!valid(token))return failed('无效的插件生成会话。');
      try {
        const install=win.DKDSPlugins?.external?.finishNativeAuthoringInstall;
        if(typeof install!=='function')return failed('插件安装器尚未就绪。');
        const loaded=await install(token);
        if(!loaded)return {canceled:true};
        return {ok:true,requiresRestart:loaded.requiresRestart===true};
      }catch(error){return failed(error);}
    }
  });
  Object.defineProperty(win,'DKDSTauriPluginAuthoringHost',{value:bridge});
})();
