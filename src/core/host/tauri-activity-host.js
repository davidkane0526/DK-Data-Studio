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
    async function connect(request,apply,status,readAppendedArtifact,saveOwner,openOwnerImport){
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
        const row={tabId,processed:null,processedImport:null,timer:null};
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
            if(next?.state==='owner-import'&&typeof next?.token==='string'&&next.token){
              if(row.processedImport?.token!==next.token){
                let applied=false;
                try{applied=await openOwnerImport?.(next.request)===true;}
                catch(err){status?.(`无法打开原工程导入工作台：${err?.message||err}`);}
                row.processedImport={token:next.token,applied};
              }
              await invoke('activity_window_ack_owner_import',{label,...row.processedImport});
            }
            if(next?.state==='checkpoint'&&typeof next?.token==='string'&&next.token){
              if(row.processed?.token!==next.token){
                let applied=false,saved=false;
                try{
                  applied=apply(next.snapshot)===true;
                  if(applied){
                    for(const artifact of next.snapshot.artifactDelta?.upserts||[])known.add(artifact.id);
                    if(next.snapshot.save===true) saved=!!(await saveOwner?.());
                  }
                }catch(err){status?.(`独立窗口的改动未同步或保存：${err?.message||err}`);}
                row.processed={token:next.token,applied,saved};
              }
              await invoke('activity_window_ack_checkpoint',{label,...row.processed});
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
    let checkpointCapture=null,checkpointAck=null,checkpointRunning=false,queued=false,queuedSave=false;
    const lockedIds=new Set();
    let lastCheckpointState,checkpointSequence=0,inFlight=null;
    let importGesture=0,importSequence=0,ownerImportFlight=null,ownerImportRunning=false;
    document.addEventListener?.('click',event=>{
      if(event.isTrusted!==true)return;
      importGesture=event.target?.closest?.('[data-dkds-core-action="workbench-import"],[data-dkds-window-action-kind="core-import"][data-action-id="core-import-data"]')?Date.now():0;
    },true);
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
    function configureCheckpoint(makeSnapshot,acknowledge){
      if(checkpointCapture||typeof makeSnapshot!=='function'||typeof acknowledge!=='function')return false;
      checkpointCapture=makeSnapshot;checkpointAck=acknowledge;return true;
    }
    const pauseCheckpoint=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    async function checkpointInvoke(command,args){
      let failure;
      for(let attempt=0;attempt<3;attempt++){
        try{return await invoke(command,args);}
        catch(err){failure=err;if(attempt<2)await pauseCheckpoint(200*(attempt+1));}
      }
      throw failure;
    }
    function releaseCheckpoint(flight){
      for(const row of flight.rows)lockedIds.delete(row.id);
      inFlight=null;
    }
    async function settleCheckpoint(flight){
      const {token,sequence,snapshot,save}=flight;
      if(!flight.submitted){
        try{
          const returned=await checkpointInvoke('activity_window_submit_checkpoint',{nonce:token,sequence,snapshot,save});
          if(returned!==token)throw Error('独立窗口检查点标识不匹配。');
          flight.submitted=true;
        }catch(error){
          // A lost submit response is not permission to send a new token.
          // Probe only our exact session and existing nonce before deciding.
          try{
            flight.result=await checkpointInvoke('activity_window_checkpoint_result',{token,consume:false});
            flight.submitted=true;
          }catch(probeError){
            if(String(probeError?.message||probeError).includes('Stale TOP checkpoint receipt')){
              releaseCheckpoint(flight);throw error;
            }
            throw probeError;
          }
        }
      }
      const began=Date.now();let reported=false;
      while(flight.result==null){
        flight.result=await checkpointInvoke('activity_window_checkpoint_result',{token,consume:false});
        if(flight.result==null){
          if(!reported&&Date.now()-began>15000){reported=true;report?.('正在等待主窗口确认同步或保存。');}
          await pauseCheckpoint(350);
        }
      }
      if(!flight.result||typeof flight.result.applied!=='boolean'||typeof flight.result.saved!=='boolean'||typeof flight.result.closeRequested!=='boolean')throw Error('独立窗口检查点回执无效。');
      if(!flight.handled){
        if(flight.result.applied===true){
          for(const row of flight.rows)protectedIds.add(row.id);
          checkpointAck(flight.rows);
          lastCheckpointState=flight.state;
          if(save)report?.(flight.result.saved===true?'工程已保存。':'改动已同步，工程未写入文件。');
        }else report?.('独立窗口的改动未同步，请检查主窗口。');
        flight.handled=true;
      }
      const receipt=await checkpointInvoke('activity_window_checkpoint_result',{token,consume:true});
      checkpointSequence=sequence;
      releaseCheckpoint(flight);
      return receipt;
    }
    async function resumeCheckpoint(){
      if(!ready||pending||checkpointRunning||ownerImportFlight||!checkpointCapture)return;
      checkpointRunning=true;
      try{
        while((queued||inFlight)&&!pending){
          if(!inFlight){
            const save=queuedSave;queued=false;queuedSave=false;
            const snapshot=checkpointCapture(save);
            if(!snapshot)continue;
            const rows=snapshot.artifactDelta?.upserts||[];
            const state=JSON.stringify(snapshot.pluginState??null);
            if(!save&&!rows.length&&state===lastCheckpointState)continue;
            if(new Set(rows.map(row=>row?.id)).size!==rows.length||rows.some(row=>!row?.id||protectedIds.has(row.id)||lockedIds.has(row.id)))
              throw Error('独立窗口不能覆盖主工程已存在的数据。');
            const token=win.crypto.randomUUID().replaceAll('-','').toLowerCase();
            for(const row of rows)lockedIds.add(row.id);
            inFlight={token,sequence:checkpointSequence+1,rows,state,save,snapshot:{
              pluginState:snapshot.pluginState??null,artifactDelta:{upserts:rows,removedIds:[]},final:false
            },submitted:false,handled:false,result:null};
          }
          const receipt=await settleCheckpoint(inFlight);
          if(receipt?.closeRequested===true){queued=false;queuedSave=false;await control('close');break;}
        }
      }catch(err){
        report?.(inFlight?'同步确认暂不可用，保留原检查点；可再次按 Ctrl+S 或关闭窗口重试。':`独立窗口同步失败：${err?.message||err}`);
      }finally{checkpointRunning=false;}
    }
    async function requestCheckpoint(save=false){
      if(!(inFlight?.save&&save===true)){queued=true;queuedSave||=save===true;}
      return resumeCheckpoint();
    }
    async function resumeOwnerImport(){
      if(!ready||pending||ownerImportRunning||!ownerImportFlight)return false;
      ownerImportRunning=true;
      const flight=ownerImportFlight,{token,sequence}=flight;
      try{
        if(!flight.submitted){
          try{
            if(await checkpointInvoke('activity_window_request_owner_import',{nonce:token,sequence})!==token)throw Error('导入请求标识不匹配。');
            flight.submitted=true;
          }catch(error){
            try{flight.result=await checkpointInvoke('activity_window_owner_import_result',{token,consume:false});flight.submitted=true;}
            catch(probeError){
              if(String(probeError?.message||probeError).includes('Stale TOP import receipt')){ownerImportFlight=null;throw error;}
              throw probeError;
            }
          }
        }
        while(flight.result==null){
          flight.result=await checkpointInvoke('activity_window_owner_import_result',{token,consume:false});
          if(flight.result==null)await pauseCheckpoint(350);
        }
        if(typeof flight.result.applied!=='boolean'||typeof flight.result.closeRequested!=='boolean')throw Error('导入请求回执无效。');
        const receipt=await checkpointInvoke('activity_window_owner_import_result',{token,consume:true});
        importSequence=sequence;ownerImportFlight=null;
        report?.(receipt.applied?'已在主窗口打开数据导入工作台。':'原工程导入工作台未打开。');
        if(receipt.closeRequested===true){queued=false;queuedSave=false;await control('close');}
        else if(queued)void resumeCheckpoint();
        return receipt.applied===true;
      }catch(err){report?.(ownerImportFlight?'导入请求尚未确认，可再次点击导入或关闭窗口重试。':`导入请求失败：${err?.message||err}`);return false;}
      finally{ownerImportRunning=false;}
    }
    async function requestOwnerImport(options={}){
      const gesture=importGesture;importGesture=0;
      if(!gesture||Date.now()-gesture>5000||options?.source!=='workbench-action'||!ready||pending)return false;
      if(ownerImportFlight)return resumeOwnerImport();
      // Let an already-submitted automatic checkpoint settle. Do not interrupt
      // its receipt or start a parallel owner operation.
      for(let i=0;i<25&&(inFlight||checkpointRunning);i++){
        if(!checkpointRunning)void resumeCheckpoint();
        await pauseCheckpoint(200);
      }
      if(inFlight||checkpointRunning||pending){report?.('原工程正在同步，请稍后点击导入。');return false;}
      if(ownerImportFlight)return resumeOwnerImport();
      ownerImportFlight={token:win.crypto.randomUUID().replaceAll('-','').toLowerCase(),sequence:importSequence+1,submitted:false,result:null};
      return resumeOwnerImport();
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
        if(protectedIds.has(id)||lockedIds.has(id))throw new Error('请在主窗口修改已有工程数据。');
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
      child:true,observationEligible,configureClose,configureCheckpoint,requestCheckpoint,resumeCheckpoint,requestOwnerImport,resumeOwnerImport,requestClose,rejectClose,protectArtifacts,loadPackageScript,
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
        if(queued)void requestCheckpoint();
      },
      markActivityWindowFailed:()=>{resolveObservationEligible(false);return invoke('activity_window_failed');},
      getCurrentWindowState:()=>control('state'),minimizeCurrentWindow:()=>control('minimize'),
      toggleMaximizeCurrentWindow:()=>control('maximize'),closeCurrentWindow:()=>control('close'),
      startDragging:()=>control('drag')
    };
  }
})();
