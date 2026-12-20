(() => {
  'use strict';
  const win=window,{invoke,Channel}=win.__TAURI__?.core||{},{protocol,hostname,pathname}=win.location;
  if(typeof invoke!=='function'||typeof Channel!=='function'||!/Windows/i.test(win.navigator?.userAgent||'')||
     pathname!=='/src/index.html'||!((protocol==='tauri:'&&hostname==='localhost')||
     (['http:','https:'].includes(protocol)&&hostname==='tauri.localhost')))return;

  let ready,handler,attachError;
  Object.defineProperty(win,'DKDSTauriMcpHost',{value:Object.freeze({
    onMcpRequest(callback){
      handler=callback;
      if(!ready){
        const channel=new Channel(async payload=>{
          try{
            if(!handler||!await invoke('mcp_claim',{id:payload.id}))return;
            await handler(payload);
          }catch{
            await invoke('mcp_respond',{id:payload.id,value:null}).catch(()=>{});
          }
        });
        ready=invoke('mcp_bind',{channel}).then(state=>{
          attachError=state?.error||null;
          return state;
        }).catch(error=>{attachError=String(error?.message||error);throw error;});
        void ready.catch(()=>{});
      }
      return ()=>{if(handler===callback)handler=null;};
    },
    async mcpGetStatus(){
      if(ready)await ready.catch(()=>{});
      const state=await invoke('mcp_status');
      return attachError&&!state.running?{...state,error:attachError}:state;
    },
    async mcpStart({token}={}){
      if(!ready)throw Error('Studio MCP Core 尚未就绪。');
      await ready;
      const state=await invoke('mcp_start',{token:token||''});
      attachError=null;
      return state;
    },
    async mcpStop(){
      if(ready)await ready.catch(()=>{});
      const state=await invoke('mcp_stop');
      attachError=null;
      return state;
    },
    mcpRespond({id,ok,value}){
      let reply=null;
      if(ok){
        const serialized=JSON.stringify(value);
        if(serialized&&new TextEncoder().encode(serialized).byteLength<=16*1024*1024)reply=value;
      }
      return invoke('mcp_respond',{id,value:reply});
    }
  })});
})();
