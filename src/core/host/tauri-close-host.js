(() => {
  'use strict';
  const win=window,invoke=win.__TAURI__?.core?.invoke,{hostname,protocol,pathname}=win.location;
  if(typeof invoke!=='function'||pathname!=='/src/index.html'||
      !((hostname==='localhost'&&protocol==='tauri:')||(hostname==='tauri.localhost'&&['http:','https:'].includes(protocol))))return;

  let guard=null,pending=null;
  function install(check){
    if(guard||typeof check!=='function')return false;
    guard=check;
    return true;
  }
  async function request(token,timeoutMs){
    if(typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token)||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)return;
    if(pending?.token===token)return;
    pending?.controller.abort();
    const controller=new AbortController(),{signal}=controller,deadline=performance.now()+timeoutMs;
    const current={token,controller};
    pending=current;
    const timer=setTimeout(()=>controller.abort(),timeoutMs);
    let onAbort,allow=false;
    try{
      const expired=new Promise(resolve=>{
        onAbort=()=>resolve(null);
        signal.addEventListener('abort',onAbort,{once:true});
      });
      const finalCheck=await Promise.race([Promise.resolve().then(()=>guard?.(signal)),expired]);
      // The Core-owned final check re-reads the project snapshot just before
      // sending this one-use reply. A boolean from an obsolete check is not enough.
      allow=pending===current&&!signal.aborted&&performance.now()<deadline&&
        typeof finalCheck==='function'&&finalCheck()===true&&performance.now()<deadline;
    }catch{}finally{
      clearTimeout(timer);
      if(onAbort)signal.removeEventListener('abort',onAbort);
    }
    if(pending!==current)return;
    pending=null;
    try{await invoke('project_close_response',{token,allow});}catch{}
  }
  Object.defineProperty(win,'DKDSTauriCloseHost',{value:Object.freeze({install,request})});
})();
