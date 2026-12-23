(() => {
  'use strict';
  const win=window,{invoke}=win.__TAURI__?.core||{},{protocol,hostname,pathname}=win.location;
  if(typeof invoke!=='function'||!/Windows/i.test(win.navigator?.userAgent||'')||
     pathname!=='/src/index.html'||!((protocol==='tauri:'&&hostname==='localhost')||
     (['http:','https:'].includes(protocol)&&hostname==='tauri.localhost')))return;

  let ready,handler,attachError,pump,enabled=false,epoch=0;
  async function handle(payload){
    try{
      if(!handler||!await invoke('mcp_claim',{id:payload.id}))return;
      await handler(payload);
    }catch{
      await invoke('mcp_respond',{id:payload.id,value:null}).catch(()=>{});
    }
  }
  function receive(running){
    enabled=running;
    epoch++;
    if(!enabled||pump)return;
    pump=(async()=>{
      while(enabled){
        const attempt=epoch;
        try{
          const payload=await invoke('mcp_next');
          if(payload&&enabled)void handle(payload);
          else if(enabled)await new Promise(resolve=>setTimeout(resolve,100));
        }catch(error){
          // Old long polls may finish when the user has already restarted.
          // Do not overwrite that newer, explicitly selected listener state.
          if(attempt===epoch){enabled=false;attachError=String(error?.message||error);}
        }
      }
    })().finally(()=>{pump=null;if(enabled)receive(true);});
  }
  // Running describes the native listener, not renderer dispatch health.
  // Keep the native state visible so Stop and an explicit idempotent Start
  // are still available when a mailbox call has failed.
  function statusWithMailbox(state){
    const mailboxAvailable=!!(state?.running&&enabled&&handler&&!attachError);
    return {...state,mailboxAvailable,...(attachError?{error:attachError}:{})};
  }
  Object.defineProperty(win,'DKDSTauriMcpHost',{value:Object.freeze({
    onMcpRequest(callback){
      handler=callback;
      if(!ready){
        ready=invoke('mcp_bind').then(state=>{
          attachError=state?.error||null;
          receive(!!state?.running);
          return state;
        }).catch(error=>{attachError=String(error?.message||error);throw error;});
        void ready.catch(()=>{});
      }
      return ()=>{if(handler===callback)handler=null;};
    },
    async mcpGetStatus(){
      if(ready)await ready.catch(()=>{});
      const state=await invoke('mcp_status');
      return statusWithMailbox(state);
    },
    async mcpStart({token,remoteUrl}={}){
      if(!ready)throw Error('Studio MCP Core 尚未就绪。');
      await ready;
      const state=await invoke('mcp_start',{token:token||'',...(remoteUrl?{remoteUrl}:{})});
      attachError=null;
      receive(!!state.running);
      return statusWithMailbox(state);
    },
    pairedPeer(request){return invoke('paired_peer',{request});},
    async mcpStop(){
      if(ready)await ready.catch(()=>{});
      const state=await invoke('mcp_stop');
      receive(false);
      attachError=null;
      return statusWithMailbox(state);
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
