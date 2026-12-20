(() => {
  'use strict';
  const win=window,{invoke,Channel}=win.__TAURI__?.core||{},{protocol,hostname,pathname}=win.location;
  if(typeof invoke!=='function'||typeof Channel!=='function'||!/Windows/i.test(win.navigator?.userAgent||'')||
     pathname!=='/src/index.html'||!((protocol==='tauri:'&&hostname==='localhost')||
     (['http:','https:'].includes(protocol)&&hostname==='tauri.localhost')))return;

  const listeners=new Set();
  async function request(payload){
    if(payload.operation!=='respond'||payload.body?.stream!==true)return invoke('agent_request',{request:payload});
    let end,timer;
    const delivered=new Promise(resolve=>{end=resolve;});
    const events=new Channel(event=>{
      if(event?.transportEnd===true){end(true);return;}
      if(event?.requestId!==payload.requestId)return;
      for(const listener of listeners){try{listener(event);}catch{}}
    });
    try{
      const result=await invoke('agent_request',{request:payload,events});
      const complete=await Promise.race([delivered,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),2000);})]);
      if(!complete)throw Error('AI 流式响应通道未完整关闭。');
      return result;
    }finally{clearTimeout(timer);events.onmessage=()=>{};}
  }
  const post=(operation,{requestId,preset,endpoint,body,timeoutMs})=>
    request({operation,requestId:requestId||'pdf-'+crypto.randomUUID(),preset,endpoint,body,timeoutMs});
  Object.defineProperty(win,'DKDSTauriAgentHost',{value:Object.freeze({
    hasSecret:(preset,endpoint)=>invoke('agent_secret_status',{preset,endpoint}),
    setSecret:(preset,endpoint,key)=>invoke('agent_secret_save',{preset,endpoint,key}),
    agentHttpJson:payload=>post('chat',payload),
    agentPdfHttpJson:payload=>post('document',payload),
    agentProviderRequest:request,
    agentCancelPdf:requestId=>invoke('agent_cancel',{requestId}),
    onAgentEvent(listener){listeners.add(listener);return ()=>listeners.delete(listener);}
  })});
})();
