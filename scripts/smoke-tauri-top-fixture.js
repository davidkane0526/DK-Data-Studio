// Compiled into the dedicated Windows test binary only. Uses the actual UI and
// existing application transport. No port, browser debugger, or remote driver.
(async()=>{
  'use strict';
  const activity='pulse-sampler-tool', plugin='com.dkds.tools.pulse-sampler';
  const ext='org.dkds.fixture.nativetop',extActivity='fixture-native-top';
  const main=location.pathname==='/src/index.html';
  const channel=new BroadcastChannel('dkds-native-top-ci');
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const events=new Map();
  channel.onmessage=({data})=>{if(data?.type==='dc-top-trace'){if(main)sendDcTrace(data.message);return;}if(data?.type)events.set(data.type,data.message||true);};
  const invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
  // Hosted top-ci diagnostic only. All values are fixed control-flow labels;
  // no project contents, filenames or native handles leave the fixture.
  const isDcTrace=()=>globalThis.__dkdsNativeZipQaPhase==='data-center-top';
  const traceLabels=Object.freeze({"owner project":"owner-tab-ready","Pulse project slice activated before setting a baseline":"pulse-baseline-ready","Data Center separate window initial data":"data-center-hydrated","child produced a local draft before owner adds data":"child-result-ready","distinct second TOP has a local draft":"pulse-draft-ready","open Data Center displayed owner addition and preserved its local draft":"owner-sync-ready","Data Center close acknowledged without closing its sibling":"data-close-ack","second workspace closed":"pulse-close-ack","reopened TOP hydrated all three tables":"reopen-ack","Data Center native project hydration":"child-hydration","visible source IV row":"source-row","source table preview":"source-preview","owner requested draft before append":"derive-request","child store receives owner artifact":"child-owner-append","owner addition appears without reopening":"child-append-visible","owner table preview renders":"child-later-preview","owner confirmed no handback before close":"child-close-request","Data Center owner project ready":"owner-ready","native TOP activity identification":"child-activity-ready","second TOP parameter editor":"pulse-editor","second TOP pre-close draft state":"pulse-edit-done","first window finished its own handback":"pulse-close-request"});
  function sendDcTrace(message){
    if(isDcTrace())void invoke('top_fixture_report',{passed:false,focusRole:'data-center-top-trace',message}).catch(()=>{});
  }
  function dcTrace(message){
    if(!isDcTrace())return;
    if(main)sendDcTrace(message);else channel.postMessage({type:'dc-top-trace',message});
  }
  async function traceStep(label,call){
    dcTrace(label+':before');const result=await call();dcTrace(label+':after');return result;
  }
  let presentationFixtureStage='entry',pairedFixtureStage='main-ready';
  const device=(action,options={})=>invoke('device_fixture',{request:{action,...options}});
  async function mustReject(task,text){if(await task.then(()=>true,()=>false))throw Error(text);}
  const voltage=()=>window.DKDSPlugins?.project?.serialize?.({})?.[plugin]?.[activity]?.channels?.Vd?.params?.voltageMax;
  async function waitFor(label, read, timeout=25000){
    const deadline=Date.now()+timeout,trace=traceLabels[label];
    if(trace)dcTrace(trace+':before');
    while(Date.now()<deadline){
      if(events.has('failed'))throw Error(String(events.get('failed')));
      const result=read();
      if(result){if(trace)dcTrace(trace+':after');return result;}
      await pause(100);
    }
    throw Error(label+' timed out');
  }
  async function testTableRowsPreference(reopen){
    const table=window.DKDSUI?.host?.tableRows,root=document.documentElement;
    const dialog=table?.open();
    const input=overlay=>overlay.querySelector('[data-setting-id="mode"]');
    const picked=async(overlay,doc)=>{
      const file=overlay.querySelector('input[type=file][accept*="json"]');
      if(!file)throw Error('Table spacing transfer not available');
      const transfer=new DataTransfer();
      transfer.items.add(new File([JSON.stringify(doc)],'dkds-table-spacing.json',{type:'application/json'}));
      file.files=transfer.files;
      file.dispatchEvent(new Event('change',{bubbles:true}));
    };
    const close=async(overlay,action)=>{
      overlay.querySelector('[data-action="'+action+'"]').click();
      await waitFor('table spacing '+action,()=>!overlay.isConnected);
    };
    if(!dialog||!input(dialog))throw Error('Table spacing settings not available');
    if(reopen){
      if(input(dialog).value!=='spacious'||root.dataset.dkdsTableRows!=='spacious')
        throw Error('Applied table spacing did not survive a process restart');
      await close(dialog,'cancel');
      return;
    }
    const initial=input(dialog).value,rendered=root.dataset.dkdsTableRows;
    if(initial==='spacious')throw Error('The fixture requires a fresh table spacing preference');
    await picked(dialog,{schema:1,mode:'spacious',extra:'must reject'});
    await waitFor('invalid table spacing feedback',()=>dialog.textContent.includes('表格行距配置格式或取值无效'));
    if(input(dialog).value!==initial)throw Error('Invalid table setting altered draft');
    await picked(dialog,{schema:1,mode:'spacious'});
    await waitFor('table spacing draft',()=>input(dialog).value==='spacious');
    if(root.dataset.dkdsTableRows!==rendered)throw Error('Import touched running table before Apply');
    await close(dialog,'cancel');
    const apply=table.open();
    if(input(apply).value!==initial||root.dataset.dkdsTableRows!==rendered)throw Error('Cancelled import was persisted');
    await picked(apply,{schema:1,mode:'spacious'});
    await waitFor('table spacing apply draft',()=>input(apply).value==='spacious');
    await close(apply,'apply');
    if(root.dataset.dkdsTableRows!=='spacious')throw Error('Table spacing Apply did not update original app UI');
  }
  async function testStatusProfile(reopen){
    const prefs=window.DKDSPlugins?.statusBar?.preferences;
    if(!prefs)throw Error('Status preference service unavailable');
    const key='builtin.status-monitor/theme',order=4319;
    const current=await waitFor('optional theme indicator',()=>prefs.list().find(row=>row.key===key&&row.available&&row.allowed.includes('order')));
    const inputFor=overlay=>[...overlay.querySelectorAll('[data-setting-id]')].find(input=>input.dataset.settingId===key+':order');
    const close=async(overlay,action)=>{
      overlay.querySelector('[data-action="'+action+'"]').click();
      await waitFor('status preference dialog '+action,()=>!overlay.isConnected);
    };
    function sendJson(overlay,value){
      const picker=overlay.querySelector('input[type=file][accept*="json"]');
      if(!picker)throw Error('Status preference JSON picker missing');
      const files=new DataTransfer();
      files.items.add(new File([JSON.stringify(value)],'dkds-status-bar.json',{type:'application/json'}));
      picker.files=files.files;
      picker.dispatchEvent(new Event('change',{bubbles:true}));
    }
    if(reopen){
      const dialog=prefs.open();
      if(!dialog||prefs.read().items[key]?.order!==order||Number(inputFor(dialog)?.value)!==order)
        throw Error('Native status preference value did not survive process restart');
      await close(dialog,'cancel');
      prefs.reset(key);
      return;
    }
    if(current.order===order||prefs.read().items[key])throw Error('Status preference acceptance needs a fresh disposable profile');
    const baseline=JSON.stringify(prefs.read());
    const target={schema:1,items:{[key]:{order}}};
    const checkDraft=async overlay=>{
      sendJson(overlay,target);
      await waitFor('status preference draft import',()=>Number(inputFor(overlay)?.value)===order);
      if(JSON.stringify(prefs.read())!==baseline)throw Error('Import changed status preferences before Apply');
    };
    const first=prefs.open();
    if(!first)throw Error('Could not open status preferences');
    sendJson(first,{...target,schema:99});
    await waitFor('status preference rejection',()=>[...first.querySelectorAll('[role="alert"],[role="status"]')].some(node=>node.textContent.includes('格式或版本不支持')));
    if(Number(inputFor(first)?.value)===order||JSON.stringify(prefs.read())!==baseline)throw Error('Wrong schema affected state');
    await checkDraft(first);
    await close(first,'cancel');
    if(JSON.stringify(prefs.read())!==baseline)throw Error('Cancel persisted a status preference');
    const second=prefs.open();
    await checkDraft(second);
    await close(second,'apply');
    if(prefs.read().items[key]?.order!==order)throw Error('Apply did not persist the imported status preference');
  }
  async function testAgent(){
    const host=window.DKDSTauriAgentHost,agent=window.DKDSConnectivity.agent,prior=agent.loadSettings();
    if(!host||!agent.nativeCredentials)throw Error('Tauri AI service is not wired');
    const key='fixture-only-key',official='https://api.openai.com/v1/chat/completions';
    const base=globalThis.__dkdsNativeAiFixture,endpoint=base+'/chat/completions',redirect=base+'/redirect';
    const test={presetId:'custom',endpoint,model:'fixture-model',provider:'openai-compatible'};
    const req=(requestId,input)=>host.agentProviderRequest({operation:'respond',requestId,body:{model:'fixture-model',stream:true,input}});
    const id=()=> 'pdf-'+crypto.randomUUID();
    try{
      await host.setSecret('custom',endpoint,key);
      if(!await host.hasSecret('custom',endpoint)||await host.hasSecret('custom',redirect)||await agent.getSecret('custom'))
        throw Error('credential binding or secret status failed');
      if(!await agent.test(test))throw Error('existing Core test did not reach the Rust provider');
      await host.setSecret('custom',redirect,key);
      const refused=await host.agentHttpJson({preset:'custom',endpoint:redirect,body:{model:'fixture-model'}});
      if(refused.status!==307||refused.ok)throw Error('provider redirect was followed');
      await host.setSecret('openai',official,key);
      const events=[];
      const off=host.onAgentEvent(event=>events.push(event));
      try{
        const streamId=id(),result=await req(streamId,'standard');
        if(!result.ok||result.body.id!=='resp_fixture'||!events.some(e=>e.requestId===streamId&&e.delta==='中文'))
          throw Error('Windows WebView2 missed the real SSE channel events');
        const cancelId=id(),pending=req(cancelId,'stall').then(()=>'',error=>String(error));
        await waitFor('AI stream began before cancellation',()=>events.some(e=>e.requestId===cancelId));
        const start=performance.now();
        if(!await host.agentCancelPdf(cancelId))throw Error('active stream was not cancelled');
        const reason=await Promise.race([pending,pause(2000).then(()=>null)]);
        if(!reason?.includes('已取消')||performance.now()-start>=2000)throw Error('stream did not stop promptly');
        if(!(await req(id(),'standard')).ok)throw Error('cancellation blocked a subsequent stream');
      }finally{off();}
    }finally{
      await host.setSecret('custom','', '');
      await host.setSecret('openai','', '');
      agent.saveSettings(prior);
    }
  }
  async function testMcp(phase){
    const mcp=window.DKDSConnectivity?.mcp,probe=name=>invoke('mcp_fixture_probe',{probe:name});
    if(!mcp?.nativeCredentials)throw Error('native MCP is not attached to the existing connectivity service');
    if(phase==='install'){
      const idle=await mcp.status();
      if(idle.running||idle.hasToken)throw Error('fresh MCP profile must be off with no credential');
      const status=await mcp.start('dkds-local-fixture');
      if(!status.running||!status.hasToken||status.lanUrl||!status.localUrl.startsWith('http://127.0.0.1:')||
        JSON.stringify(status).includes('dkds-local-fixture'))throw Error('MCP status or binding differs');
      const init=await probe('initialize');
      if(init.status!==200||init.body?.result?.protocolVersion!=='2025-11-25')throw Error('native MCP did not negotiate protocol version');
      for(const [name,expected] of [['unauthorized',401],['origin',403],['bad-version',400],['notify',202]]){
        if((await probe(name)).status!==expected)throw Error('native MCP HTTP result mismatch: '+name);
      }
      const tools=(await probe('tools')).body.result?.tools;
      if(!tools?.some(row=>row.name==='kernel_call'))throw Error('native MCP did not expose the original tool registry');
      const call=(await probe('kernel')).body.result;
      if(call?.isError!==false||!call.structuredContent)throw Error('native MCP did not invoke the original Core');
      const project=(await probe('resource')).body.result?.contents?.[0];
      if(project?.uri!=='dkds://project'||!JSON.parse(project.text))throw Error('project resources did not come from the original Core');
      await mustReject(mcp.start('different-fixture-token'),'an active MCP token was silently replaced');
      if((await probe('remote-kernel')).status!==403)throw Error('remote MCP accepted while local-only');
      const remoteUrl='https://node.network.ts.net/mcp',remoteToken='native-ci-fixture-token-remote-long-01234';
      await mustReject(mcp.start('dkds-local-fixture',{remoteUrl}),'active local service changed to remote without stopping');
      await mcp.stop();
      await mustReject(mcp.start('short',{remoteUrl}),'remote service accepted a short token');
      const remote=await mcp.start(remoteToken,{remoteUrl});
      if(remote.remoteUrl!==remoteUrl||!remote.localUrl.startsWith('http://127.0.0.1:')||remote.lanUrl)
        throw Error('wrong remote endpoint or nonloopback listener');
      for(const [name,expected] of [['remote-wrong-token',401],['remote-http',403],['remote-funnel',403],['remote-no-identity',403]]){
        if((await probe(name)).status!==expected)throw Error('native Serve boundary mismatch: '+name);
      }
      const viaServe=await probe('remote-kernel');
      if(viaServe.status!==200||viaServe.body?.result?.isError!==false)
        throw Error('opt-in Tailnet HTTPS fixture did not reach the original Core');
      // Leave remote mode active in this process, proving the next launch
      // loads the credential and local listener but not the remote opt-in.
      return ' Native MCP: loopback, authentication, protocol, tool and resource roundtrips passed. Native MCP private Serve: opt-in, HTTPS and Tailnet identity enforced; same Core roundtrip passed.';
    }
    if(phase==='restore'){
      const restored=await mcp.status();
      if(!restored.running||!restored.hasToken||restored.remoteUrl||(await probe('initialize-after-remote')).status!==200)
        throw Error('encrypted local MCP state did not restore without remote access');
      if((await probe('remote-kernel')).status!==403)
        throw Error('remote MCP access was carried over to a new process');
      if((await mcp.stop()).running)throw Error('native MCP port still reported running');
      await mustReject(probe('initialize'),'stopped server still accepted a probe');
      return ' Native MCP restart: stored token restored and stop took effect.';
    }
    if((await mcp.status()).running)throw Error('MCP restarted after explicit stop');
    return '';
  }
  async function testProjectCompat(){
    const kit=window.DKDSKernel;
    const kernel=(id,args={})=>kit.call(id,args,{source:'user'});
    const files=()=>kernel('data.artifacts.list',{kind:'data.table'});
    const select=id=>document.querySelector(id);
    const open=async(name)=>{
      select('#openBtn').click();
      (await waitFor('native open-project button',()=>select('#tauriOpenProjectBtn:not(.hidden)'))).click();
      await waitFor('project tab '+name,()=>select('#projectTabs .project-tab.selected')?.textContent?.includes(name));
    };
    await waitFor('existing external ZIP for migrated workspace',()=>window.DKDSPlugins.manager.get(ext)?.active&&window.__dkdsTopFixtureRead);
    await open('历史采集-样品');
    const inventory=await files();
    const iv=inventory.find(row=>row.semanticType==='science.transport.iv'),pulse=inventory.find(row=>row.semanticType==='science.pulse.trace');
    const large=iv&&await kernel('data.artifacts.get',{id:iv.id});
    const pulses=pulse&&await kernel('data.artifacts.get',{id:pulse.id});
    if(large?.rowCount!==65536||pulses?.rowCount!==256||window.__dkdsTopFixtureRead().value!==17)
      throw Error('wrong historical data or external ZIP project settings');
    if(large.columns.find(c=>c.key==='sourceLine')?.values[65535]!==131087)
      throw Error('historical row identity changed before save');
    const projectTabId=select('#projectTabs .project-tab.selected').dataset.tabId;
    const {generation}=await device('open',{projectTabId});
    try{
      const sample=await device('read',{projectTabId,generation});
      if(sample.value!==41)throw Error('unexpected simulator value');
      const artifact=window.DKDSData.createSeries({id:'qa-acquisition-replay',name:'采集回放（模拟）',x:[0],y:[sample.value],
        lineage:{parents:[iv.id],role:'analysis',producer:'native-compat-fixture',operation:'replay'}});
      await kernel('data.artifacts.upsert',{artifact,label:'保存一行模拟采集结果'});
    }finally{await device('close',{projectTabId,generation});}
    select('#saveProjectBtn').click();
    (await waitFor('native project Save As',()=>!select('#projectSaveChoiceDialog')?.classList.contains('hidden')&&select('#projectSaveAsBtn'))).click();
    await waitFor('saved project tab uses the new path',()=>select('#projectTabs .project-tab.selected')?.textContent?.includes('迁移-回放'));
    await open('迁移-回放');
    await waitFor('reopened copy is a distinct project tab',()=>select('#projectTabs .project-tab.selected')?.dataset.tabId!==projectTabId);
    const reopened=await kernel('data.artifacts.get',{id:'qa-acquisition-replay'});
    const original=await kernel('data.artifacts.get',{id:iv.id});
    if(reopened?.y?.[0]!==41||original?.rowCount!==65536||window.__dkdsTopFixtureRead().value!==17)
      throw Error('saved copy did not reopen with original data, ZIP configuration and replayed sample');
  }
  async function testDataCenterTop(phaseMain){
    const primary='qa-dc-top-original',second='qa-dc-top-owner-later';
    const query=selector=>document.querySelector(selector);
    const seed=(id,name,values)=>window.DKDSData.createTable({id,name,semanticType:'science.transport.iv',metadata:{synthetic:true},
      columns:[{id:'Vd',key:'Vd',name:'Vd',unit:'V',role:'x',values:[0,1,2]},
        {id:'Id',key:'Id',name:'Id',unit:'A',role:'y',values}]});
    const equal=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
    if(phaseMain){
      const h=window.DKDSKernel,call=(id,args={})=>h.call(id,args,{source:'view'});
      const get=id=>call('data.artifacts.get',{id});
      const list=()=>call('data.artifacts.list',{kind:'data.table'});
      const owner=await waitFor('owner project',()=>query('#projectTabs .project-tab.selected')?.dataset.tabId);
      const seedPulse=async(expected)=>{
        await waitFor('Pulse project slice activated before setting a baseline',()=>Number.isFinite(voltage()));
        const api=window.DKDSPlugins.project,project=structuredClone(api.serialize({},{onlyPlugin:plugin,strict:true}));
        project[plugin][activity].channels.Vd.params.voltageMax=expected;
        api.restorePlugin(plugin,project,{strict:true});
        if(voltage()!==expected)throw Error('Pulse fixture baseline failed: expected '+expected+', got '+String(voltage()));
      };
      const originalVoltage=4.5,siblingVoltage=5.5;
      const checkPulse=(expected,where)=>{
        const actual=voltage();
        if(actual!==expected)throw Error(where+': expected pulse '+expected+', got '+String(actual));
      };
      await traceStep('seed-owner',()=>seedPulse(originalVoltage));
      await traceStep('seed-table',()=>call('data.artifacts.upsert',{artifact:seed(primary,'QA source IV',[1,3,5])}));
      dcTrace('open-data-center:before');query('#dataCenterSystemBtn').click();dcTrace('open-data-center:after');
      await waitFor('Data Center separate window initial data',()=>events.has('dc-top-hydrated')&&window.DKDSTauriActivityHost.hasSessions());
      await traceStep('owner-acl',()=>mustReject(invoke('activity_window_pull_owner_artifact',{applied:0}),'Main unexpectedly has permission to pull child owner data'));
      channel.postMessage({type:'dc-top-derive'});
      const resultId=await waitFor('child produced a local draft before owner adds data',()=>events.get('dc-top-result'));
      if(await traceStep('owner-get-result',()=>get(resultId)))throw Error('TOP result was not local before the owner append');
      await traceStep('owner-append',()=>call('data.artifacts.upsert',{artifact:seed(second,'QA later IV',[21,22,23])}));
      await traceStep('new-sibling',()=>call('project.new',{title:'QA separate tab'}));
      const sibling=query('#projectTabs .project-tab.selected')?.dataset.tabId;
      if(!sibling||sibling===owner)throw Error('Owner tab did not switch');
      await traceStep('seed-sibling',()=>seedPulse(siblingVoltage));
      const openPulse=()=>window.DKDSPlugins.activities.set(activity);
      const both=await traceStep('open-reuse-pulse',()=>Promise.all([openPulse(),openPulse()]));
      if(both.some(result=>result!=='window'))throw Error('Could not open and reuse a second independent workspace');
      await waitFor('distinct second TOP has a local draft',()=>events.has('multi-pulse-edited')&&
        window.DKDSTauriActivityHost.hasTab(owner)&&window.DKDSTauriActivityHost.hasTab(sibling));
      checkPulse(siblingVoltage,'Second window exposed its draft before closing');
      await waitFor('open Data Center displayed owner addition and preserved its local draft',()=>{
        const status=query('#statusBarMessage,#statusBar')?.textContent?.trim();
        if(status?.includes('独立窗口同步暂不可用'))throw Error('Owner could not send its data: '+status);
        return events.has('dc-top-owner-sync');
      });
      // Three real windows take one scale. Each page answers only after its own
      // viewport has the new size, so an accepted request is the native proof.
      const layout=window.DKDSTauriInterfaceLayout,wide=window.innerWidth,plain={schema:1,uiScale:1,density:'default'};
      if(!window.DKDSUI.host.interfaceAppearance.available)throw Error('Interface scale is unavailable in the native host');
      const zoomed=await traceStep('zoom-in',()=>layout.request('project',{...plain,uiScale:1.25}));
      if(zoomed.windows!==3||Math.abs(window.innerWidth*1.25-wide)>2||document.documentElement.dataset.dkdsInterfaceScale!=='1.25')
        throw Error('Native interface scale was not applied: '+JSON.stringify({zoomed,wide,now:window.innerWidth}));
      await traceStep('zoom-reject',async()=>{
        let error=null;try{await layout.request('project',{...plain,uiScale:1.6});}catch(reason){error=String(reason?.message||reason);}
        if(error!=='INTERFACE_INVALID_PROFILE')throw Error('Native invalid scale did not return its exact validation error: '+String(error));
      });
      await traceStep('zoom-restore',()=>layout.request('project',plain));
      if(Math.abs(window.innerWidth-wide)>2||document.documentElement.dataset.dkdsInterfaceScale)throw Error('Native interface scale was not restored');
      if(await traceStep('owner-get-result',()=>get(resultId)))throw Error('TOP result leaked into the active unrelated tab before close');
      if((await traceStep('list-owner',()=>list())).length!==0)throw Error('Unrelated tab received owner data');
      channel.postMessage({type:'dc-top-close'});
      // A valid projection can overlap a child retirement. Either it applies
      // to surviving windows or it returns a finite retryable not-ready error.
      await traceStep('zoom-close',async()=>{
        try{await layout.request('project',{...plain,uiScale:1.10});}
        catch(reason){if(String(reason?.message||reason)!=='INTERFACE_WINDOW_NOT_READY')throw reason;}
      });
      await waitFor('Data Center close acknowledged without closing its sibling',()=>!window.DKDSTauriActivityHost.hasTab(owner)&&
        window.DKDSTauriActivityHost.hasTab(sibling));
      await traceStep('zoom-close-retry',()=>layout.request('project',plain));
      if(Math.abs(window.innerWidth-wide)>2||document.documentElement.dataset.dkdsInterfaceScale)throw Error('Native interface scale was not restored after concurrent TOP close');
      if((await traceStep('list-owner',()=>list())).length!==0)throw Error('First TOP close affected its sibling artifacts');
      checkPulse(siblingVoltage,'First TOP close changed the sibling pulse settings');
      await traceStep('switch-owner',()=>call('project.switch',{id:owner}));
      checkPulse(originalVoltage,'Switch back to original project while second TOP is still open');
      channel.postMessage({type:'multi-pulse-close'});
      await waitFor('second workspace closed',()=>!window.DKDSTauriActivityHost.hasSessions());
      checkPulse(originalVoltage,'Second TOP closed while original project was active');
      await traceStep('switch-sibling',()=>call('project.switch',{id:sibling}));
      checkPulse(7.25,'Second TOP result did not return to its owning tab');
      if((await traceStep('list-owner',()=>list())).length!==0)throw Error('Second project received artifacts from the original project');
      await traceStep('switch-owner',()=>call('project.switch',{id:owner}));
      const original=await traceStep('get-primary',()=>get(primary)),later=await traceStep('get-later',()=>get(second)),derived=await traceStep('owner-get-result',()=>get(resultId));
      if(!equal(original?.columns?.[1]?.values,[1,3,5])||!equal(later?.columns?.[1]?.values,[21,22,23])||
        !equal(derived?.columns?.find(c=>c.name==='TwiceVd')?.values,[0,2,4])||(await traceStep('list-owner',()=>list())).length!==3)
        throw Error('TOP handback did not preserve the original tab and exactly one derived table');
      dcTrace('open-data-center:before');query('#dataCenterSystemBtn').click();dcTrace('open-data-center:after');
      await waitFor('reopened TOP hydrated all three tables',()=>events.has('dc-top-reopened')&&!window.DKDSTauriActivityHost.hasSessions());
      return;
    }
    await waitFor('Data Center native project hydration',()=>{
      if(document.body?.dataset.dkdsPluginStartup==='error')
        throw Error(query('#pluginWindowErrorText')?.textContent||'Data Center failed to open');
      const d=window.DKDSPluginWindowDiagnostics?.snapshot?.();
      return document.body?.dataset.dkdsNativeTopReady==='true'&&d?.projectHydrated&&d?.activityOpened&&
        d.activeActivityId==='data-center'&&d.visiblePagePluginId==='builtin.data-center'&&d.topWorkspaceRegistered;
    });
    await traceStep('child-acl',()=>mustReject(invoke('activity_window_push_owner_artifact',{
      label:'dkds-top-invalid-fixture',sequence:1,artifact:{id:'must-not-be-added'}
    }),'Child unexpectedly has permission to push owner data'));
    const info=window.DKDSPluginWindowDiagnostics.snapshot();
    if(info.dataTableCount===3&&info.totalTableRows===9&&info.renderedArtifactRows===3&&
       query('[data-artifact-id="'+second+'"]')){
      channel.postMessage({type:'dc-top-reopened'});
      dcTrace('close-data-center:before');query('#pluginWindowCloseBtn').click();dcTrace('close-data-center:after');
      return;
    }
    if(info.dataTableCount!==1||info.totalTableRows!==3||info.renderedArtifactRows!==1)
      throw Error('Initial Data Center artifact inventory mismatch: '+JSON.stringify({tables:info.dataTableCount,rows:info.totalTableRows,rendered:info.renderedArtifactRows}));
    const item=await waitFor('visible source IV row',()=>query('[data-artifact-id="'+primary+'"]'));
    item.click();
    await waitFor('source table preview',()=>query('#dcActiveName')?.textContent==='QA source IV'&&
      query('#dcTablePreview tbody')?.rows.length===3);
    if(!query('#dcTablePreview tbody')?.innerText.includes('5'))throw Error('TOP did not render the source values');
    channel.postMessage({type:'dc-top-hydrated'});
    await waitFor('owner requested draft before append',()=>events.has('dc-top-derive'));
    const out=await traceStep('child-derive',()=>window.DKDSPlugins.commands.run('builtin.data-center.derive-column',{
      artifactId:primary,parameters:{name:'TwiceVd',formula:'[Vd] * 2',unit:'V',role:'derived',replace:false}
    },{source:'view'}));
    if(!out?.id||out.id===primary||out.id===second||
      !equal(out.columns?.find(c=>c.name==='TwiceVd')?.values,[0,2,4]))throw Error('Data Center formula result incomplete');
    channel.postMessage({type:'dc-top-result',message:out.id});
    try{
      await waitFor('child store receives owner artifact',()=>{
        const status=query('#statusBarMessage,#statusBar')?.textContent?.trim();
        if(status?.includes('主窗口新增的数据未同步'))throw Error('Child could not load owner data: '+status);
        return window.DKDSPluginWindowDiagnostics.snapshot().dataTableCount===3;
      });
    }catch(error){
      const {dataTableCount,renderedArtifactRows}=window.DKDSPluginWindowDiagnostics.snapshot();
      throw Error(error.message+' (store tables='+dataTableCount+', visible rows='+renderedArtifactRows+')');
    }
    const laterItem=await waitFor('owner addition appears without reopening',()=>query('[data-artifact-id="'+second+'"]'));
    if(!query('[data-artifact-id="'+out.id+'"]'))
      throw Error('Owner sync did not preserve the local draft');
    laterItem.click();
    await waitFor('owner table preview renders',()=>query('#dcActiveName')?.textContent==='QA later IV'&&
      query('#dcTablePreview tbody')?.rows.length===3&&query('#dcTablePreview tbody')?.innerText.includes('23'));
    channel.postMessage({type:'dc-top-owner-sync'});
    await waitFor('owner confirmed no handback before close',()=>events.has('dc-top-close'));
    dcTrace('close-data-center:before');query('#pluginWindowCloseBtn').click();dcTrace('close-data-center:after');
  }
  async function testFocusedTopPresentation(){
    const button=()=>document.querySelector('#dcMultiSelectBtn');
    if(!main){
      await waitFor('real Data Center child ready',()=>document.body.dataset.dkdsNativeTopReady==='true'&&button());
      if(button().getAttribute('aria-pressed')!=='false')throw Error('Unexpected Data Center baseline.');
      for(const command of ['activity_presentation_enable','activity_presentation_disable']){
        await mustReject(invoke(command,{projectId:'other',tabId:'other',witness:'a'.repeat(32),controlRef:'c1'}),
          'Child acquired main-only action request.');
      }
      const expected=['true','false','false'],markers=['presentation-child-true-with-overlay','presentation-child-false-with-overlay','presentation-child-idempotent-false-with-overlay'];
      const arrivals=new Set();let finished=0,failed=false;
      window.addEventListener('dkds:ai-operation',event=>{
        if(event.detail?.id!=='data-center.selection.multi')return;
        if(event.detail.phase==='target')arrivals.add(event.detail.operationId);
        if(event.detail.phase==='done'){
          const css=node=>node?.getBoundingClientRect().width>0&&getComputedStyle(node).visibility==='visible';
          const visual=arrivals.delete(event.detail.operationId)&&css(document.querySelector('.dkds-ai-trail'))&&css(document.querySelector('.dkds-ai-status'))&&
            !document.querySelector('.dkds-ai-point')?.hidden;
          if(!visual||finished>=expected.length||button()?.getAttribute('aria-pressed')!==expected[finished]){failed=true;return;}
          channel.postMessage({type:markers[finished++]});
        }
      });
      channel.postMessage({type:'presentation-child-ready'});
      await waitFor('Data Center receives exact visible selection modes',()=>finished===expected.length||failed,45000);
      if(failed)throw Error('Actual child overlay/target arrival or selection state absent.');
      await waitFor('fixture child close',()=>events.has('presentation-close'));
      document.querySelector('#pluginWindowCloseBtn').click();
      return;
    }
    presentationFixtureStage='main-attested';
    const standard=globalThis.__dkdsStandardPresentationFixture===true;
    if(standard?(location.href!=='http://tauri.localhost/src/index.html'||window.__DKDSStandardPresentationMount!==true||
       typeof window.__DKDSNativeIntakeRead==='function'||typeof window.__DKDSNativeProjectScope==='function'):
       location.href!=='http://tauri.localhost/src/index.html?dkdsNativeOwner=1')
       throw Error('Expected exact native-attested owner mode without unintended LAN intake.');
    const kernel=await waitFor('actual presentation owner',()=>window.DKDSTauriActivityHost?.experimentalEnabled&&document.querySelector('#dataCenterSystemBtn')&&window.DKDSKernel);
    // Exercise the same Core authorization and argument validation as MCP,
    // not the local-view bypass, for every attempted semantic action.
    const call=(id,args)=>kernel.call(id,args,{source:id==='ui.action.invoke'?'mcp':'view'});
    const list=()=>call('data.artifacts.list',{kind:'data.table'});
    const prior=JSON.stringify(await list());
    presentationFixtureStage='main-acl';
    await mustReject(invoke('activity_presentation_take'),'Main acquired child-only action take.');
    await mustReject(invoke('activity_presentation_reply',{ticket:'a'.repeat(32),phase:'prepared',ok:true}),'Main acquired child-only phase receipt.');
    presentationFixtureStage='child-admitted';
    document.querySelector('#dataCenterSystemBtn').click();
    await waitFor('owned Data Center child admitted',()=>events.has('presentation-child-ready'));
    presentationFixtureStage='focus';
    const focus=await invoke('top_fixture_report',{passed:false,message:'',focusRole:'data-center'});
    if(!focus?.foreground||!focus?.documentFocus)throw Error('Owned native focus was not established.');
    presentationFixtureStage='observe';
    // Even in the normal Standard route, guessing a known action and child
    // reference cannot authorize it before the native-scoped observation.
    const guessed=await call('ui.action.invoke',{id:'data-center.selection.multi',itemId:'enable',
      activityId:'data-center',windowId:'renderer-tauri-read-only-observation',controlRef:'c1'});
    if(guessed?.ok===true)throw Error('Presentation action executed without a fresh observation.');
    const observe=async()=>{
      for(let i=0;i<8;i++){
        const row=await call('ui.controls.tree',{renderer:'focused',semantic:'data-center.selection.multi',limit:2});
        if(row.nodes?.[0]?.invoke)return row;
        await pause(140);
      }
      throw Error('Native owner did not negotiate the allowed selection modes.');
    };
    const observed=await observe(),row=observed.nodes[0],desc=row.invoke;
    if(JSON.stringify(desc.items.map(item=>item.id))!==JSON.stringify(['enable','disable']))
      throw Error('Unexpected native selection item registry.');
    if(observed.presentationLease||row.state?.pressed!=='false'&&row.state?.pressed!==false)
      throw Error('Private lease exposed or observation unexpectedly changed Data Center state.');
    const action={id:desc.id,itemId:'enable',activityId:desc.activityId,windowId:desc.windowId,controlRef:desc.controlRef};
    const invalid=await call('ui.action.invoke',{...action,itemId:'toggle'});
    if(invalid?.ok===true)throw Error('Unregistered item executed.');
    presentationFixtureStage='invoke';
    const result=await call('ui.action.invoke',action);
    if(result?.ok!==true||result.result?.enabled!==true)throw Error('Real sealed Data Center action failed: '+String(result?.code));
    presentationFixtureStage='receipt';
    await waitFor('visible pressed state receipt',()=>events.has('presentation-child-true-with-overlay'));
    presentationFixtureStage='replay';
    const replay=await call('ui.action.invoke',action);
    if(replay?.ok===true)throw Error('Single-use observation replay succeeded.');
    if((await call('ui.action.invoke',{...action,itemId:'disable'}))?.ok===true)
      throw Error('Consumed enable observation authorized disable.');
    for(const [phase,marker,pressed] of [
      ['disable','presentation-child-false-with-overlay',true],
      ['idempotent-disable','presentation-child-idempotent-false-with-overlay',false]
    ]){
      presentationFixtureStage=phase;
      const fresh=await observe(),control=fresh.nodes[0],target=control.invoke;
      if(fresh.presentationLease||String(control.state?.pressed)!==String(pressed))
        throw Error('Wrong observed multi-select state before disable.');
      const request={id:target.id,itemId:'disable',activityId:target.activityId,windowId:target.windowId,controlRef:target.controlRef};
      const disabled=await call('ui.action.invoke',request);
      if(disabled?.ok!==true||disabled.result?.enabled!==false)throw Error('Real sealed disable failed: '+String(disabled?.code));
      presentationFixtureStage=phase+'-receipt';
      await waitFor('visible disabled state receipt',()=>events.has(marker));
      if((await call('ui.action.invoke',request))?.ok===true)throw Error('Disable observation replay succeeded.');
    }
    presentationFixtureStage='artifacts';
    if(JSON.stringify(await list())!==prior)throw Error('Presentation action altered project data.');
    presentationFixtureStage='close';
    channel.postMessage({type:'presentation-close'});
    await waitFor('close focused Data Center child',()=>!window.DKDSTauriActivityHost.hasSessions());
    await invoke('top_fixture_report',{passed:true,message:'PASS native sealed Data Center actions: exact observed target, actual visible arrival, enable/disable idempotent commit, no artifact mutation, role and replay refused.'});
  }
  async function testFocusedTopObservation(){
    const dc='data-center', known='data-center.selection.multi', pulse=activity;
    const query=selector=>document.querySelector(selector);
    if(!main){
      const child=await waitFor('observation child ready',()=>{
        const info=window.DKDSPluginWindowDiagnostics?.snapshot?.();
        return document.body?.dataset.dkdsNativeTopReady==='true'&&info?.activityOpened&&info.activeActivityId;
      });
      if(![dc,pulse].includes(child))throw Error('Unexpected observation fixture child');
      if(await window.DKDSTauriActivityHost.observationEligible!==true)throw Error('Bundled Ready child not admitted');
      await mustReject(invoke('activity_controls_inspect',{projectId:'scratch',tabId:'scratch',args:{limit:2}}),
        'Dedicated child received main-only inspect permission');
      if(child===dc){
        const control=await waitFor('Data Center real multi-select button',()=>query('#dcMultiSelectBtn'));
        if(control.getAttribute('aria-pressed')!=='false')throw Error('Unexpected multi-select baseline');
        // An admitted reload destroys this closure, so only the original
        // document can report that its exact DOM node survived.
        channel.postMessage({type:'observation-ready-'+child});
        await waitFor('request actual child reload',()=>events.has('observation-reload'),55000);
        window.location.reload();
        await pause(850);
        if(!control.isConnected||control!==query('#dcMultiSelectBtn')||control.getAttribute('aria-pressed')!=='false'){
          throw Error('Reload replaced the original control or observation changed its state');
        }
        channel.postMessage({type:'observation-reload-blocked'});
      }else channel.postMessage({type:'observation-ready-'+child});
      await waitFor('close observed child',()=>events.has('observation-close-'+child),55000);
      if(child===dc&&query('#dcMultiSelectBtn')?.getAttribute('aria-pressed')!=='false'){
        throw Error('Observation invoked the data-centre action');
      }
      query('#pluginWindowCloseBtn').click();
      return;
    }
    const host=window.DKDSTauriActivityHost;
    const kernel=await waitFor('observation owner ready',()=>host?.experimentalEnabled&&
      query('#projectTabs .project-tab.selected')&&window.DKDSPlugins?.activities?.list?.().some(row=>row.id===dc)&&window.DKDSKernel);
    const call=(id,args={})=>kernel.call(id,args,{source:'view'});
    const tab=()=>query('#projectTabs .project-tab.selected')?.dataset.tabId;
    const inspect=semantic=>call('ui.controls.tree',{renderer:'focused',semantic,limit:2,includeOffscreen:true});
    const focusProof=async role=>{
      const status=await invoke('top_fixture_report',{passed:false,message:'',focusRole:role});
      if(!status?.foreground||!status?.documentFocus)throw Error('Native focus witness did not complete for '+role);
    };
    async function actual(label,read,accept){
      let last;
      for(let i=0;i<8;i++){
        if(events.has('failed'))throw Error(String(events.get('failed')));
        last=await read();
        if(accept(last))return last;
        await pause(170);
      }
      throw Error(label+' missing; state='+String(last?.state||last?.selection)+' reason='+String(last?.reason||'none')+
        ' frame='+String(last?.frame?.activity||last?.frame?.kind||'none')+' nodes='+String(last?.nodes?.length||0));
    }
    const observed=(r,owner,key,names)=>r?.selection==='focused'&&r.frame?.id==='renderer-tauri-read-only-observation'&&
      r.frame.kind==='plugin-window'&&r.frame.activity===owner&&r.nodes?.length===1&&r.nodes[0].role==='button'&&
      /^c[1-9][0-9]{0,11}$/.test(r.nodes[0].ref)&&r.nodes[0].semantic?.staticControl===key&&names.includes(r.nodes[0].name);
    const readDataCenter=()=>actual('Focused Data Center semantic',()=>inspect(known),
      r=>observed(r,dc,known,['多选','Multi-select']));
    const unavailable=(r,reason)=>r?.selection==='focused'&&r.state==='unavailable'&&r.reason===reason&&r.frame===null&&r.nodes?.length===0;
    const checkReadOnly=r=>{
      if(Object.hasOwn(r,'presentationLease'))throw Error('Private presentation lease escaped');
      for(const n of [...r.nodes,...(r.ancestors||[])]){
        for(const field of ['windowId','controlRef','value','itemId'])if(Object.hasOwn(n,field))
          throw Error('Read-only observation returned '+field);
        for(const field of Object.keys(n.semantic||{}))if(field!=='staticControl')throw Error('Non-static semantic field escaped');
        // The production owner may now advertise exactly the sealed, idempotent
        // Data Center modes; this observation test must never invoke them.
        if(Object.hasOwn(n,'invoke')){
          const a=n.invoke;
          const exact=r.frame?.activity===dc&&r.nodes.includes(n)&&n.semantic?.staticControl===known&&n.role==='button'&&
            a?.tool==='ui.action.invoke'&&a.id===known&&a.activityId===dc&&a.windowId===r.frame.id&&a.controlRef===n.ref&&
            JSON.stringify(a.items?.map(row=>row.id))===JSON.stringify(['enable','disable'])&&
            Object.keys(a).sort().join(',')==='activityId,controlRef,id,items,tool,windowId'&&
            a.items.every(row=>Object.keys(row).sort().join(',')==='id,label');
          if(!exact)throw Error('Observation advertised a non-sealed action');
        }
      }
    };
    await mustReject(invoke('activity_controls_take'),'Main received child-only take permission');
    await mustReject(invoke('activity_controls_reply',{ticket:'not-a-live-ticket',snapshot:{}}),'Main received child-only reply permission');
    const owner=tab();
    const openDc=()=>query('#dataCenterSystemBtn').click();
    openDc();
    await waitFor('first TOP Ready',()=>events.has('observation-ready-'+dc)&&host.hasTab(owner));
    await focusProof(dc);
    const first=await readDataCenter();
    checkReadOnly(first);
    // Independent sibling on the other scratch tab. The fixture only drives
    // an ordinary, verified native click on each actual owned neutral caption.
    await call('project.new',{title:'TOP observation sibling'});
    const sibling=tab();
    if(!sibling||sibling===owner)throw Error('Second project scope did not become active');
    if(await window.DKDSPlugins.activities.set(pulse)!=='window')throw Error('Second TOP did not open');
    await waitFor('sibling TOP Ready',()=>events.has('observation-ready-'+pulse)&&host.hasTab(sibling));
    await focusProof(pulse);
    const second=await actual('Focused sibling semantic',()=>inspect('window.close'),
      r=>observed(r,pulse,'window.close',['关闭窗口','Close window']));
    checkReadOnly(second);
    for(const [key,role,names] of [
      ['pulse-sampler.analysis.extract','button',['提取稳态电流','Extract steady current']],
      ['pulse-sampler.analysis.source','combobox',['工程数据','Project data']]
    ]){
      const r=await actual('Focused Pulse Sampler '+key,()=>inspect(key),
        r=>r?.selection==='focused'&&r.frame?.activity===pulse&&r.nodes?.length===1&&
          r.nodes[0].role===role&&r.nodes[0].semantic?.staticControl===key&&names.includes(r.nodes[0].name));
      checkReadOnly(r);
    }
    await actual('No Data Center semantic on sibling',()=>inspect(known),
      r=>unavailable(r,'unknown-static-semantic-filter'));
    await call('project.switch',{id:owner});
    await actual('Focused sibling refused outside its project scope',()=>inspect('window.close'),
      r=>unavailable(r,'focused-window-not-bundled-or-project-changed'));
    // Await the established activity-open promise before looking at native
    // z-order; HTMLElement.click() would discard the reuse acknowledgement.
    if(await window.DKDSPlugins.activities.set(dc)!=='window')throw Error('Data Center reuse did not acknowledge a native window');
    await focusProof(dc);
    const focusedAgain=await readDataCenter();
    if(focusedAgain.nodes[0].ref!==first.nodes[0].ref)throw Error('Window reuse replaced the observed data-centre node');
    channel.postMessage({type:'observation-reload'});
    await waitFor('reload attempt left admitted child document alive',()=>events.has('observation-reload-blocked'));
    const afterReload=await readDataCenter();
    if(afterReload.nodes[0].ref!==first.nodes[0].ref)throw Error('Blocked reload replaced the observed node');
    channel.postMessage({type:'observation-close-'+dc});
    await waitFor('original TOP destroyed, sibling still owned',()=>!host.hasTab(owner)&&host.hasTab(sibling));
    await call('project.switch',{id:sibling});
    if(await window.DKDSPlugins.activities.set(pulse)!=='window')throw Error('Sibling did not regain native focus');
    await focusProof(pulse);
    await actual('Sibling observed after original close',()=>inspect('window.close'),
      r=>observed(r,pulse,'window.close',['关闭窗口','Close window']));
    channel.postMessage({type:'observation-close-'+pulse});
    await waitFor('all observation children destroyed',()=>!host.hasSessions());
    await focusProof('main');
    await actual('Normal focused main after child destruction',()=>inspect(known),
      r=>r?.selection==='current'&&r.frame?.kind!=='plugin-window'&&r.nodes?.length===0);
    await invoke('top_fixture_report',{passed:true,message:'PASS native focused TOP observation: owned focus, static semantics, read-only, sibling scope isolation, blocked reload, destruction and main fallback.'});
  }

  const field=()=>[...document.querySelectorAll('label')].find(el=>el.textContent?.trim()==='脉冲电压上限')?.control;
  try{
    if(globalThis.__dkdsNativeZipQaPhase==='top-presentation'){await testFocusedTopPresentation();return;}
    if(globalThis.__dkdsNativeZipQaPhase==='top-observation'){
      await testFocusedTopObservation();
      return;
    }
    if(globalThis.__dkdsNativeZipQaPhase==='data-center-top'){
      dcTrace(main?'main-entry':'child-entry');
      if(main)await waitFor('Data Center owner project ready',()=>window.DKDSKernel&&
        window.DKDSTauriActivityHost?.experimentalEnabled&&document.querySelector('#projectTabs .project-tab.selected')&&
        window.DKDSPlugins?.activities?.list?.().some(row=>row.id==='data-center'));
      if(!main){
        const active=await waitFor('native TOP activity identification',()=>{
          if(document.body?.dataset.dkdsPluginStartup==='error')throw Error(document.querySelector('#pluginWindowErrorText')?.textContent);
          const info=window.DKDSPluginWindowDiagnostics?.snapshot?.();
          return document.body?.dataset.dkdsNativeTopReady==='true'&&info?.activityOpened&&info.activeActivityId;
        });
        if(active===activity){
          if(voltage()!==5.5)throw Error('Pulse TOP opened with wrong owning tab baseline: '+String(voltage()));
          await waitFor('second TOP parameter editor',()=>{
            if(field())return field();
            document.querySelector('button[aria-label="参数"]')?.click();
            return field();
          });
          field().value='7.25';field().dispatchEvent(new Event('change',{bubbles:true}));
          await waitFor('second TOP pre-close draft state',()=>voltage()===7.25);
          channel.postMessage({type:'multi-pulse-edited'});
          await waitFor('first window finished its own handback',()=>events.has('multi-pulse-close'));
          if(voltage()!==7.25)throw Error('Second TOP lost its draft after its sibling closed');
          dcTrace('close-pulse:before');document.querySelector('#pluginWindowCloseBtn').click();dcTrace('close-pulse:after');
          return;
        }
      }
      await testDataCenterTop(main);
      if(main){dcTrace('final-report');await invoke('top_fixture_report',{passed:true,message:'PASS native Data Center TOP: live owner append, preserved local draft, original tab handback and fresh reopen.\nPASS native DKDS multi-TOP: two simultaneous workspaces, reuse, independent draft handback and close.'});}
      return;
    }
    if(main){
      await waitFor('main project ready',()=>document.querySelector('#projectTabs .project-tab') &&
        window.DKDSTauriActivityHost?.experimentalEnabled &&
        window.DKDSPlugins?.activities?.list?.().some(row=>row.id===activity));
      const phase=globalThis.__dkdsNativeZipQaPhase;
      if(['mcp-peer-scope-provider','mcp-peer-scope-receiver','mcp-peer-context-provider','mcp-peer-context-receiver','mcp-peer-run-provider','mcp-peer-run-receiver','mcp-peer-run-renderer-provider','mcp-peer-run-renderer-receiver'].includes(phase)){
        const context=phase.startsWith('mcp-peer-context-'),run=phase.startsWith('mcp-peer-run-'),renderer=phase.startsWith('mcp-peer-run-renderer-');
        const provider=phase.endsWith('provider'),cmd=request=>invoke('paired_peer',{request}),probe=name=>invoke('mcp_fixture_probe',{probe:name});
        let connected=false,rendererFixture=null;
        pairedFixtureStage='scoped-readiness';
        let initial=null;
        for(let i=0;i<50;i++){try{initial=await cmd({action:'status'});break;}catch(e){if(String(e?.message||e)!=='正在处理配对设置。')throw e;await pause(100);}}
        if(!initial?.supported||initial.initialized||initial.running||initial.peers.length)throw Error('Expected fresh independent hosted peer');
        const mcp=await cmd({action:'mcp_status'});
        if(!mcp.supported||mcp.serving||mcp.client||(await window.DKDSConnectivity.mcp.status()).running)throw Error('Candidate unexpectedly active');
        const cap=window.DKDSCapabilities,id=context?'dkts.paired-test-context':'dkts.paired-status';
        if(cap.get(id))throw Error('Real instrument provider unexpected');
        if(context||run){
          await waitFor('exact native current project scope',()=>window.__DKDSNativeProjectScope?.()?.mount>0);
          if(context&&!mcp.contextSupported)throw Error('Current-test candidate not compiled');
          if(run&&!mcp.runControlSupported)throw Error('Synthetic run-control fixture not compiled');
        }
        // The third-purpose hosted fixture is exclusively the native synthetic
        // actor; never manufacture a renderer plugin/device capability for it.
        if(!run)cap.register('com.dkts.keithley-4200',id,{version:'0.0.1',remote:false,methods:{snapshot:()=>context?({
          schema:1,connection:connected?'connected':'disconnected',selectedTestKind:connected?'pmu-smu-corun':'dc',
          activeRun:connected?{state:'running',kind:'test',rows:7,points:13}:null,shutdownUnknown:false
        }):({connected})}});
        try{
          if(renderer&&provider){
            pairedFixtureStage='private-actual-runtime';
            const module=await import(new URL('paired-run-renderer-fixture.js',document.baseURI).href);
            rendererFixture=await module.startFixture(invoke);
          }
          pairedFixtureStage='scoped-own-card';const own=await cmd({action:'initialize'});if(!own.initialized||!own.ownCard)throw Error('No synthetic public card');
          // Open the ordinary settings page before exchange. The fixture only
          // provides public synthetic card text; the actual Pair button and
          // each native consent are exercised with real owned-window input.
          pairedFixtureStage='scoped-open-ui';
          const menu=document.getElementById('manageMenu');
          const leaf=await waitFor('MCP settings command',()=>[...menu.querySelectorAll('button')].find(b=>b.textContent.trim()==='AI Agent / MCP…'));
          document.getElementById('manageMenuBtn').click();leaf.click();
          const start=await waitFor('paired MCP controls',()=>{
            const b=document.getElementById(provider?'dkaiPeerMcpStart':'dkaiPeerMcpConnect');
            return document.querySelector('#dkaiPeerMcpPanel:not(.hidden)')&&b;
          });
          const get=id=>document.getElementById('dkaiPeer'+id);
          await waitFor('real Pair control',()=>get('Pair')&&!get('Pair').disabled);
          await probe('peer-scope-own-card');
          let remote=null;
          const until=Date.now()+120000;
          while(Date.now()<until){remote=await probe('peer-scope-other-card');if(remote)break;await pause(150);}
          if(!remote||remote.peer===own.peers?.[0]?.id||remote.card===own.ownCard)throw Error('Different fixture identity required');
          pairedFixtureStage='scoped-pair-ui';get('Card').value=remote.card;get('Card').dispatchEvent(new Event('input',{bubbles:true}));
          await probe('peer-scope-pair-ready');
          // Do not contend for the native pairing lock while a real modal
          // owns it. A fixture timing marker never grants or infers approval.
          const dialogUntil=Date.now()+90000;let ended=false;
          while(Date.now()<dialogUntil){if(await probe('peer-scope-pair-finished')){ended=true;break;}await pause(150);}
          if(!ended)throw Error('Native Pair dialog did not finish');
          let paired=null;const pairUntil=Date.now()+10000;
          while(Date.now()<pairUntil){
            try{const current=await cmd({action:'status'});if(current.peers.length) {paired=current;break;}}
            catch(e){if(String(e?.message||e)!=='正在处理配对设置。')throw e;}
            await pause(200);
          }
          if(!paired||paired.peers.length!==1||paired.peers[0].id!==remote.peer||paired.peers[0].fingerprint!==remote.fingerprint)throw Error('Real Pair button and native identity approval were not completed');
          if((await cmd({action:'mcp_status'})).client||(await cmd({action:'mcp_status'})).serving)throw Error('Pair auto-granted scope');
          get('Target').value='127.0.0.1';get('Target').dispatchEvent(new Event('input',{bubbles:true}));
          get('McpPort').value=String(await probe('peer-scope-port'));get('McpPort').dispatchEvent(new Event('input',{bubbles:true}));
          if(context||run){
            const value=run?'selected-routine':'current-test';
            const purpose=get('McpPurpose');if(!purpose||!Array.from(purpose.options).some(x=>x.value===value))throw Error('Scoped purpose is unavailable');
            purpose.value=value;purpose.dispatchEvent(new Event('change',{bubbles:true}));
            await waitFor('exact scoped settings button',()=>start.textContent.trim()===(run?(provider?'开放选定流程 MCP':'连接选定流程 MCP'):(provider?'开放当前测试 MCP':'连接当前测试 MCP')));
          }
          // The existing peer and interface selectors auto-select the single
          // explicit local fixture choices; don't fabricate a selection.
          await waitFor('specific peer selected',()=>get('Device').value==='0'&&get('Interface').value==='0'&&!start.disabled);
          start.scrollIntoView({block:'center'});await pause(250);
          await probe('peer-scope-ready');pairedFixtureStage='scoped-native-ui-and-transport';
          const finish=Date.now()+180000;
          let done=false,switched=false;
          while(Date.now()<finish){
            if(provider&&!run)connected=await probe('peer-scope-switch');
            if((context||run)&&provider&&!switched&&await probe('peer-scope-project-switch')){
              pairedFixtureStage='context-owner-switch';
              const prior=window.__DKDSNativeProjectScope?.();if(!prior?.tabId)throw Error('No original attested project owner');
              const tabButton=document.querySelector('#newProjectTabBtn');if(!tabButton||tabButton.disabled)throw Error('No new project control');
              tabButton.click();
              await waitFor('changed native owner scope',()=>{const next=window.__DKDSNativeProjectScope?.();return next?.tabId&&next.tabId!==prior.tabId&&next.mount!==prior.mount;});
              switched=true;await probe('peer-scope-project-switched');
              pairedFixtureStage='context-owner-revoked';
            }
            if(await probe('peer-scope-finish')){done=true;break;}
            await pause(200);
          }
          if(!done)throw Error('Hosted UI/transport proof timed out');
          if((context||run)&&provider&&!switched)throw Error('Fixture did not actually switch current project owner');
          const stop=await cmd({action:'mcp_status'});if(stop.serving||stop.client)throw Error('Purpose sessions not stopped');
          if(run){
            const idleUntil=Date.now()+(phase.startsWith('mcp-peer-run-renderer-')?30000:12000);let idle=false;
            while(Date.now()<idleUntil){if(await probe('peer-scope-idle')){idle=true;break;}await pause(150);}
            if(!idle)throw Error('Synthetic run or peer listener did not fully retire');
          }
          if(rendererFixture){await rendererFixture.finish();rendererFixture=null;}
        }finally{if(rendererFixture)await rendererFixture.dispose().catch(()=>{});if(!run)cap.unregister(id);}
        await invoke('top_fixture_report',{passed:true,message:'PASS native paired '+(renderer?'run-renderer':run?'run-control':context?'context':'scope')+' '+(provider?'provider':'receiver')+': explicit independent purposes, UI controls and stopped fixture.'});return;
      }
      if(phase==='mcp-peer-product'||phase==='mcp-peer-product-reopen'){
 pairedFixtureStage='mcp-status';const mcp=await window.DKDSConnectivity.mcp.status();if(mcp.running)throw Error('Paired product fixture must not start bearer listener');
 const cmd=request=>invoke('paired_peer',{request}),probe=name=>invoke('mcp_fixture_probe',{probe:name});
 // The real settings page refreshes paired status asynchronously on mount;
 // an initialized DPAPI store can still hold its serial read lock on reopen.
 // Retry only the harmless status call on that exact native contention error.
 // Do not retry actions that could pair, start, or persist anything.
 async function readInitialPairedStatus(){
  for(let attempt=0;attempt<30;attempt++){
   try{return await cmd({action:'status'});}
   catch(error){
    if(String(error?.message||error)!=='正在处理配对设置。'||attempt===29)throw error;
    await pause(100);
   }
  }
  throw Error('Paired status readiness exhausted');
 }
 pairedFixtureStage='native-status';const initial=await readInitialPairedStatus();if(!initial.supported||initial.running)throw Error('Optional product feature unavailable or auto-started');
 if(phase==='mcp-peer-product-reopen'){
  if(!initial.initialized||initial.revision!==2||initial.peers.length!==0)throw Error('Durable revocation did not persist');
  await invoke('top_fixture_report',{passed:true,message:'PASS native paired product: revoked trust persisted and listener stayed off after restart.'});return;
 }
 if(initial.initialized||initial.revision!==0||initial.peers.length!==0)throw Error('Expected untouched private fixture store');
 pairedFixtureStage='register-witness';const cap=window.DKDSCapabilities,id='dkts.paired-status';if(cap.get(id))throw Error('Unexpected real status provider in synthetic DKDS fixture');
 cap.register('com.dkts.keithley-4200',id,{version:'0.0.1',remote:false,methods:{snapshot:()=>({connected:true})}});
 try{
  pairedFixtureStage='initialize';const own=await cmd({action:'initialize'});if(!own.initialized||own.running||!own.ownCard)throw Error('Initialize changed listener');
  pairedFixtureStage='fixture-card';const remote=await probe('peer-product-card'),pair={action:'pair',card:remote.card};
  pairedFixtureStage='pair-cancel';const cancelled=await cmd(pair);if(cancelled.revision!==0||cancelled.peers.length!==0)throw Error('Pair Cancel persisted trust');await pause(400);
  pairedFixtureStage='pair-approve';const paired=await cmd(pair);if(paired.revision!==1||paired.peers.length!==1||paired.peers[0].id!==remote.peer||paired.peers[0].fingerprint!==remote.fingerprint)throw Error('Pair OK exact fingerprint mismatch');await pause(400);
  pairedFixtureStage='repeat-pair';const repeat=await cmd(pair);if(repeat.revision!==1||repeat.peers.length!==1)throw Error('Same device re-pair changed record');
  const start={action:'start',peer:remote.peer,fingerprint:remote.fingerprint,revision:1,index:0,address:'127.0.0.1',port:remote.port};
  pairedFixtureStage='start-cancel';const none=await cmd(start);if(none.running||await probe('peer-product-closed')!==true)throw Error('Start Cancel opened listener');await pause(400);
  pairedFixtureStage='start-approve';const active=await cmd(start);if(!active.running||active.address!=='127.0.0.1:'+remote.port)throw Error('Start OK did not bind exact loopback');
  const sameActive=await cmd(start);if(!sameActive.running||sameActive.address!==active.address)throw Error('Repeated active Start differed');
  pairedFixtureStage='tls-read';const read=await probe('peer-product-read');if(JSON.stringify(read.version)!=='[0,0,1]'||read.connected!==true)throw Error('Actual TLS status roundtrip failed');
  if((await cmd({action:'stop'})).running||await probe('peer-product-closed')!==true)throw Error('Stop did not close listener');
  const sameStopped=await cmd(start);if(!sameStopped.running||sameStopped.address!==active.address)throw Error('Explicit same stopped route did not reuse approval');
  if((await cmd({action:'stop'})).running||await probe('peer-product-closed')!==true)throw Error('Repeated stop ineffective');await pause(400);
  pairedFixtureStage='changed-port';const changed=await cmd({...start,port:remote.otherPort});if(changed.running||await probe('peer-product-closed')!==true)throw Error('Changed port Cancel opened listener');await pause(400);
  if(!(await cmd(start)).running)throw Error('Previously approved exact route no longer reusable');
  pairedFixtureStage='revoke';const revoked=await cmd({action:'revoke',peer:remote.peer,fingerprint:remote.fingerprint,revision:1});if(revoked.running||revoked.revision!==2||revoked.peers.length!==0||await probe('peer-product-closed')!==true)throw Error('Revoke did not close and persist trust');
 }finally{cap.unregister(id);}
 await invoke('top_fixture_report',{passed:true,message:'PASS native paired product: actual Pair Cancel/OK, Start Cancel/OK, same-route no repeated dialog, changed-port dialog, real pinned TLS status, Stop and revoke.'});return;
}
      if(phase==='startup-profile'){
        let sample;
        for(let i=0;i<30;i++){
          sample=await invoke('main_window_chrome',{action:'state'});
          if(Number.isFinite(sample.workspaceMs))break;
          await pause(100);
        }
        const {documentMs,firstShownMs,workspaceMs,decorated}=sample;
        if(decorated!==false||![documentMs,firstShownMs,workspaceMs].every(Number.isSafeInteger)||
          documentMs<0||firstShownMs<documentMs||workspaceMs<firstShownMs)
          throw Error('Missing or out-of-order native startup milestones');
        await invoke('top_fixture_report',{passed:true,message:'DKDS_STARTUP '+JSON.stringify({documentMs,firstShownMs,workspaceMs})});
        return;
      }
      if(phase==='status-profile-apply'||phase==='status-profile-reopen'){
        await window.DKDSPlugins.ensureReady({reason:'native-status-profile-parity'});
        const reopened=phase==='status-profile-reopen';
        await testTableRowsPreference(reopened);
        await testStatusProfile(reopened);
        await invoke('top_fixture_report',{passed:true,message:reopened?
          'PASS native status preferences: imported preference persisted across process restart. Table spacing transfer persisted.' :
          'PASS native status preferences: shared-format fixture rejected wrong schema, Cancel preserved state and Apply saved. Table spacing transfer rejected extras and stayed draft until Apply.'});
        return;
      }
      if(phase==='project-compat'){
        const find=window.DKDSPlugins?.external?.algorithmCatalog;
        if(typeof find!=='function')throw Error('Native algorithm package catalog unavailable');
        const peak=await find('peak-metrics/baseline-fwhm-v1@1.0.0');
        const ter=await find({category:'ter-analysis',algorithmId:'ter.high-low-ratio',algorithmVersion:'1.0.0'});
        const missing=await find('peak-metrics/baseline-fwhm-v1@9.9.9');
        if(!peak.candidates?.some(row=>row.ready&&row.source==='builtin'&&row.pluginId==='builtin.resonance-detector-robust')||
           !ter.candidates?.some(row=>row.ready&&row.source==='builtin'&&row.pluginId==='builtin.standard-transport-algorithms')||
           missing.count!==0)throw Error('Native algorithm catalog differs from exact version/dependency contract');
        await window.DKDSPlugins.ensureReady({reason:'native-diagnostics-parity'});
        await window.DKDSOptionalRuntime.ensureAutomationRuntime();
        const cases=window.DKDSAutomationSmokeCases;
        const resonance=await cases.scientificAlgorithmRegistrySmoke();
        const transport=await cases.scientificTransportAlgorithmProvidersSmoke();
        if(!(resonance.peakCount>0)||!(resonance.fwhm>0)||transport.terShape[0]!==2)throw Error('Native diagnostic algorithms did not return expected completed results.');
        await testProjectCompat();
        await invoke('top_fixture_report',{passed:true,message:'Native WebView2 project migration: opened old project, replayed one sample, saved new copy and reopened through the original UI. PASS native algorithm catalog: bundled peak and TER exact versions; missing version rejected. PASS native async scientific diagnostics: resonance peaks/FWHM and TER matrix checks completed.'});
        return;
      }
      if(phase==='install'){
        const lan=window.DKDSTauriLanWebHost;
        const lanPanel=document.querySelector('#lanWebPanel');
        if(lanPanel?.classList.contains('hidden'))document.querySelector('#lanWebBtn')?.click();
        await waitFor('existing LAN UI in Tauri',()=>lanPanel&&!lanPanel.classList.contains('hidden')&&lanPanel.getBoundingClientRect().width>100&&document.querySelector('#lanWebBindAddress')?.options.length);
        document.querySelector('#lanWebMinimizeBtn')?.click();
        const initial=await lan?.lanWebGetStatus();
        if(!initial||initial.running||!initial.interfaces?.includes('127.0.0.1'))throw Error('Native LAN service must default to off.');
        await mustReject(lan.lanWebSetSettings({enabled:true,noKey:false,port:45911,address:'0.0.0.0'}),'Native LAN allowed a wildcard bind.');
        const local=await lan.lanWebSetSettings({enabled:true,noKey:false,port:45911,address:'127.0.0.1'});
        if(!local.running||local.urls?.[0]!=='http://127.0.0.1:45911/'||!/^\d{4}$/.test(local.key))throw Error('Native LAN did not start on the selected address.');
        try{
          const qr=await lan.lanWebMakeQr({text:local.urls[0]+'?key='+local.key});
          if(!qr.startsWith('data:image/png'))throw Error('Native LAN QR renderer did not generate an image.');
          if((await lan.lanWebRegenerateKey()).key===local.key)throw Error('Native LAN pairing Key did not rotate.');
        }finally{
          if((await lan.lanWebStop()).running)throw Error('Native LAN service failed to stop.');
        }
        globalThis.__dkdsNativeLanProof=' Native LAN browser service: selected bind, QR, rotation and stop passed.';
        const chrome=await waitFor('original custom chrome visible',()=>{
          const bar=document.querySelector('#windowCommandbar');
          return bar?.classList.contains('hidden')===false ? bar : null;
        });
        if(!chrome)throw Error('the original command bar is missing');
        const snapshot=await invoke('main_window_chrome',{action:'state'});
        if(snapshot.decorated!==false||snapshot.maximized!==false)throw Error('initial native custom chrome state mismatch');
        let timing;
        await waitFor('startup UI ready',()=>window.DKDSKernel&&selectReady());
        function selectReady(){return !!document.querySelector('#projectTabs .project-tab.selected');}
        for(let i=0;i<20;i++){
          timing=await invoke('main_window_chrome',{action:'state'});
          if(Number.isFinite(timing.workspaceMs))break;
          await pause(100);
        }
        if(!Number.isFinite(timing.firstShownMs)||!Number.isFinite(timing.workspaceMs)||timing.firstShownMs>timing.workspaceMs)
          throw Error('startup timings do not show a custom first frame before workspace readiness');
        const capture=window.DKDSIO?.capture,cap=capture?.support?.();
        if(!cap||cap.screenshot||cap.recording)throw Error('own-window screenshot or recording support missing');
        const one=await capture.screenshot({prefix:'QA-窗口'});
        if(!one?.path?.endsWith('.png'))throw Error('WebView2 did not produce a PNG screenshot');
        await mustReject(invoke('capture_screenshot',{name:'QA-invalid.png',directoryId:'invalid-folder-grant'}),'screenshot accepted an unapproved directory');
        const again=await invoke('capture_screenshot',{name:one.path.split(/[\\/]/).pop()});
        if(!again?.path||again.path===one.path)throw Error('screenshot overwrote existing PNG');
        // Tee only synthetic CI recording bytes for native playback.
        const RealRecorder=window.MediaRecorder,clipParts=[];
        let clipBytes=0,recording;
        window.MediaRecorder=class extends RealRecorder{
          constructor(...args){
            super(...args);
            this.addEventListener('dataavailable',({data})=>{
              clipBytes+=data.size;
              if(clipBytes<=16*1024*1024&&data.size)clipParts.push(data);
            });
          }
        };
        try{
          if(!await capture.startRecording(null,{frameRate:8,videoBitsPerSecond:2000000}))throw Error('native own-window recording did not start');
          await pause(30500);
          if((capture.recording()?.elapsedMs||0)<30000)throw Error('native long recording stopped before 30 seconds');
          if(!capture.pauseRecording()||capture.recording()?.state!=='paused')throw Error('recording pause failed');
          await pause(150);
          if(!capture.resumeRecording()||capture.recording()?.state!=='recording')throw Error('recording resume failed');
          await pause(750);
          recording=await capture.stopRecording();
        }finally{window.MediaRecorder=RealRecorder;}
        if(!clipParts.length||clipBytes>16*1024*1024)throw Error('Windows playback test could not collect video');
        const clipBlob=new Blob(clipParts,{type:'video/webm'});
        const clipSHA=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await clipBlob.arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join('');
        const clipURL=URL.createObjectURL(clipBlob);
        const decoder=document.createElement('video');
        decoder.muted=true;
        decoder.src=clipURL;
        try{
          decoder.playbackRate=8;
          void decoder.play().catch(()=>{});
          await waitFor('native long recording playback',()=>{
            if(decoder.error)throw Error('Windows could not decode the recorded WebM');
            return decoder.ended;
          });
          if(decoder.currentTime<30||!decoder.videoWidth||decoder.getVideoPlaybackQuality().totalVideoFrames<25)
            throw Error('Windows decoded an incomplete recording');
        }finally{
          decoder.pause();decoder.removeAttribute('src');decoder.load();URL.revokeObjectURL(clipURL);
        }
        if(!recording?.path?.endsWith('.webm'))throw Error('WebView2 did not produce a WebM recording');
        if(!await capture.startRecording(null,{frameRate:8,videoBitsPerSecond:2000000}))throw Error('second recording did not start');
        await pause(400);
        if(await capture.stopRecording({discard:true})!==null)throw Error('discarded recording was saved');
        if(capture.recording()!==null)throw Error('recording state was not cleaned after discard');
        // Encode another genuine own-window video, then use its valid bytes
        // to exercise native no-clobber and stale folder grants directly.
        const host=window.DKDSTauriCaptureHost;
        let sourceFailure;
        const source=await host.recordingSource(8,error=>{sourceFailure=error;});
        try{
          const recorder=new MediaRecorder(source.stream,{mimeType:host.recordingType(),videoBitsPerSecond:2000000});
          const parts=[];
          const finished=new Promise((resolve,reject)=>{
            recorder.ondataavailable=event=>{if(event.data.size)parts.push(event.data);};
            recorder.onstop=resolve;recorder.onerror=event=>reject(event.error);
          });
          recorder.start();
          await pause(600);
          recorder.stop();
          await finished;
          if(sourceFailure)throw sourceFailure;
          const blob=new Blob(parts,{type:host.recordingType()});
          if(blob.size<512)throw Error('native current-window stream returned no frames');
          const name=recording.path.split(/[\\/]/).pop();
          await mustReject(host.beginRecordingFile(name,'stale-recording-folder'),'recording accepted an unapproved directory');
          const sink=await host.beginRecordingFile(name);
          await mustReject(host.beginRecordingFile(name),'recording accepted a second active storage session');
          await mustReject(invoke('capture_recording_session',{request:{action:'abort',id:'0'.repeat(32)}}),'recording accepted a forged session');
          await sink.push(blob);
          const conflict=await sink.finish();
          if(!conflict?.path?.endsWith('-2.webm')||conflict.path===recording.path)throw Error('recording overwrote original');
        }finally{
          await source.close();
          if(source.stream.getTracks().some(track=>track.readyState!=='ended'))throw Error('recording retained a capture track');
        }

        globalThis.__dkdsNativeChromeProof=' Startup visible '+timing.firstShownMs+' ms; workspace '+timing.workspaceMs+' ms. Native window PNG captured without overwrite. Native own-window WebM played beyond 30 seconds; pause, resume, discard and no-clobber passed. Played clip SHA-256 '+clipSHA+'.';

        const button=document.querySelector('#windowMaximizeBtn');
        button.click();
        await waitFor('window maximize control',()=>button.getAttribute('aria-label')==='还原窗口');
        if(!(await invoke('main_window_chrome',{action:'state'})).maximized)throw Error('native window did not maximize');
        button.click();
        await waitFor('window restore control',()=>button.getAttribute('aria-label')==='最大化窗口');
        if((await invoke('main_window_chrome',{action:'state'})).maximized)throw Error('native window did not restore');
      }
      const open=()=>window.DKDSPlugins.activities.set(activity);
      if(await open()!=='window'||await open()!=='window')throw Error('native activity open or reuse was rejected');
      await waitFor('edited child and acknowledged close',()=>events.has('edited') &&
        !window.DKDSTauriActivityHost.hasSessions() && voltage()===7.25);
      if(await open()!=='window')throw Error('native reopen was rejected');
      await waitFor('reopen and second acknowledged close',()=>events.has('reopened') &&
        !window.DKDSTauriActivityHost.hasSessions());
      if(phase==='mcp-close'){
        // The scratch project was actually edited above. Exercise the real
        // unsaved-data prompts, rather than silently waiting for them.
        const mcp=window.DKDSConnectivity.mcp;
        const command=()=>invoke('main_window_chrome',{action:'close'});
        const dialog=()=>document.querySelector('.dkds-dialog[aria-modal="true"]:has(button[data-dialog-action="discard"])');
        const probe=name=>invoke('mcp_fixture_probe',{probe:name});
        await mcp.start('dkds-local-fixture');
        if((await probe('initialize')).status!==200)throw Error('MCP is not responsive before protected close');
        await command();
        const first=await waitFor('active MCP unsaved close prompt',dialog);
        first.querySelector('button[data-dialog-action="cancel"]').click();
        await waitFor('active MCP cancel preserves dirty project',()=>!dialog()&&voltage()===7.25);
        if((await probe('initialize')).status!==200)throw Error('MCP stopped after cancelling protected close');
        // Cancelled UI may hide just before native IPC invalidates the old
        // request. Retry the native close, but do not skip the fresh prompt.
        let second,next=0;
        const until=Date.now()+12000;
        while(Date.now()<until&&!second){
          if(Date.now()>=next){await command();next=Date.now()+500;}
          await pause(100);
          second=dialog();
        }
        if(!second)throw Error('MCP-active repeat close did not display the unsaved prompt');
        await probe('note-close');
        second.querySelector('button[data-dialog-action="discard"]').click();
        // This timer exists only in the disposable QA binary. If it fires,
        // reporting failure exits nonzero and cannot be counted as a pass.
        setTimeout(()=>void invoke('top_fixture_report',{passed:false,message:'MCP-active native window did not exit after accepting the scratch-project prompt.'}),12000);
        return;
      }
      let chromeProof=await testMcp(phase);
      if(phase==='install'){
        const discard=()=>document.querySelector('.dkds-dialog[aria-modal="true"] button[data-dialog-action="discard"]');
        document.querySelector('#windowCloseBtn').click();
        await waitFor('self-drawn close requests protected project exit',discard);
        const cancel=discard()?.closest('.dkds-dialog')?.querySelector('button[data-dialog-action="cancel"]');
        if(!cancel)throw Error('unsaved close cancellation is not available');
        cancel.click();
        await waitFor('cancel leaves the dirty project open',()=>!discard()&&voltage()===7.25);
        if(!(await window.DKDSConnectivity.mcp.status()).running)throw Error('cancelled window close stopped active MCP');
        await testAgent();
        chromeProof+=(globalThis.__dkdsNativeChromeProof||'')+(globalThis.__dkdsNativeLanProof||'')+' Native chrome: custom frame, maximize, restore and protected cancel passed. Native AI: bound credential, JSON, redirect rejection, SSE and cancellation passed.';
      }
      const id='org.dkds.fixture.nativezip';
      if(phase==='removed'){
        await window.DKDSPlugins.manager.refresh();
        if((await invoke('plugin_zip_list')).packages.some(p=>p.manifest.id===id)||window.DKDSPlugins.manager.get(id))
          throw Error('removed plugin returned after restart');
      }else{
        const expected=['updated','uninstall'].includes(phase)?'1.1.0':'1.0.0';
        await waitFor('native installed ZIP startup activation '+expected,()=>{
          const row=window.DKDSPlugins.manager.get(id);
          return row?.active===true && row.version===expected;
        });
      }
      if(phase==='install'){
        await waitFor('external TOP package active',()=>window.DKDSPlugins.manager.get(ext)?.active&&window.__dkdsTopFixtureRead);
        document.querySelector('#fixtureTopSeed').click();
        if(window.__dkdsTopFixtureRead().prior!==31)throw Error('original project data not seeded');
        const ownerTab=()=>document.querySelector('#projectTabs .project-tab');
        const endpoint=(await device('identityEndpoint',{projectTabId:ownerTab().dataset.tabId})).endpoint;
        const tcp=window.__dkdsTopTcp();
        if(!tcp?.supportsRelay)throw Error('original TCP service is not registered');
        const [endpointHost,endpointPort]=endpoint.split(':');
        const tcpConfig={host:endpointHost,port:Number(endpointPort),localAddress:'127.0.0.1',connectTimeoutMs:2000};
        await mustReject(tcp.open({host:'192.168.91.16',port:1225}),'QA service tried an external endpoint');
        const session=(await tcp.open(tcpConfig)).sessionId;
        const exchange=(frame,options={})=>tcp.exchange({sessionId:session,base64:btoa(frame+'\0'),responseTerminator:'nul',...options});
        const identity=await exchange('*IDN?');
        if(!atob(identity.base64).includes('MODEL 4200A-SCS,TEST1498,V1.14')||atob(identity.base64).at(-1)!=='\0')
          throw Error('existing TCP API did not preserve the KXCI response frame');
        const plain=await exchange('PLAIN',{responseTerminator:null,idleTimeoutMs:20});
        if(atob(plain.base64)!=='plain fixture reply')throw Error('ordinary idle-framed TCP difference');
        const rejected=await exchange('DIRTY',{captureRejectedFrame:'rejected-prefix-v1'});
        if(rejected.base64!==undefined||atob(rejected.rejectedFrame?.base64||'')!=='41\0extra')
          throw Error('malformed instrument frame did not stay diagnostic-only');
        await mustReject(exchange('READ'),'malformed TCP stream was not closed');
        const shared=(await tcp.open(tcpConfig)).sessionId;
        if(shared===session)throw Error('reconnect reused an old TCP handle');
        const projectTabId=ownerTab().dataset.tabId;
        const first=(await device('open',{projectTabId})).generation;
        if((await device('identify',{projectTabId,generation:first})).identity!=='DKDS-SIM')
          throw Error('original project did not connect to the built-in simulator');
        if((await device('open',{projectTabId})).generation!==first)throw Error('same owner opened a duplicate device session');
        await mustReject(device('dropLink',{projectTabId,generation:first}),'half reply was accepted as a complete sample');
        if((await device('state',{projectTabId})).generation!==null)throw Error('failed socket is still present');
        const generation=(await device('open',{projectTabId})).generation;
        if(first===generation)throw Error('reconnect reused stale device session');
        await mustReject(device('read',{projectTabId,generation:first}),'old device generation accepted after reconnect');
        if(await window.DKDSPlugins.activities.set(extActivity)!=='window')throw Error('external TOP did not open as a native window');
        await waitFor('external TOP is open and isolated',()=>events.has('external-started'));
        const pkg=(await invoke('plugin_zip_list')).packages.find(p=>p.manifest.id===ext);
        document.querySelector('#newProjectTabBtn').click();
        await waitFor('second project active',()=>document.querySelectorAll('#projectTabs .project-tab').length===2&&
          window.__dkdsTopFixtureRead().prior===undefined);
        const otherId=document.querySelector('#projectTabs .project-tab.selected').dataset.tabId;
        if(otherId===projectTabId)throw Error('project never switched');
        await mustReject(device('open',{projectTabId:otherId}),'another project stole the device session');
        channel.postMessage({type:'external-go',message:{scriptBase:pkg.scriptBase,generation,otherId,shared}});
        await waitFor('external TOP handback complete',()=>events.has('external-edited')&&!window.DKDSTauriActivityHost.hasSessions());
        const other=window.__dkdsTopFixtureRead();
        if(other.value!==1||other.prior!==undefined||other.result!==undefined)throw Error('external TOP wrote to another project');
        ownerTab().click();
        await waitFor('original project gets only its new result',()=>{
          const row=window.__dkdsTopFixtureRead();
          return row.value===9&&row.prior===31&&row.result===41;
        });
        if(await window.DKDSPlugins.activities.set(extActivity)!=='window')throw Error('external TOP reopen failed');
        await waitFor('external TOP reopened with persisted parameter',()=>events.has('external-reopened')&&!window.DKDSTauriActivityHost.hasSessions());
        if((await device('state',{projectTabId})).generation!==generation||(await device('read',{projectTabId,generation})).value!==41)
          throw Error('closing a workbench changed its original shared device session');
        if(!(await device('close',{projectTabId,generation})).closed)throw Error('device close failed');
        await mustReject(device('read',{projectTabId,generation}),'disconnected simulator issued a sample');
        const same=await tcp.exchange({sessionId:shared,base64:btoa('READ\0'),responseTerminator:'nul'});
        if(atob(same.base64)!=='41\0'||!await tcp.close({sessionId:shared}))throw Error('parent lost the shared TCP session');
        chromeProof+=' Native TCP parity: existing service, adapter binding, ordinary and NUL frames, diagnostics and cross-window session passed.';
        chromeProof+=' Native external TOP: scoped scripts, project isolation, parameter and append-only result passed.';
        chromeProof+=' Native device: loopback reconnect, one project session across windows, stale rejection and result handback passed.';
      }
      await invoke('top_fixture_report',{passed:true,message:'Native TOP: open, reuse, scoped IPC, parameter edit, acknowledgment and reopen passed. Native ZIP lifecycle: '+phase+chromeProof});
    }else{
      await waitFor('native plug-in ready',()=>{
        if(document.body?.dataset.dkdsPluginStartup==='error')
          throw Error(document.querySelector('#pluginWindowErrorText')?.textContent||'plug-in startup failed');
        return document.body?.dataset.dkdsNativeTopReady==='true' &&
          [plugin,ext].includes(window.DKDSPluginWindowDiagnostics?.snapshot()?.visiblePagePluginId);
      });
      await mustReject(invoke('mcp_status'),'child accessed main MCP service');
      await mustReject(invoke('agent_secret_status',{preset:'openai',endpoint:'https://api.openai.com/v1/chat/completions'}),'child accessed main AI credentials');
      const granted=await invoke('activity_window_catalog').then(()=>true,()=>false);
      await mustReject(invoke('tcp_exchange',{request:{sessionId:'bogus',base64:''}}),'child received a non-existent TCP session');
      if(granted||await invoke('main_window_chrome',{action:'state'}).then(()=>true,()=>false)||
         await invoke('plugin_zip_uninstall',{id:'org.dkds.fixture.nativezip'}).then(()=>true,()=>false))
        throw Error('child unexpectedly received main-only permissions');
      if(document.body.dataset.pluginId===ext){
        const read=window.__dkdsTopFixtureRead;
        const field=document.querySelector('#fixtureTopValue');
        if(!field||read().prior!==31)throw Error('external TOP cannot see its own project');
        if(read().value===9&&read().result===41){
          channel.postMessage({type:'external-reopened'});
        }else{
          channel.postMessage({type:'external-started'});
          const {scriptBase:mainScriptBase,generation,otherId,shared}=await waitFor('bound owner has switched tabs',()=>events.get('external-go'));
          if((await device('state')).generation!==generation)throw Error('child cannot reuse its original device session');
          await mustReject(device('state',{projectTabId:otherId}),'child can claim a different project device');
          await mustReject(device('open'),'child opened a device socket');
          const observed=await window.__dkdsTopTcp().exchange({sessionId:shared,base64:btoa('READ\0'),responseTerminator:'nul'});
          if(atob(observed.base64)!=='41\0')throw Error('existing child TCP service did not use the same session');
          const sample=await device('read',{generation});
          if(sample.value!==41)throw Error('native simulator sample did not reach child');
          await new Promise((resolve,reject)=>{
            const tag=document.createElement('script');
            tag.crossOrigin='anonymous';tag.src=mainScriptBase+'support.js';
            tag.onerror=()=>{tag.remove();resolve();};
            tag.onload=()=>reject(Error('external child accessed the main window script grant'));
            document.head.append(tag);
          });
          field.value='9';field.dispatchEvent(new Event('change',{bubbles:true}));
          const append=document.querySelector('#fixtureTopAppend');
          append.dataset.fixtureReading=sample.value;
          append.click();
          if(document.querySelector('#fixtureTopProtection').textContent!=='2'||read().result!==41||read().prior!==31)
            throw Error('original artifact protection or new result failed');
          channel.postMessage({type:'external-edited'});
        }
        document.querySelector('#pluginWindowCloseBtn').click();
        return;
      }
      await mustReject(device('state'),'another independent window accessed the simulator');
      if(voltage()===7.25){
        channel.postMessage({type:'reopened'});
      }else{
        await waitFor('parameter dock mounted',()=>{
          if(field())return true;
          document.querySelector('button[aria-label="参数"]')?.click();
          return field();
        });
        const input=field();
        input.value='7.25';
        input.dispatchEvent(new Event('change',{bubbles:true}));
        await waitFor('the edited parameter reached the plug-in',()=>voltage()===7.25);
        channel.postMessage({type:'edited'});
      }
      document.querySelector('#pluginWindowCloseBtn').click();
    }
  }catch(error){
    if(main)await invoke('top_fixture_report',{passed:false,message:globalThis.__dkdsNativeZipQaPhase==='top-presentation'?
      'DKDS_PRESENTATION_FAILED '+presentationFixtureStage: /^mcp-peer-(?:product(?:-reopen)?|(?:scope|context|run)-(?:provider|receiver))$/.test(globalThis.__dkdsNativeZipQaPhase||'')?'DKDS_PAIRED_PROOF failed '+pairedFixtureStage+' '+String(error?.message||error).replace(/(?:[a-f0-9]{32,}|[A-Za-z0-9+/=]{64,})/g,'<redacted>').replace(/[\r\n]/g,' ').slice(0,160):String(error?.message||error).slice(0,1000)});
    else channel.postMessage({type:'failed',message:String(error?.message||error).slice(0,1000)});
  }
})();
