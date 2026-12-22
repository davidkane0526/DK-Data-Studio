(()=>{
  'use strict';
  const invoke=window.__TAURI__?.core?.invoke;
  const path=window.location?.pathname;
  const main=path==='/src/index.html';
  if(typeof invoke!=='function'||(!main&&path!=='/src/plugin-window/index.html'))return;
  const nativeEvent='dkds:tauri-native-appearance';
  const known=theme=>theme==='light'||theme==='dark';
  const subscribers=new Set();
  let revision=-1, intent=0, pending=0, latest=null, queue=Promise.resolve();
  function accept(row){
    if(!row||!(row.theme===null||known(row.theme))||!Number.isInteger(row.revision)||row.revision<0||row.revision<=revision)return false;
    revision=row.revision;latest=row.theme;
    return true;
  }
  function notify(theme){if(known(theme))for(const listen of subscribers)try{listen(theme);}catch{}}
  // A same-document JS event is just a wake signal, never native authority.
  // Independently re-read the scoped IPC result and bound outstanding work.
  let refreshing=false,refreshAgain=false;
  async function refresh(){
    if(pending)return;
    if(refreshing){refreshAgain=true;return;}
    refreshing=true;
    try{
      do{
        refreshAgain=false;
        const requested=intent;
        const row=await invoke('appearance_get');
        if(requested===intent&&!pending&&accept(row))notify(latest);
      }while(refreshAgain&&!pending);
    }catch{}finally{refreshing=false;refreshAgain=false;}
  }
  window.addEventListener(nativeEvent,()=>{void refresh();});
  function appearanceGetTheme(){
    const requested=intent;
    return invoke('appearance_get').then(row=>{
      if(requested!==intent||pending)return null;
      accept(row);
      // On the first upgrade only, copy a previously saved explicit main DOM mode.
      // Never turn a system default or a stale response into a native preference.
      if(main&&revision===0&&latest===null){
        let saved=null;
        try{saved=window.localStorage?.getItem('dkds.appearance.v1');}catch{}
        if(known(saved))return native.appearanceSetTheme(saved);
      }
      return latest;
    });
  }
  const native={
    appearanceGetTheme,
    onAppearanceThemeChanged(listener){
      if(typeof listener!=='function')return ()=>{};
      subscribers.add(listener);
      return ()=>subscribers.delete(listener);
    }
  };
  if(main)native.appearanceSetTheme=theme=>{
    if(!known(theme))return Promise.reject(new Error('Invalid native appearance.'));
    const requested=++intent;pending=requested;
    const work=queue.then(async()=>{
      if(requested!==intent)return null;
      try{
        const row=await invoke('appearance_set',{theme});
        accept(row);
        if(requested===intent)notify(latest);
        return latest;
      }catch(error){
        if(requested===intent)notify(latest);
        throw error;
      }finally{
        if(pending===requested)pending=0;
      }
    });
    queue=work.catch(()=>{});
    return work;
  };
  window.DKDSTauriAppearance=Object.freeze(native);
})();
