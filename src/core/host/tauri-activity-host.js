(() => {
  'use strict';
  const win=window,{hostname,protocol,pathname}=win.location;
  const invoke=win.__TAURI__?.core?.invoke;
  const main=pathname==='/src/index.html',child=pathname==='/src/plugin-window/index.html';
  if(typeof invoke!=='function'||(!main&&!child)||
     !((hostname==='localhost'&&protocol==='tauri:')||
       (hostname==='tauri.localhost'&&['http:','https:'].includes(protocol))))return;

  const host=main?ownerHost():childHost();
  Object.defineProperty(win,'DKDSTauriActivityHost',{value:Object.freeze(host)});

  function ownerHost(){
    const sessions=new Map(),opening=new Map();
    const experimentalEnabled=document.documentElement.dataset.dkdsTauriTop==='enabled';
    let report=null;
    const hasTab=id=>opening.has(id)||[...sessions.values()].some(row=>row.tabId===id);
    async function connect(request,apply,status,readAppendedArtifact){
      if(!experimentalEnabled)return false;
      report=status;
      const tabId=request.projectTabId;
      opening.set(tabId,(opening.get(tabId)||0)+1);
      try{
        const response=await invoke('activity_window_open',{request});
        const label=response?.label;
        if(typeof label!=='string'||!label)throw new Error('独立窗口没有返回有效的会话标识。');
        // A reuse request can resolve before the first native open. Only
        // that first request owns its project baseline and final callback.
        if(response.reused===true||sessions.has(label))return response;
        const row={tabId,processed:null,timer:null};
        const known=new Set((request.artifactSnapshot||[]).map(record=>record.id));
        let sent=null,seenRevision=request.artifactRevision;
        sessions.set(label,row);
        const schedule=()=>{row.timer=setTimeout(poll,350);};
        async function poll(){
          try{
            const next=await invoke('activity_window_take_snapshot',{label});
            if(next?.state==='closed'){sessions.delete(label);return;}
            if(next?.state==='open'&&readAppendedArtifact){
              if(sent&&next.ownerArtifactAck===sent.sequence){known.add(sent.id);sent=null;}
              if(next.canSendOwnerArtifact===true){
                const update=readAppendedArtifact(known,seenRevision);
                if(update?.artifact){
                  const artifact=update.artifact,sequence=next.ownerArtifactAck+1;
                  sent={sequence,id:artifact.id};
                  await invoke('activity_window_push_owner_artifact',{label,sequence,artifact});
                }else if(update)seenRevision=update.revision;
              }
            }
            if(next?.state==='pending'&&typeof next?.token==='string'&&next.token){
              if(row.processed?.token!==next.token){
                let applied=false;
                try{applied=apply(next.snapshot)===true;}
                catch(err){status?.(`独立窗口的改动未同步：${err?.message||err}`);}
                row.processed={token:next.token,applied};
              }
              await invoke('activity_window_ack_snapshot',{label,...row.processed});
            }
          }catch(err){
            if(!row.lastError){row.lastError=true;status?.(`独立窗口同步暂不可用：${err?.message||err}`);}
          }
          if(sessions.has(label))schedule();
        }
        schedule();
        return response;
      }finally{
        const remaining=(opening.get(tabId)||1)-1;
        if(remaining>0)opening.set(tabId,remaining);
        else opening.delete(tabId);
      }
    }
    return {
      main:true,experimentalEnabled,hasTab,hasSessions:()=>opening.size>0||sessions.size>0,connect,
      blockMainClose:()=>report?.('请先关闭独立窗口，让改动同步回主工程。'),
      listPluginWindows:()=>invoke('activity_window_catalog')
    };
  }

  function childHost(){
    let capture=null,report=null,pending=false,ready=false,protectedIds=new Set();
    let resolveObservationEligible;
    const observationEligible=new Promise(resolve=>{resolveObservationEligible=resolve;});
    const content=()=>document.getElementById?.('app');
    if(document.readyState==='loading'){
      document.addEventListener?.('DOMContentLoaded',()=>{if(!ready&&content())content().inert=true;},{once:true});
    }else if(content())content().inert=true;
    const control=action=>invoke('activity_window_control',{action});
    function loadPackageScript(base,file){
      if(!/^http:\/\/dkds-plugin\.localhost\/[a-f0-9]{48}\/$/.test(base)||
         typeof file!=='string'||!file.endsWith('.js')||
         file.split('/').some(part=>!(/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/).test(part)||part.endsWith('.')))
        throw Error('无效的独立窗口脚本来源。');
      const url=base+file.split('/').map(encodeURIComponent).join('/');
      return new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.async=false;script.crossOrigin='anonymous';script.src=url;
        let failure=null;
        const onError=event=>{if(event.filename===url)failure=event.error||Error(event.message);};
        const done=error=>{
          win.removeEventListener('error',onError);script.remove();
          if(error)reject(error);else resolve(file);
        };
        script.onload=()=>done(failure);
        script.onerror=()=>done(Error('无法加载独立窗口插件脚本：'+file));
        win.addEventListener('error',onError);
        try{document.head.appendChild(script);}catch(error){done(error);}
      });
    }
    function configureClose(snapshot,onError){
      if(capture||typeof snapshot!=='function')return false;
      capture=snapshot;report=onError;return true;
    }
    function rejectClose(message='主窗口未接收改动。独立窗口保持打开。'){
      pending=false;
      if(document.body)document.body.inert=false;
      report?.(message);
    }
    function startOwnerArtifactSync(applyOwnerArtifact){
      let applied=0,reportedError=false;
      const schedule=()=>setTimeout(poll,350);
      async function poll(){
        try{
          if(pending)return;
          const update=await invoke('activity_window_pull_owner_artifact',{applied});
          if(!update||pending)return;
          const {sequence,artifact}=update;
          if(sequence!==applied+1||!artifact?.id||protectedIds.has(artifact.id))
            throw new Error('独立窗口收到重复或无效的数据。');
          protectedIds.add(artifact.id);
          try{applyOwnerArtifact(artifact);}
          catch(error){protectedIds.delete(artifact.id);throw error;}
          applied=sequence;
          reportedError=false;
        }catch(error){
          if(!reportedError){reportedError=true;report?.(`主窗口新增的数据未同步：${error?.message||error}`);}
        }finally{schedule();}
      }
      schedule();
    }
    async function requestClose(){
      if(pending||!capture||!ready)return false;
      pending=true;
      if(document.body)document.body.inert=true;
      try{
        const result=capture();
        if(!result||result.final!==true)throw new Error('未能捕获插件改动。');
        const delta=result.artifactDelta;
        if(delta&&(!Array.isArray(delta.upserts)||!Array.isArray(delta.removedIds)||
            delta.removedIds.some(id=>protectedIds.has(id))||delta.upserts.some(row=>protectedIds.has(row?.id))))
          throw new Error('独立窗口不允许覆盖或删除主工程的数据。');
        await invoke('activity_window_submit_snapshot',{snapshot:{
          pluginState:result.pluginState??null,
          artifactDelta:delta?{upserts:delta.upserts.filter(row=>row?.transient!==true),removedIds:[]}:null,
          final:true
        }});
        return true;
      }catch(err){
        await control('cancel-close').catch(()=>{});
        rejectClose(err?.message||'保存独立窗口失败。');
        return false;
      }
    }
    function protectArtifacts(api){
      const allow=id=>{
        if(pending)throw new Error('正在提交独立窗口改动，请稍候。');
        if(protectedIds.has(id))throw new Error('请在主窗口修改已有工程数据。');
      };
      return Object.assign({},api,{
        add(row,options){allow(row?.id);return api.add(row,options);},
        upsert(row){allow(row?.id);return api.upsert(row);},
        publish(row,options){allow(row?.id);return api.publish(row,options);},
        transactColumn(buffer,...args){allow(buffer?.owner?.artifactId);return api.transactColumn(buffer,...args);},
        remove(id){allow(id);return api.remove(id);},
        clear(){if(pending||protectedIds.size)throw new Error('独立窗口不能清空主工程。');return api.clear();},
        batch(fn){return api.batch(batch=>fn?.(protectArtifacts(batch)));},
      });
    }
    return {
      child:true,observationEligible,configureClose,requestClose,rejectClose,protectArtifacts,loadPackageScript,
      serializeProject: (base,pluginId)=>win.DKDSPlugins.project.serialize(base,{onlyPlugin:pluginId,strict:true}),
      async getActivityWindowBootstrap(){
        const bootstrap=await invoke('activity_window_bootstrap');
        protectedIds=new Set((bootstrap?.artifactSnapshot||[]).filter(row=>row?.id).map(row=>row.id));
        return bootstrap;
      },
      async markActivityWindowReady(applyOwnerArtifact){
        const eligible=await invoke('activity_window_ready');
        resolveObservationEligible(eligible===true);
        ready=true;
        if(content())content().inert=false;
        if(document.body?.dataset)document.body.dataset.dkdsNativeTopReady='true';
        if(typeof applyOwnerArtifact==='function')startOwnerArtifactSync(applyOwnerArtifact);
      },
      markActivityWindowFailed:()=>{resolveObservationEligible(false);return invoke('activity_window_failed');},
      getCurrentWindowState:()=>control('state'),minimizeCurrentWindow:()=>control('minimize'),
      toggleMaximizeCurrentWindow:()=>control('maximize'),closeCurrentWindow:()=>control('close'),
      startDragging:()=>control('drag')
    };
  }
})();
