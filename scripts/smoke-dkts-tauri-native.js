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
    // Use the shipped DKTS KXCI identity parser/controller and the live Rust TCP
    // adapter, separate from the synthetic offline measurement below. The native
    // test executable is restricted to its own ephemeral IPv4 loopback listener.
    const tcp=window.DKDSTauriTcpHost, modules=window.DKDSPluginModules;
    assert(tcp&&modules,'Built-in DKTS modules or native TCP adapter missing');
    const pluginId=p.defaultWorkspace;
    const protocol=modules.require(pluginId,'dkts-kxci');
    const client=modules.require(pluginId,'dkts-identity-core').createIdentityController(tcp,protocol);
    const ownerTab=document.querySelector('#projectTabs .project-tab.selected')?.dataset.tabId;
    assert(ownerTab,'No active DKTS project for the descriptor');
    const fixture=(action)=>invoke('device_fixture',{request:{action,projectTabId:ownerTab}});
    const {endpoint}=await fixture('identityEndpoint');
    assert(/^127\.0\.0\.1:[0-9]{1,5}$/.test(endpoint),'Identity simulator is not on local IPv4 loopback');
    const [host,portText]=endpoint.split(':'),port=Number(portText);
    const config={host,port,timeoutMs:2000,localAddress:'127.0.0.1',expectedSerial:'TEST1498'};
    let first;
    try{
      const before=await fixture('identityStats');
      assert(before.queries===0&&before.rejected===0,'Offline or startup path contacted the simulator unexpectedly');
      let outsideRefused=false;
      try{await tcp.open({host,port:port===65535?port-1:port+1,connectTimeoutMs:250});}
      catch(error){outsideRefused=/only connect to its simulator/i.test(String(error));}
      assert(outsideRefused,'Native test TCP did not restrict the destination to the fixture');
      first=await client.connect(config);
      assert(first.phase==='connected'&&first.sessionId&&first.identity?.model==='KI4200A'&&
        first.identity.serial==='TEST1498'&&first.identity.version==='V1.14'&&
        first.route?.remoteAddress==='127.0.0.1'&&Number(first.route.remotePort)===port,
      'Bundled DKTS identity parser did not verify the instrument frame and native route');
      assert((await client.connect(config)).sessionId===first.sessionId,'Identical settings did not reuse the validated session');
      assert((await client.disconnect()).phase==='disconnected','DKTS identity controller did not disconnect');
      assert((await tcp.close({sessionId:first.sessionId}))===false,'The earlier disconnect left its native handle open');
      let serialRefused=false;
      try{await client.connect({...config,expectedSerial:'NOT-THIS-SIMULATOR'});}
      catch(error){serialRefused=/序列号不匹配/.test(String(error));}
      assert(serialRefused&&client.status().phase==='error'&&!client.status().sessionId,
        'Incorrect serial was accepted or left a live session');
      const final=await client.connect(config),stats=await fixture('identityStats');
      assert(final.phase==='connected'&&final.sessionId&&final.sessionId!==first.sessionId&&
        final.identity?.serial===first.identity.serial&&stats.queries===3&&stats.rejected===0,
      'Native socket evidence did not show exactly three read-only identity queries and a fresh reconnect');
    }finally{await client.disconnect();}
    const liveIdentityEvidence='PASS DKTS KXCI identity over native Rust TCP: 3 simulator IDN frames; serial mismatch rejected; clean reconnect.';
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
    const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    async function waitFor(label,check){
      for(let i=0;i<150;i++){const value=check();if(value)return value;await delay(50);}
      throw Error('Timed out: '+label);
    }
    const view=(id,args={})=>h.call(id,args,{source:'view'});
    let rpcId=0;
    async function ask(name,args={}){
      const {result,error}=await window.DKDSMcpRuntime.handle(JSON.stringify({
        jsonrpc:'2.0',id:++rpcId,method:'tools/call',
        params:{name:'dkts_'+name,arguments:args}
      }));
      if(error||!result||result.isError)throw Error(name+': '+(error?.message||result?.content?.[0]?.text||'no result'));
      return result.structuredContent;
    }
    const cursor=({tabId,revision})=>({tabId,revision});
    const routine=(action,args)=>ask('offline_routine_'+action,args);
    const list=()=>ask('device_list');
    // A visible first frame and a readable project cursor are not proof
    // that asynchronous IndexedDB recovery has finished. Only poll the
    // read-only status. Never retry an edit or bypass a recovery failure.
    let pending;
    const readyBy=performance.now()+15000;
    do{
      const state=await ask('status');
      assert(Object.hasOwn(state,'workspaceEditBlocker'),'Missing DKTS workspace readiness contract');
      pending=state.workspaceEditBlocker;
      if(pending===null)break;
      assert(pending==='RECOVERY_LOADING','Offline workspace edit blocked: '+pending);
      await delay(50);
    }while(performance.now()<readyBy);
    assert(pending===null,'Offline workspace still blocked: '+pending);
    const toolbar=()=>document.querySelector('#dkts-workspace-connect');
    const dialogAction=id=>document.querySelector(`.dkds-dialog [data-dialog-action="${id}"]`);
    (await waitFor('DKTS connect toolbar enabled',()=>toolbar()&&!toolbar().disabled&&toolbar())).click();
    (await waitFor('advanced connection settings button',()=>dialogAction('advanced'))).click();
    const portSetting=await waitFor('KXCI port field',()=>document.querySelector('.dkds-settings-dialog [data-setting-id="port"]'));
    portSetting.value=String(port);
    portSetting.closest('.dkds-settings-dialog').querySelector('[data-action="apply"]').click();
    (await waitFor('DKTS toolbar available after settings',()=>toolbar()&&!toolbar().disabled&&toolbar())).click();
    const address=await waitFor('normal connect address field',()=>document.querySelector('.dkds-dialog .dkds-dialog-field input'));
    address.value=host;
    dialogAction('connect').click();
    let hardware;
    const inventoryDeadline=performance.now()+12000;
    do{
      hardware=await ask('hardware_capabilities');
      if(hardware.available&&hardware.inventoryChecked)break;
      const status=document.querySelector('#statusBarMessage,#statusBar')?.textContent?.trim()||'';
      assert(!/连接失败|connection failed/i.test(status),'Normal DKTS connection: '+status);
      await delay(50);
    }while(performance.now()<inventoryDeadline);
    assert(hardware?.available&&hardware.inventoryChecked&&hardware.canExecute===false&&
      hardware.modules.some(row=>row.family==='SMU'&&row.identityVerified)&&
      hardware.modules.some(row=>row.family==='PMU'&&row.identityVerified)&&
      hardware.ports.some(row=>row.id==='PMU1-1'&&row.hasRpm===true)&&
      hardware.ports.some(row=>row.id==='PMU1-2'&&row.hasRpm===false),
    'Normal Connect did not expose verified SMU/PMU and differentiated RPM ports; '+(hardware?.reason||'no status'));
    const inventoryStats=await fixture('identityStats');
    assert(inventoryStats.inventories===1&&inventoryStats.queries>=4&&inventoryStats.rejected===0,
      'Rust loopback did not observe a complete read-only module scan');
    (await waitFor('connected toolbar enabled',()=>toolbar()&&!toolbar().disabled&&toolbar())).click();
    (await waitFor('DKTS connected dialog',()=>dialogAction('disconnect'))).click();
    for(let i=0;i<145;i++){
      const disconnected=(await ask('status')).connection==='disconnected';
      if(disconnected)break;
      if(i===144)throw Error('Normal DKTS Disconnect did not clear the session');
      await delay(50);
    }
    const offlineBaseline=await fixture('identityStats');
    const project=await list();
    const device=await ask('device_create',{...cursor(project),templateId:'dc',name:'Offline shadow'});
    const routineId=device.routineId;
    assert(routineId,'Offline fixture has no routine');
    await ask('page_create',{...cursor(await list()),routineId,templateId:'time'});
    const request={...cursor(await list()),routineId};
    const estimate=await ask('offline_routine_estimate',request);
    assert(estimate.compiled&&!estimate.instrumentCompiled&&!estimate.canExecute&&estimate.totalPoints>0,
      'Mixed synthetic plan was missing or represented as real instrument execution');
    const start=await routine('begin',{...request,requestId:'native-shadow-offline',seed:17,scenario:'quality'});
    const ref={tabId:start.basis.tabId,simulationId:start.simulationId};
    let status;
    for(let i=0;i<150;i++){
      status=await routine('status',ref);
      if(status.state!=='running')break;
      await delay(40);
    }
    assert(status?.state==='completed'&&status.processed===estimate.totalPoints,'Mixed synthetic pages did not complete');
    const collision='dkts:offline:'+ref.simulationId;
    await view('data.artifacts.upsert',{artifact:window.DKDSData.createSeries({
      id:collision,name:'existing synthetic collision',x:[0],y:[139]
    })});
    let collisionBlocked=false;
    try{await routine('archive',ref);}catch(error){collisionBlocked=/不覆盖原数据/.test(error.message);}
    assert(collisionBlocked&&(await view('data.artifacts.get',{id:collision}))?.y?.[0]===139,
      'Offline archive did not reject an existing artifact ID');
    await view('data.artifacts.remove',{id:collision});
    const archived=await routine('archive',ref),id=archived.resultArtifactId;
    assert(id&&id===(await routine('archive',ref)).resultArtifactId,'Offline archive was not idempotent');
    const record=await view('data.artifacts.get',{id});
    assert(record?.kind==='result.analysis'&&record.metadata.synthetic===true&&record.metadata.rawInstrumentResponse===false&&
      record.tables?.[0]?.rows?.length===estimate.totalPoints,'Offline results were mislabeled or incomplete');
    const inspectStatus=async()=>{
      const state=await ask('status');
      assert(!state.run&&state.connection==='disconnected'&&!state.authorization.active,
        'Offline replay connected to an instrument or changed authorization');
    };
    await inspectStatus();
    const selected=()=>document.querySelector('#projectTabs .project-tab.selected');
    const originalTab=selected()?.dataset.tabId;
    const base='dkts-offline-replay';
    document.querySelector('#saveProjectBtn').click();
    (await waitFor('native Save As',()=>!document.querySelector('#projectSaveChoiceDialog')?.classList.contains('hidden')&&
      document.querySelector('#projectSaveAsBtn'))).click();
    await waitFor('native output basename',()=>selected()?.textContent.includes(base));
    document.querySelector('#openBtn').click();
    (await waitFor('native open picker',()=>document.querySelector('#tauriOpenProjectBtn:not(.hidden)'))).click();
    await waitFor('reopened synthetic snapshot',()=>selected()?.dataset.tabId!==originalTab&&selected()?.textContent.includes(base));
    const reopened=await view('data.artifacts.get',{id});
    assert(JSON.stringify(reopened?.tables)===JSON.stringify(record.tables)&&
      JSON.stringify(reopened?.payload)===JSON.stringify(record.payload),'Serialized offline samples or settings changed');
    const reopenedPrior=await view('data.artifacts.get',{id:'dkts-shadow-existing'});
    assert(reopenedPrior?.y?.[0]===43&&reopenedPrior?.y?.[1]===44,'Earlier project data did not survive the round trip');
    assert((await routine('list',{tabId:(await list()).tabId})).length===0,'A persisted project restarted simulation on open');
    await inspectStatus();
    const finalStats=await fixture('identityStats');
    assert(finalStats.queries===offlineBaseline.queries&&finalStats.inventories===offlineBaseline.inventories&&finalStats.rejected===0,'The offline workflow unexpectedly used the native TCP simulator');
    await invoke('top_fixture_report',{passed:true,message:'PASS native DKTS WebView2: isolated host, visible FS-Pro/4200A workspace, no physical output, AI/MCP Core guard preserved original data.\nPASS DKTS offline mixed workflow: '+estimate.totalPoints+' synthetic points; one archive; matching native Save As and reopen.\n'+liveIdentityEvidence+'\nPASS DKTS Connect toolbar over Rust TCP: verified SMU/PMU inventory, RPM channel mapping and disconnect.'});
  }catch(error){
    await invoke('top_fixture_report',{passed:false,message:String(error?.stack||error)});
  }
})();
