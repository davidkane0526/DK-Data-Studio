(() => {
  'use strict';
  const win=window,{hostname,protocol,pathname}=win.location;
  const invoke=win.__TAURI__?.core?.invoke;
  const main=pathname==='/src/index.html',child=pathname==='/src/plugin-window/index.html';
  if(typeof invoke!=='function'||(!main&&!child)||
     !((hostname==='localhost'&&protocol==='tauri:')||
       (hostname==='tauri.localhost'&&['http:','https:'].includes(protocol))))return;

  // Bound each IPC wait; an expired invoke is not cancellation.
  function hotInvoke(command,args){
    if(typeof globalThis.clearTimeout!=='function')return invoke(command,args);
    let timer;
    return Promise.race([invoke(command,args),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('native hot owner IPC timeout')),3000);
    })]).finally(()=>globalThis.clearTimeout(timer));
  }
  const host=main?ownerHost():childHost();
  Object.defineProperty(win,'DKDSTauriActivityHost',{value:Object.freeze(host)});

  function ownerHost(){
    const sessions=new Map(),opening=new Map(),retiredSessions=new Map();
    const experimentalEnabled=document.documentElement.dataset.dkdsTauriTop==='enabled';
    let report=null;
    const hasTab=id=>opening.has(id)||[...sessions.values()].some(row=>row.tabId===id);
    async function connect(request,apply,status,readAppendedArtifact,saveOwner,openOwnerImport,readHandoffWorkspace){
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
        const row={label,tabId,processed:null,processedImport:null,timer:null,readHandoffWorkspace};
        const known=new Set((request.artifactSnapshot||[]).map(record=>record.id));
        let sent=null,seenRevision=request.artifactRevision;
        sessions.set(label,row);
        const schedule=()=>{row.timer=setTimeout(poll,350);};
        async function poll(){
          const polledLabel=row.label;
          try{
            const next=await invoke('activity_window_take_snapshot',{label:polledLabel});
            if(row.label!==polledLabel){schedule();return;}
            if(next?.state==='closed'){sessions.delete(polledLabel);return;}
            if(next?.state==='open'&&readAppendedArtifact){
              if(sent&&next.ownerArtifactAck===sent.sequence){known.add(sent.id);sent=null;}
              if(next.canSendOwnerArtifact===true){
                const update=readAppendedArtifact(known,seenRevision);
                if(update?.artifact){
                  const artifact=update.artifact,sequence=next.ownerArtifactAck+1;
                  sent={sequence,id:artifact.id};
                  await invoke('activity_window_push_owner_artifact',{label:polledLabel,sequence,artifact});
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
              if(row.label!==polledLabel){schedule();return;}
              await invoke('activity_window_ack_owner_import',{label:polledLabel,...row.processedImport});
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
              if(row.label!==polledLabel){schedule();return;}
              await invoke('activity_window_ack_checkpoint',{label:polledLabel,...row.processed});
            }
            if(next?.state==='pending'&&typeof next?.token==='string'&&next.token){
              if(row.processed?.token!==next.token){
                let applied=false;
                try{applied=apply(next.snapshot)===true;}
                catch(err){status?.(`独立窗口的改动未同步：${err?.message||err}`);}
                row.processed={token:next.token,applied};
              }
              if(row.label!==polledLabel){schedule();return;}
              await invoke('activity_window_ack_snapshot',{label:polledLabel,...row.processed});
            }
          }catch(err){
            if(!row.lastError){row.lastError=true;status?.(`独立窗口同步暂不可用：${err?.message||err}`);}
          }
          if(sessions.has(row.label))schedule();
        }
        schedule();
        return response;
      }finally{
        const remaining=(opening.get(tabId)||1)-1;
        if(remaining>0)opening.set(tabId,remaining);
        else opening.delete(tabId);
      }
    }
    let hotDocumentToken=null;
    const hotFlights=new Map();
    async function hotOwnerCurrent(label){
      if(!sessions.has(label))return null;
      if(!hotDocumentToken)hotDocumentToken=await hotInvoke('activity_hot_main_scope');
      return hotInvoke('activity_hot_current',{label,documentToken:hotDocumentToken});
    }
    async function hotOwnerRequest(label,owner,operation,args){
      if((!sessions.has(label)&&!(operation==='release'&&retiredSessions.has(label)))||!hotDocumentToken||owner?.sessionId!==label||
        !['prepare','checkpoint','verify-checkpoint','release'].includes(operation))throw Error('独立窗口热更新归属无效。');
      // One client nonce, one native ticket, one exact envelope. A timed-out
      // transport may be resumed only with this same operation and scope.
      const key=JSON.stringify([owner,operation,args]);
      let flight=hotFlights.get(label);
      if(flight&&flight.key!==key)throw Error('独立窗口热更新仍有未确认回执。');
      if(flight?.running)throw Error('独立窗口热更新正在处理。');
      if(!flight){
        flight={key,documentToken:hotDocumentToken,requestId:win.crypto.randomUUID().replaceAll('-','').toLowerCase(),ticket:null,running:false};
        hotFlights.set(label,flight);
      }
      flight.running=true;
      const deadline=Date.now()+15000;
      try{
        for(;;){
          let result=null;
          try{
            if(!flight.ticket)flight.ticket=await hotInvoke('activity_hot_request',{
              label,owner,operation,args,requestId:flight.requestId,documentToken:flight.documentToken
            });
            result=await hotInvoke('activity_hot_result',{label,ticket:flight.ticket,documentToken:flight.documentToken});
          }catch(error){
            // Native scope/argument rejection is definitive; transport
            // ambiguity is retried with the same nonce and ticket only.
            const message=String(error?.message||error);
            if(!flight.ticket&&message.startsWith('TOP ')){hotFlights.delete(label);throw error;}
          }
          if(result!==null&&result!==undefined){
            hotFlights.delete(label);
            if(operation==='release'&&result?.state==='released')retiredSessions.delete(label);
            if(result&&typeof result.error==='string'&&Object.keys(result).length===1)throw Error(result.error);
            return result;
          }
          if(Date.now()>=deadline)throw Error('独立窗口热更新回执未确认，可重试同一操作。');
          await new Promise(resolve=>setTimeout(resolve,100));
        }
      }finally{flight.running=false;}
    }
    function hotCandidateWorkspace(label){
      const row=sessions.get(label);if(!row||typeof row.readHandoffWorkspace!=='function')return null;
      return row.readHandoffWorkspace();
    }
    async function hotCandidateStage(label,owner,checkpoint){
      if(!sessions.has(label)||!hotDocumentToken||owner?.sessionId!==label)throw Error('候选窗口归属无效。');
      const args={label,owner,documentToken:hotDocumentToken,checkpointReceipt:checkpoint.receipt,artifactRevision:checkpoint.artifactRevision,
        workspace:hotCandidateWorkspace(label)};
      // Stage replay is resolved natively by the exact old owner/checkpoint.
      let error;for(let i=0;i<3;i++){try{return await hotInvoke('activity_hot_candidate_stage',args);}catch(e){error=e;}}
      throw error;
    }
    function hotCandidateAction(action,candidate){
      if(!hotDocumentToken||!candidate?.owner?.sessionId||typeof candidate.ticket!=='string')throw Error('候选窗口凭证无效。');
      return hotInvoke('activity_hot_candidate_'+action,{label:candidate.owner.sessionId,ticket:candidate.ticket,documentToken:hotDocumentToken});
    }
    const hotCandidateStatus=candidate=>hotCandidateAction('status',candidate);
    const hotCandidateCommit=candidate=>hotCandidateAction('commit',candidate);
    const hotCandidateDiscard=candidate=>hotCandidateAction('discard',candidate);
    async function hotCandidatePublish(oldLabel,candidate){
      const row=sessions.get(oldLabel),status=await hotCandidateStatus(candidate);
      if(!row||status?.state!=='publish-ack'||status.previousOwner?.sessionId!==oldLabel||
        status.owner?.sessionId!==candidate.owner.sessionId||status.owner.documentGeneration!==candidate.owner.documentGeneration||status.owner.version!==candidate.owner.version||status.owner.tabId!==row.tabId)
        throw Error('候选窗口尚未获得准确的发布回执。');
      const workspace=hotCandidateWorkspace(oldLabel);
      if(!workspace)throw Error('原工程归属快照不可用。');
      const newLabel=status.owner.sessionId;
      // Reserve the existing Core transfer callback for this exact candidate
      // BEFORE the native publication enables device/data rights.
      sessions.delete(oldLabel);row.label=newLabel;row.processed=null;row.processedImport=null;
      sessions.set(newLabel,row);retiredSessions.set(oldLabel,row);
      const payload={label:newLabel,ticket:candidate.ticket,documentToken:hotDocumentToken,workspace};
      try{
        let last;
        for(let i=0;i<3;i++){
          try{
            const result=await hotInvoke('activity_hot_candidate_publish',payload);
            if(result?.state==='published'&&result.owner?.sessionId===newLabel)return result;
            throw Error('候选窗口原生发布回执无效。');
          }catch(e){last=e;}
        }
        throw last;
      }catch(error){
        // An IPC error is not a failed CAS. Only reverse the reserved row
        // after native confirms the old authority is still retained.
        let current;
        try{current=await hotCandidateStatus(candidate);}catch(e){throw Error('候选窗口发布未确认，保留准确归属。');}
        if(current?.state==='published'&&current.owner?.sessionId===newLabel)return current;
        if(current?.state==='publish-ack'){
          sessions.delete(newLabel);row.label=oldLabel;sessions.set(oldLabel,row);retiredSessions.delete(oldLabel);
        }
        throw error;
      }
    }
    function retireHotOriginal(oldLabel,candidate){
      if(!hotDocumentToken||!candidate?.ticket)throw Error('原窗口退出凭证无效。');
      return hotInvoke('activity_hot_retire_original',{label:oldLabel,ticket:candidate.ticket,documentToken:hotDocumentToken});
    }
    async function retargetHotCandidate(oldLabel,candidate){
      const row=sessions.get(oldLabel);
      const status=await hotCandidateStatus(candidate);
      if(!row&&sessions.has(candidate.owner.sessionId)&&status?.state==='published'&&status.previousOwner?.sessionId===oldLabel)return true;
      if(!row||status?.state!=='published'||status.owner?.sessionId!==candidate.owner.sessionId||status.owner.documentGeneration!==candidate.owner.documentGeneration||status.previousOwner?.sessionId!==oldLabel||status.owner.tabId!==row.tabId)
        throw Error('候选窗口尚未正式接管。');
      sessions.delete(oldLabel);row.label=status.owner.sessionId;row.processed=null;row.processedImport=null;sessions.set(row.label,row);
      return true;
    }
    return {
      main:true,hotCandidateWorkspace,hotCandidateStage,hotCandidateStatus,hotCandidateCommit,hotCandidateDiscard,hotCandidatePublish,retireHotOriginal,retargetHotCandidate,hotOwnerCurrent,hotOwnerRequest,experimentalEnabled,hasTab,hasSessions:()=>opening.size>0||sessions.size>0,connect,
      blockMainClose:()=>report?.('请先关闭独立窗口，让改动同步回主工程。'),
      listPluginWindows:()=>invoke('activity_window_catalog')
    };
  }

  function childHost(){
    let capture=null,report=null,pending=false,ready=false,protectedIds=new Set();
    let hotController=null,hotReceipt=null,hotReply=null,hotProofEnabled=false,hotSupported=false;
    let candidateDescriptor=null,candidateController=null,candidateReply=null,candidateAppend=null,candidatePublished=false,candidateFinalized=false,candidateOnNativePublished=null;
    function immutableWire(value){
      const copy=JSON.parse(JSON.stringify(value));
      const freeze=row=>{if(row&&typeof row==='object'){for(const value of Object.values(row))freeze(value);Object.freeze(row);}return row;};
      return freeze(copy);
    }
    function currentHotUpdateCandidate(){return candidateDescriptor;}
    function isHotUpdateCandidatePublished(){return candidatePublished===true;}
    function configureHotUpdateCandidate(controller,onNativePublished){
      if(!candidateDescriptor||candidateController||typeof onNativePublished!=='function'||!['commit','publish','rollback'].every(k=>typeof controller?.[k]==='function'))
        throw Error('候选控制器无效。');
      candidateController=controller;candidateOnNativePublished=onNativePublished;return true;
    }
    function finishCandidatePublication(){
      if(candidateFinalized)return;
      // Native has affirmatively published this exact candidate. The local
      // Core callback checks that marker before releasing its staged UI gate.
      candidatePublished=true;
      if(candidateOnNativePublished()!==true)throw Error('候选窗口本地发布接管未确认。');
      candidateFinalized=true;ready=true;resolveObservationEligible(false);
      if(content())content().inert=false;
      if(document.body?.dataset)document.body.dataset.dkdsNativeTopReady='true';
      if(typeof candidateAppend==='function')startOwnerArtifactSync(candidateAppend);
      if(queued)void requestCheckpoint();
    }
    async function pollCandidate(){
      if(candidateFinalized)return;
      try{
        const response=await hotInvoke('activity_hot_candidate_take');
        const status=response?.status,job=response?.job;
        if(status?.state==='published'){
          if(candidateReply?.operation==='publish'&&candidateReply.ok===true&&status.ticket===candidateDescriptor.ticket)finishCandidatePublication();
          return;
        }
        if(!job||!candidateController)return;
        const {operation,request}=job;
        if(!['commit','publish','rollback'].includes(operation)||request?.ticket!==candidateDescriptor.ticket)return;
        if(candidateReply?.operation!==operation||candidateReply.ticket!==request.ticket){
          let ok=false;
          try{ok=candidateController[operation](request)===true;}catch(error){ok=false;}
          candidateReply={operation,ticket:request.ticket,owner:request.owner,checkpointReceipt:request.checkpointReceipt,ok};
        }
        const published=await hotInvoke('activity_hot_candidate_reply',candidateReply);
        if(published===true&&operation==='publish'&&candidateReply.ok)finishCandidatePublication();
      }catch(error){/* Exact operation receipt retained across IPC response loss. */}
      finally{if(!candidateFinalized)setTimeout(pollCandidate,100);}
    }
    async function reportHotUpdateCandidateReady(receipt,appendOwnerArtifact){
      if(!candidateDescriptor||!candidateController||receipt?.ticket!==candidateDescriptor.ticket)throw Error('候选 Ready 凭证无效。');
      candidateAppend=appendOwnerArtifact;
      let error;
      for(let i=0;i<3;i++){
        try{if(await hotInvoke('activity_hot_candidate_ready',{receipt})===true){setTimeout(pollCandidate,0);return true;}}
        catch(e){error=e;}
      }
      throw error||Error('候选 Ready 回执被拒绝。');
    }
    function configureHotUpdateOwner(controller){
      if(hotController||!controller||!['prepare','checkpoint','verifyCheckpoint','release'].every(k=>typeof controller[k]==='function'))return false;
      hotController=controller;return true;
    }
    function currentHotUpdateOwner(){return hotReceipt;}
    async function pollHotOwner(){
      let supported=false;
      try{
        const response=await hotInvoke('activity_hot_take');
        supported=!!response?.scope?.owner;hotSupported=supported;
        if(!supported)return;
        const job=response.job;if(!job)return;
        // The native receipt is affirmative only when both host schedulers
        // have no outstanding checkpoint/import/close. The Core additionally
        // verifies the actual project and artifact-store references.
        hotReceipt=Object.freeze({owner:Object.freeze({...response.scope.owner}),
          checkpointIdle:response.scope.checkpointIdle===true&&!checkpointRunning&&!inFlight&&!queued&&!queuedSave&&!ownerImportRunning&&!ownerImportFlight&&!pending});
        const method=job.operation==='verify-checkpoint'?'verifyCheckpoint':job.operation;
        if(!hotController||!['prepare','checkpoint','verifyCheckpoint','release'].includes(method))return;
        if(hotReply?.ticket!==job.ticket){
          let value;
          try{value=hotController[method](method==='prepare'?job.owner:job.args);}
          catch(error){value={error:String(error?.message||error).slice(0,1024)};}
          // The Core callbacks are synchronous. Do not accept a promise
          // and do not execute the same controller action twice on retry.
          if(value&&typeof value.then==='function')value={error:'异步热更新回执无效。'};
          hotReply={ticket:job.ticket,owner:job.owner,value};
        }
        await hotInvoke('activity_hot_reply',hotReply);
        hotReply=null;
      }catch(error){/* Preserve exact reply for the next poll. */}
      finally{hotReceipt=null;if(supported||hotSupported)setTimeout(pollHotOwner,100);}
    }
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
      child:true,currentHotUpdateCandidate,isHotUpdateCandidatePublished,configureHotUpdateCandidate,reportHotUpdateCandidateReady,configureHotUpdateOwner,currentHotUpdateOwner,observationEligible,configureClose,configureCheckpoint,requestCheckpoint,resumeCheckpoint,requestOwnerImport,resumeOwnerImport,requestClose,rejectClose,protectArtifacts,loadPackageScript,
      serializeProject: (base,pluginId)=>win.DKDSPlugins.project.serialize(base,{onlyPlugin:pluginId,strict:true}),
      async getActivityWindowBootstrap(){
        const bootstrap=await invoke('activity_window_bootstrap');
        candidateDescriptor=bootstrap?.hotUpdateCandidate?immutableWire(bootstrap.hotUpdateCandidate):null;
        hotProofEnabled=bootstrap?.pluginWindow?.pluginId==='org.dkds.fixture.nativetop';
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
        if(hotController&&hotProofEnabled)setTimeout(pollHotOwner,0);
        if(queued)void requestCheckpoint();
      },
      markActivityWindowFailed:()=>{resolveObservationEligible(false);return invoke('activity_window_failed');},
      getCurrentWindowState:()=>control('state'),minimizeCurrentWindow:()=>control('minimize'),
      toggleMaximizeCurrentWindow:()=>control('maximize'),closeCurrentWindow:()=>control('close'),
      startDragging:()=>control('drag')
    };
  }
})();
