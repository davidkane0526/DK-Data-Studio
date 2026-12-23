(() => {
  'use strict';
  const win=window,{invoke:rawInvoke}=win.__TAURI__?.core||{},{protocol,hostname,pathname}=win.location;
  if(typeof rawInvoke!=='function'||!/Windows/i.test(win.navigator?.userAgent||'')||
     pathname!=='/src/index.html'||!((protocol==='tauri:'&&hostname==='localhost')||
     (['http:','https:'].includes(protocol)&&hostname==='tauri.localhost')))return;

  // Native commands reject with plain text. Callers read error.message.
  const invoke=(...args)=>rawInvoke(...args).catch(error=>{throw error instanceof Error?error:Error(String(error?.message||error||'MCP 命令失败。'));});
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
  // A document may load while native access is held, such as during a plugin
  // update. Never cache that refusal: the next status poll or Start rebinds.
  function bind(){
    if(ready)return ready;
    const attempt=ready=invoke('mcp_bind').then(state=>{
      attachError=state?.error||null;
      receive(!!state?.running);
      return state;
    }).catch(error=>{if(ready===attempt)ready=null;attachError=error.message;throw error;});
    void attempt.catch(()=>{});
    return attempt;
  }
  Object.defineProperty(win,'DKDSTauriMcpHost',{value:Object.freeze({
    onMcpRequest(callback){
      handler=callback;
      void bind().catch(()=>{});
      return ()=>{if(handler===callback)handler=null;};
    },
    async mcpGetStatus(){
      if(handler)await bind().catch(()=>{});
      const state=await invoke('mcp_status');
      return statusWithMailbox(state);
    },
    async mcpStart({token,remoteUrl}={}){
      if(!handler)throw Error('Studio MCP Core 尚未就绪。');
      await bind();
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
