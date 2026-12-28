(() => {
  'use strict';
  // One private resource-card owner per manager. No package, native path,
  // compiler command, or measured data is accepted through this renderer.
  function create({managerVisible,busy}){
    const state={resourceGeneration:0,resourceTimer:null,resourceRefresh:null,
      resourceRetrying:new Set(),resourceRetryCompleted:new Set(),busy};
  // Resource installation belongs to the native host's fixed recipe catalogue.
  // Update only the status badges and resource action on the cards that own them.
  const resourceLabels=Object.freeze({
    installed:['资源已就绪','success'],
    'waiting-idle':['资源等待空闲','warning'],
    'waiting-plugin':['资源等待插件','warning'],
    'not-local':['需在设备上安装','warning'],
    downloading:['资源下载中','info'],
    installing:['资源安装中','info'],
    retrying:['资源重试中','info'],
    failed:['资源安装失败','danger'],
    unavailable:['资源不可用','warning']
  });
  const canRetryResources=states=>states.some(status=>status==='failed'||status==='unavailable')&&!states.some(status=>['downloading','installing','retrying'].includes(status));
  const resourceRetryLabel='重试资源';

  function resourceBridge(){
    const electron=window.electronAPI,tauri=window.DKDSTauriPluginStageHost;
    if(typeof electron?.pluginResourceStatus==='function')return {
      read:()=>electron.pluginResourceStatus(),
      retry:typeof electron.pluginResourceRetry==='function'?id=>electron.pluginResourceRetry(id):null
    };
    if(typeof tauri?.resourceStatus==='function')return {
      read:()=>tauri.resourceStatus(),
      retry:typeof tauri.resourceRetry==='function'?id=>tauri.resourceRetry(id):null
    };
    return null;
  }

  function paintResourceCard(card,id,statuses,retry){
    const title=card.querySelector('.plugin-card-title-line');
    const actions=card.querySelector('.plugin-card-actions');
    if(!title||!actions)return;
    // Ready is an aggregate: never show all resources ready while another is pending or failed.
    const display=statuses.some(status=>status!=='installed')?statuses.filter(status=>status!=='installed'):statuses;
    const current=Array.from(title.querySelectorAll('.plugin-resource-status'));
    if(current.length!==display.length||current.some((badge,i)=>badge.dataset.resourceState!==display[i])){
      current.forEach(badge=>badge.remove());
      for(const status of display){
        const [label,tone]=resourceLabels[status],badge=document.createElement('span');
        badge.className='plugin-status-badge plugin-resource-status';
        badge.dataset.dkdsComponentIdentity='chip';
        badge.dataset.resourceState=status;
        badge.dataset.status=tone;
        badge.textContent=label;
        title.appendChild(badge);
      }
    }
    let button=actions.querySelector('.plugin-resource-retry-btn');
    if(!retry||!canRetryResources(statuses)){button?.remove();return;}
    if(!button){
      button=document.createElement('button');
      button.type='button';
      button.className='plugin-resource-retry-btn';
      button.dataset.dkdsComponentIdentity='toolbarAction';
      button.textContent=resourceRetryLabel;
      button.dataset.dkdsTooltip='重新尝试安装此插件的配套资源';
      button.setAttribute('aria-label','重试安装此插件的资源');
      actions.prepend(button);
    }
    button.disabled=state.resourceRetrying.has(id)||state.busy.has(id);
    button.onclick=async event=>{
      if(event.isTrusted!==true||!managerVisible()||!button.isConnected||button.disabled||state.resourceRetrying.has(id)||state.busy.has(id))return;
      state.resourceRetrying.add(id);
      button.disabled=true;
      try{const pending=retry(id);state.resourceRefresh?.();await pending;}catch{/* Native detail is intentionally not shown. */}
      finally{
        // Keep the button disabled until a status read begun after the request.
        state.resourceRetryCompleted.add(id);
        state.resourceRefresh?.();
      }
    };
  }

  function renderResourceStatus(owners,generation){
    const bridge=resourceBridge();
    if(!bridge||!owners.size)return;
    let reading=false,painted=new Set();
    const started=Date.now();
    const retryPending=()=>Array.from(state.resourceRetrying).some(id=>owners.has(id));
    const initialDelay=()=>Date.now()-started<12000?2000:30000;
    const delayFor=rows=>{
      if(retryPending())return 2000;
      if(!Array.isArray(rows)||!rows.length)return initialDelay();
      const relevant=rows.filter(row=>owners.has(row?.pluginId));
      if(!relevant.length)return null; // No resource-owning card in the current list.
      if(relevant.some(row=>['downloading','installing','retrying'].includes(row.state)))return 2000;
      if(relevant.some(row=>['waiting-idle','waiting-plugin','unavailable'].includes(row.state)))return 10000;
      if(relevant.some(row=>row.state==='not-local'))return 30000;
      // Terminal states await an explicit retry or ordinary plugin lifecycle render.
      return null;
    };
    const current=()=>generation===state.resourceGeneration&&managerVisible();
    const refresh=async()=>{
      if(!current()||reading)return;
      if(state.resourceTimer!==null)clearTimeout(state.resourceTimer);state.resourceTimer=null;
      reading=true;
      const completed=Array.from(state.resourceRetryCompleted);
      let delay=initialDelay();
      try{
        const rows=await bridge.read();
        if(!current()||!Array.isArray(rows))return;
        for(const id of completed){state.resourceRetryCompleted.delete(id);state.resourceRetrying.delete(id);}
        const shown=new Map();
        for(const row of rows){
          if(typeof row?.pluginId!=='string'||typeof row.state!=='string'||!owners.has(row.pluginId)||!Object.hasOwn(resourceLabels,row.state))continue;
          if(!shown.has(row.pluginId))shown.set(row.pluginId,new Set());
          shown.get(row.pluginId).add(row.state);
        }
        for(const id of new Set([...painted,...shown.keys()])){
          const card=owners.get(id);
          if(card?.isConnected)paintResourceCard(card,id,Array.from(shown.get(id)||[]),bridge.retry);
        }
        painted=new Set(shown.keys());
        delay=delayFor(rows);
      }catch{/* A status query does not mutate plugin state. */}
      finally{
        reading=false;
        if(current()&&retryPending())delay=2000;
        if(current()&&delay!==null)state.resourceTimer=setTimeout(refresh,delay);
      }
    };
    state.resourceRefresh=refresh;
    Promise.resolve().then(refresh);
  }


  function begin(){
    const generation=++state.resourceGeneration;
    if(state.resourceTimer!==null)clearTimeout(state.resourceTimer);
    state.resourceTimer=null;state.resourceRefresh=null;
    return generation;
  }
  return Object.freeze({begin,renderResourceStatus});
  }
  window.DKDSPluginResourceCards=Object.freeze({create});
})();
