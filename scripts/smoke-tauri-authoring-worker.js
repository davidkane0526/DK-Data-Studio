// Only embedded in the unpublished top-ci fixture. It tests persisted package
// registration and real Worker dispatch, not file pickers or install consent.
(async()=>{
  const invoke=window.__TAURI__.core.invoke;
  const plugin='generated.authored_worker.twice',task='run-twice',delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let handle;
  try{
    const deadline=performance.now()+22000;
    while(performance.now()<deadline&&(!window.DKDSPlugins?.manager?.refresh||!window.DKDSTasks?.submit))await delay(100);
    const registry=window.DKDSPlugins?.manager;
    if(!registry?.refresh||!window.DKDSTasks?.submit)throw Error('Core plugin task registry unavailable');
    await registry.refresh();
    const state=registry.get(plugin);
    if(!state?.active||state.source!=='external'||state.tasks?.length!==1||state.tasks[0].id!==task){
      throw Error('Original registry did not activate the generated external plugin');
    }
    handle=window.DKDSTasks.submit(plugin,task,{value:4},{key:'native-authored-worker-proof'});
    const result=await Promise.race([handle.promise,delay(8000).then(()=>{throw Error('Worker result timed out');})]);
    const rows=window.DKDSTasks.snapshot(plugin).recent.filter(row=>row.id===handle.id);
    if(result?.result!==8||handle.state!=='completed'||!rows.some(row=>row.state==='running')||!rows.some(row=>row.state==='completed')){
      throw Error('Original Core Worker did not dispatch and return exactly 8');
    }
    const lifecycle=window.__DKDS_AUTHORING_WORKER_REOPEN__===true?'reopened from the persisted package':'first load from the generated package';
    await invoke('top_fixture_report',{passed:true,message:`PASS native authored plugin registry Worker (${lifecycle}; 4→8; dialogs not exercised)`});
  }catch(error){
    handle?.cancel?.('fixture-failure');
    await invoke('top_fixture_report',{passed:false,message:String(error?.message||error).slice(0,300)});
  }
})();
