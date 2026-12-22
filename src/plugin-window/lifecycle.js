(() => {
  'use strict';
  // Subscribe before the initial snapshot, but do not let owner updates
  // hydrate the shell until the plugin and its activity are registered.
  function watchBootstrap(apply,onError){
    const api=window.electronAPI;
    let requested=0,handled=0,started=false,running=false,disposed=false;
    const unsubscribe=api?.onActivityBootstrapChanged?.(()=>{requested++;void drain();});
    function dispose(){
      if(disposed)return;
      disposed=true;
      unsubscribe?.();
    }
    window.addEventListener('beforeunload',dispose,{once:true});
    async function drain(){
      if(disposed||!started||running)return;
      running=true;
      try{
        while(!disposed&&handled<requested){
          const epoch=requested;
          handled=epoch;
          let next;
          try{next=await api.getActivityWindowBootstrap();}
          catch(err){if(!disposed&&epoch===requested)onError(err);continue;}
          // A newer notification supersedes the in-flight read. Once an
          // application starts, finish it before obtaining its successor.
          if(disposed||epoch!==requested)continue;
          try{await apply(next);}
          catch(err){if(!disposed)onError(err);}
        }
      }finally{running=false;}
    }
    return {start(){started=true;void drain();},dispose};
  }

  function install({
    electronAPI=window.electronAPI||window.DKDSTauriActivityHost,
    isProjectHydrated=()=>false,
    reconcileOwnerArtifacts=()=>{},
    projectTabId=()=>'',
    applyOwnerArtifactDelta=()=>{},
    pushSnapshot=()=>{},
    buildSnapshotPayload=()=>null,
    onRoleSnapshot=()=>{},
    isReady=()=>false,actionScope=()=>null
  }={}){
    if(!electronAPI)return false;
    window.DKDSAIPluginWindowObserver?.configure?.(actionScope);
    window.DKDSTauriTopPresentationChild?.configure?.(actionScope);
    const reconcileOnFocus=()=>{if(isProjectHydrated())void reconcileOwnerArtifacts({reason:'window-focus'});};
    window.addEventListener('focus',reconcileOnFocus,{passive:true});
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')reconcileOnFocus();},{passive:true});
    electronAPI.onOwnerArtifactDelta?.(payload=>{
      if(String(payload?.projectTabId||'')!==String(projectTabId()||''))return;
      applyOwnerArtifactDelta(payload);
    });
    electronAPI.onActivityWillHide?.(()=>{
      pushSnapshot(false,{includeArtifacts:false,includeProject:false,reason:'hide'});
      void Promise.resolve(window.DKDSUI?.lifecycle?.('hidden',{reason:'top-window-hide',purgeManaged:false})).catch(err=>console.warn('[DKDS TOP suspend]',err)).finally(()=>{
        window.DKDSPerformance?.lifecycle?.('hidden',{retainRatio:0.25,dropWeak:true,reason:'top-window-hide'});
      });
    });
    electronAPI.onActivityRoleSnapshotRequest?.(request=>{
      const requestId=String(request?.requestId||'');if(!requestId)return;
      let snapshot=null;
      try{snapshot=buildSnapshotPayload(true);onRoleSnapshot();}catch(err){console.warn('[DKDS TOP role snapshot]',err);}
      electronAPI.respondActivityRoleSnapshot?.({requestId,snapshot});
    });
    electronAPI.onActivityWillShow?.(()=>{
      void Promise.resolve(window.DKDSUI?.lifecycle?.('visible',{reason:'top-window-show'})).catch(err=>console.warn('[DKDS TOP resume]',err)).finally(()=>{
        requestAnimationFrame(()=>{
          window.DKDSPlugins?.events?.emit?.('layout:resize',{reason:'window-show'});
          requestAnimationFrame(()=>window.DKDSPlugins?.events?.emit?.('layout:resize',{reason:'window-show-settled'}));
        });
      });
    });
    window.addEventListener('resize',()=>{if(isReady())window.DKDSPlugins?.events?.emit?.('layout:resize',{reason:'window'});});
    window.addEventListener('beforeunload',()=>{pushSnapshot(true);window.DKDSPerformance?.clear?.();});
    return true;
  }
  window.DKDSPluginWindowLifecycle=Object.freeze({install,watchBootstrap});
})();
