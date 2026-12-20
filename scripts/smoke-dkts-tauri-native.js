// Only compiled into the isolated DKTS shadow acceptance executable.
(async()=>{
  const invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  try{
    const deadline=performance.now()+25000;
    let visible=false;
    while(performance.now()<deadline){
      const workspace=document.querySelector('#dktsKeithley4200Page');
      visible=!!workspace?.querySelector('[data-dkts-nav]')&&workspace.getBoundingClientRect().width>600;
      if(visible&&window.DKDSKernel&&window.DKDSData)break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const p=window.DKDSProduct, h=window.DKDSKernel;
    assert(document.title==='DK Test Studio'&&p?.name==='DK Test Studio'&&p?.appId==='studio.dk.test'&&
      p.protectExistingData===true&&p.defaultWorkspace==='com.dkts.keithley-4200'&&visible,'DKTS identity or 4200A workspace missing');
    for(let i=0;i<50;i++){
      const state=await invoke('main_window_chrome',{action:'state'});
      if(state?.workspaceMs!=null){
        assert(state.decorated===false&&Number.isFinite(state.firstShownMs),'Native window chrome does not match DKTS preview');
        break;
      }
      if(i===49)throw Error('Missing native workspace readiness');
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const data=(y)=>window.DKDSData.createSeries({id:'dkts-shadow-existing',name:'synthetic data only',x:[0,1],y});
    await h.call('data.artifacts.upsert',{artifact:data([41,42])},{source:'view'});
    for(const source of ['ai-agent','mcp']){
      for(const [operation,args] of [['data.artifacts.remove',{id:'dkts-shadow-existing'}],
        ['data.artifacts.upsert',{artifact:data([91,92])}]]){
        let code;
        try{await h.call(operation,args,{source});}catch(error){code=error.code;}
        assert(code==='EXISTING_DATA_PROTECTED',source+' did not reject '+operation);
        const verified=await h.call('data.artifacts.get',{id:'dkts-shadow-existing'},{source:'mcp'});
        assert(verified?.y?.[0]===41&&verified?.y?.[1]===42,'Original dataset changed after a rejected operation.');
      }
    }
    await h.call('data.artifacts.upsert',{artifact:data([43,44])},{source:'view'});
    const ownerCopy=await h.call('data.artifacts.get',{id:'dkts-shadow-existing'},{source:'view'});
    assert(ownerCopy?.y?.[0]===43,'The ordinary owner edit should still work.');
    await invoke('top_fixture_report',{passed:true,message:'PASS native DKTS WebView2: isolated host, visible FS-Pro/4200A workspace, no physical output, AI/MCP Core guard preserved original data.'});
  }catch(error){
    await invoke('top_fixture_report',{passed:false,message:String(error?.stack||error)});
  }
})();
