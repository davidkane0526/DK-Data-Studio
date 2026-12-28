// Exact hosted branded proof ONLY. The actual SDK has loaded a temporarily
// signed official-plugin-shaped package via its native selector, and all
// measurement traffic is constrained by the binary to its finite localhost
// simulator. No mocked plugin registry, native callback, raw store or journal.
(async()=>{
 'use strict';
 const invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const assert=(v,name)=>{if(!v)throw Error(name)};
 const until=async(label,read,timeout=30000)=>{const end=Date.now()+timeout;while(Date.now()<end){const result=await read();if(result)return result;await pause(100)}throw Error(label+' timed out')};
 const provider=globalThis.__dkdsNativeZipQaPhase==='mcp-peer-product-branded-provider';
 const cmd=request=>invoke('paired_peer',{request}),probe=probe=>invoke('mcp_fixture_probe',{probe});
 const kernel=(operation,input={})=>window.DKDSKernel.call(operation,input,{source:'view'});
 const tabs=()=>document.querySelector('#projectTabs .project-tab.selected');
 const owner=()=>window.__DKDSNativeProjectScope?.();
 let stage='actual-startup',rpcId=0,priorOwner,priorBytes=[],firstArchive=null,firstPreviewCount=0,timePartialMarked=false;
 const ask=async(name,args={})=>{
    const {result,error}=await window.DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:++rpcId,method:'tools/call',params:{name:'dkts_'+name,arguments:args}}));
    assert(!error&&result&&!result.isError,'local fixture preparation API '+name);
    return result.structuredContent;
 };
 const queryDevice=action=>invoke('device_fixture',{request:{action,projectTabId:tabs()?.dataset?.tabId}});
 const previousIds=['paired-brand-original-fixture-a','paired-brand-original-fixture-b'];
 const raw=async id=>kernel('data.artifacts.get',{id});
 // Compare all stored record/table values including raw sidecars without
 // depending on harmless object key order or Core render timestamps.
 const canonical=v=>v===null?['null']:typeof v==='number'?['number',Object.is(v,-0)?'-0':String(v)]:typeof v==='string'||typeof v==='boolean'?[typeof v,v]:Array.isArray(v)||ArrayBuffer.isView(v)?['sequence',Array.from(v,canonical)]:v&&typeof v==='object'?['object',Object.keys(v).sort().map(k=>[k,canonical(v[k])])]:['undefined'];
 const stable=value=>JSON.stringify(canonical(value));
 const stableRaw=table=>{const {createdAt,updatedAt,...scientific}=table;return stable(scientific);};
 async function fullOriginalRecord(row){
  const tables=[];
  for(const id of row.artifactIds||[]){const t=await raw(id);assert(t&&t.kind==='data.table'&&t.metadata?.rawInstrumentResponse===true,'actual original raw DataTable');tables.push(stableRaw(t));}
  return {record:stable(row),tables};
 }
 async function exactTimeData(row,mode){
  let tables=0,count=0;
  for(const id of row.artifactIds||[]){
   const table=await raw(id);if(table?.metadata?.dktsScope?.pageKind!=='time')continue;
   const x=await ask('run_data',{runId:row.id,artifactId:id,offset:0,limit:8,includeSettings:true});
   const col=k=>x.columns.find(c=>c.key===k)?.values;
   const stop=mode==='RD',times=stop?[0.05]:[0.05,0.17],currents=stop?[1e-9]:[1e-9,2e-9];
   const same=(actual,expected)=>stable(actual)===stable(expected);
   assert(x.total===times.length&&x.nextOffset===null&&x.source==='kxci-native-acquisition'&&x.timeOrigin==='instrument','exact original finite time table size and provenance');
   assert(x.scope.pageKind==='time'&&same(x.scope.savedColumns,['timeS','drainCurrentA'])&&same(x.scope.timeSignals,['Id'])&&x.settings?.timing?.mode==='native-fixed','exact saved time source projection');
   assert(same(col('timeS'),times)&&same(col('drainCurrentA'),currents)&&same(col('drainVoltageV'),times.map(()=>0.1))&&same(col('gateVoltageV'),times.map(()=>0))&&same(col('gateCurrentA'),times.map(()=>0)),'exact actual time response values including omitted original columns');
   assert(same(col('source'),times.map(()=> '4200A-KXCI-'+mode))&&same(col('measurementCompleteness'),times.map(()=>stop?'partial':'complete')),'exact actual DO/RD provenance, no fake completed rows');
   const rawResponses=col('rawKxciResponses'),order=col('measurementOrder');
   assert(rawResponses?.length===times.length&&order?.length===times.length,'actual raw source literals present');
   for(let i=0;i<times.length;i++){
    const a=JSON.parse(rawResponses[i]),expected={timestamp:String(times[i]),V1:'N0.1',I1:i?'N2E-9':'N1E-9',V2:'N0',I2:'N0'};
    assert(Object.keys(a).length===5&&Object.entries(expected).every(([k,v])=>a[k]===v)&&same(JSON.parse(order[i]),['V1','I1','V2','I2']),'exact full original per-port literals/order');
   }
   tables++;count+=times.length;
  }
  return {tables,count};
 }
 try{
    await until('Actual owner ready',()=>window.DKDSKernel&&window.DKDSData&&tabs()&&owner()?.mount>0);
    if(provider){
      assert(window.DKDSProduct?.appId==='studio.dk.test'&&window.DKDSProduct?.protectExistingData===true,'actual DKTS brand/protected data identity');
      await until('Actual selected signed renderer capability .9003',()=>document.querySelector('#dktsKeithley4200Page [data-dkts-nav]')&&window.DKDSCapabilities?.get?.('dkts.paired-test-context')?.version==='0.8.9003');
      // Native identity must report the actual selected .9003, not the .291
      // baseline or a fallback. Actual production route binds this digest.
      const signed=await invoke('official_dkts_plugin',{request:{operation:'list'}});
      assert(signed?.fallback==null&&signed?.trialIds?.length===0&&signed?.packages?.length===1&&signed.packages[0].manifest?.version==='0.8.9003','actual signed selected fixture version');
      await until('Full recovery initialized',async()=>{const s=await ask('status');return s.workspaceEditBlocker===null});
      stage='saved-test-fixture';
      const cursor=({tabId,revision})=>({tabId,revision});
      const list=()=>ask('device_list');
      const initial=await list();
      assert(initial.devices.length&&initial.tabId===tabs().dataset.tabId,'exact current original tab');
      const first=await ask('routine_create',{...cursor(initial),deviceId:initial.devices[0].id,templateId:'time',name:'Synthetic fixed-time routine',loops:2});
      const second=await ask('page_create',{...cursor(await list()),routineId:first.routineId,templateId:'dc',name:'Synthetic DC point stage'});
      await ask('page_edit',{pageId:second.pageId,set:{type:'point-by-point','dc.strategy.onLimit':'stop','dc.terminals.D.segments.0.start':'0','dc.terminals.D.segments.0.stop':'0.1','dc.terminals.D.segments.0.step':'0.1'}});
      // Real historical saved native-fixed page, validated by the source
      // model first. This disposable fixture is restored through the same
      // actual Core project slice restore lifecycle as an existing document;
      // it does not invent a modern UI mode or bypass measurement preflight.
      const savedPage={"id":"page-3","routineId":"routine-1","kind":"time","name":"时间扫描 2","testType":"IVT","note":"","terminals":[{"logical":"D","resource":"SMU1","sourceMode":"voltage","role":"X","bias":"0","start":"0","stop":"2","step":"0.1","compliance":"0.01","complianceMode":"follow-range","rangeMode":"auto","rangeValue":"1e-6"},{"logical":"G","resource":"SMU2","sourceMode":"voltage","role":"CONDITION","bias":"0","start":"0","stop":"2","step":"0.1","compliance":"0.01","complianceMode":"follow-range","rangeMode":"auto","rangeValue":"1e-6"},{"logical":"S","resource":"GNDU","sourceMode":"voltage","role":"CONDITION","bias":"0","start":"0","stop":"2","step":"0.1","compliance":"0.01","complianceMode":"follow-range","rangeMode":"auto","rangeValue":"1e-6"},{"logical":"B","resource":"None","sourceMode":"voltage","role":"CONDITION","bias":"0","start":"0","stop":"2","step":"0.1","compliance":"0.01","complianceMode":"follow-range","rangeMode":"auto","rangeValue":"1e-6"}],"sweep":{"contractVersion":2,"loops":"1","xRepeats":"1","pRepeats":"1","pEnabled":false,"mode":"linear","speed":"Normal","pointDelay":"20","xSegments":[{"start":"0","stop":"2","step":"0.1","delayMs":"20","range":"auto","speed":"Normal"}],"pSegments":[{"start":"0","stop":"1","step":"0.1","delayMs":"20","range":"auto","speed":"Normal"}]},"timing":{"mode":"native-fixed","smuMode":"","pmu":null,"reference":"GND","biasRelations":{},"sourceModes":{"D":"voltage","G":"voltage","S":"voltage","B":"voltage"},"voltageLimitsV":{"D":"","G":"","S":"","B":""},"switchStepS":"0.1","sampleStepS":"0.1","listDelayS":"0.1","cycles":"1","integrationPreset":"short","integrationS":"","segments":[{"durationS":"0.3","bias":{"D":"0.1","G":"0","S":"0","B":"0"},"currentBias":{"D":"0","G":"0","S":"0","B":"0"},"listPoints":"1"}],"events":[{"terminal":"D","quantity":"Current","startS":"0.05","intervalS":"0.1","averageS":"0.08","points":"2"}],"modeSettings":null},"target":{"id":"target-1","name":"Id","logical":"D","quantity":"Current","range":"auto"},"targets":[{"id":"target-1","name":"Id","logical":"D","quantity":"Current","range":"auto"}],"variables":[],"template":"time","associateSpecId":null};
      const snapshot=window.DKDSPlugins.project.serialize({}, {onlyPlugin:'com.dkts.keithley-4200',strict:true});
      const settings=snapshot['com.dkts.keithley-4200'].settings,index=settings.pages.findIndex(x=>x.id===first.pageId&&x.routineId===first.routineId);
      assert(index>=0,'actual source saved page slot');settings.pages[index]={...savedPage,id:first.pageId,routineId:first.routineId,name:'Synthetic fixed-bias time stage'};
      settings.activeId=first.pageId;settings.activeRoutineId=first.routineId;
      assert(window.DKDSPlugins.project.restorePlugin('com.dkts.keithley-4200',snapshot,{strict:true,requireSynchronous:true})===true,'actual saved legacy project slice restore');
      const before=await list();
      assert(before.pages.filter(p=>p.routineId===first.routineId).length===2&&Number(before.routines.find(r=>r.id===first.routineId)?.loops)===2,'exact saved two-stage recipe');
      const persisted=window.DKDSPlugins.project.serialize({}, {onlyPlugin:'com.dkts.keithley-4200',strict:true})['com.dkts.keithley-4200']?.settings;
      const time=persisted?.pages.find(x=>x.id===first.pageId);
      assert(persisted?.activeRoutineId===first.routineId&&persisted.pages.filter(x=>x.routineId===first.routineId).length===2&&time?.kind==='time'&&time?.timing?.mode==='native-fixed'&&stable(time.timing)===stable(savedPage.timing),'actual selected saved native fixed-time recipe');
      priorOwner=owner();
      for(const [i,id] of previousIds.entries()){
        await kernel('data.artifacts.upsert',{artifact:window.DKDSData.createSeries({id,name:'Original fixture '+i,x:[0,1],y:[41+i,42+i]})});
        const old=await raw(id);assert(old&&old.id===id,'original fixture persisted');
        priorBytes.push(JSON.stringify(old));
      }
      // Application connection dialog, actual native TCP. Destination is the
      // only one accepted by this exact hosted test binary.
      stage='local-simulator-connection';
      const {endpoint}=await queryDevice('identityEndpoint');
      assert(/^127\.0\.0\.1:[0-9]{1,5}$/.test(endpoint),'finite simulator only');
      const [host,port]=endpoint.split(':');
      const toolbar=()=>document.querySelector('#dkts-workspace-connect');
      const dialogAction=id=>document.querySelector('.dkds-dialog [data-dialog-action="'+id+'"]');
      (await until('connection toolbar',()=>toolbar()&&!toolbar().disabled&&toolbar())).click();
      (await until('advanced connection settings',()=>dialogAction('advanced'))).click();
      const portSetting=await until('local simulator port',()=>document.querySelector('.dkds-settings-dialog [data-setting-id="port"]'));
      portSetting.value=port;portSetting.closest('.dkds-settings-dialog').querySelector('[data-action="apply"]').click();
      (await until('connection toolbar after settings',()=>toolbar()&&!toolbar().disabled&&toolbar())).click();
      const address=await until('connection address',()=>document.querySelector('.dkds-dialog .dkds-dialog-field input'));
      address.value=host;dialogAction('connect').click();
      await until('actual native inventory',async()=>{const row=await ask('hardware_capabilities');return row.available&&row.inventoryChecked&&row.modules.filter(x=>x.family==='SMU'&&x.identityVerified).length>=2});
      const id=await ask('status');assert(id.connection==='connected'&&id.serial==='1498377'&&id.shutdownUnknown===false,'actual fixture device identity');
      for(const row of [first,second]){
        const preview=(await ask('page_get',{pageId:row.pageId})).preview;
        assert(preview.ready===true&&preview.canExecute===true&&preview.points===2,'actual saved stage local compiled preflight');
      }
      const sc=await queryDevice('identityStats');assert(sc.queries>=1&&sc.inventories>=1&&sc.rejected===0&&sc.starts===0,'read-only inventory before local consent');
      stage='actual-local-standing';
      const scan=await until('ports control',()=>{const b=document.querySelector('#dkts-workspace-scan');return b&&!b.disabled&&b});
      scan.click();
      await until('trusted standing consent control',()=>{const b=document.querySelector('button[data-action-id="dkts-local-standing-measurement"]');return b&&!b.disabled&&b},30000);
      await probe('peer-brand-standing-ready');
      await until('actual trusted local consent selected',()=>probe('peer-brand-standing-finished'),120000);
      await until('standing consent state',async()=>{const row=await ask('status');return row.authorization?.active===true&&row.authorization?.standing===true});
      // Actual approved product host should now expose native scope once the
      // signed original owner on the selected real workspace has registered.
      await until('real signed selected-routine provider',async()=>{const row=await cmd({action:'mcp_status'});return row.runControlProduct&&row.runControlProviderAvailable&&!row.serving&&!row.client});
      stage='actual-signed-private-mount';
      assert(window.__DKDSPairedRoutineMountEnabled===true&&window.__DKDSPairedRoutineSmuTimeSystemEnabled===true&&window.__DKDSPairedBrandProofDiagnostic===true&&typeof window.__DKDSPairedRoutineScopeAccept==='function','actual native private host mounted');
      await until('actual signed private SDK subscription',()=>{const row=window.__DKDSPairedBrandBindingWitness?.();return row?.subscribed===1&&row?.matching===1&&row?.recoveryMatching===1});
    }
    stage='actual-paired-settings';
    const initial=await until('fresh paired state',async()=>{try{return await cmd({action:'status'})}catch(e){if(String(e?.message||e)!=='正在处理配对设置。')throw e}});
    assert(initial.supported&&!initial.initialized&&!initial.running&&!initial.peers.length,'fresh paired identity');
    const state=await cmd({action:'mcp_status'});
    assert(state.runControlSupported&&state.runControlProduct&&!state.serving&&!state.client&&!(await window.DKDSConnectivity.mcp.status()).running,'product pairing default off');
    const own=await cmd({action:'initialize'});assert(own.initialized&&own.ownCard,'actual native own identity');
    const menu=document.getElementById('manageMenu');
    const leaf=await until('MCP settings command',()=>[...menu.querySelectorAll('button')].find(b=>b.textContent.trim()==='AI Agent / MCP…'));
    document.getElementById('manageMenuBtn').click();leaf.click();
    const start=await until('paired controls',()=>document.querySelector('#dkaiPeerMcpPanel:not(.hidden)')&&document.getElementById(provider?'dkaiPeerMcpStart':'dkaiPeerMcpConnect'));
    const get=id=>document.getElementById('dkaiPeer'+id);
    // Receiver does not have a DKTS workspace, provider does. The actual
    // pairing UI drives both native dialogs and scoped listener setup.
    await until('pair control',()=>get('Pair')&&!get('Pair').disabled);
    await probe('peer-scope-own-card');
    const remote=await until('other fixture public card',()=>probe('peer-scope-other-card'),120000);
    assert(remote.card!==own.ownCard,'independent identity');
    get('Card').value=remote.card;get('Card').dispatchEvent(new Event('input',{bubbles:true}));
    await probe('peer-scope-pair-ready');
    await until('real pairing decision',()=>probe('peer-scope-pair-finished'),120000);
    const paired=await until('actual pair stored',async()=>{try{const row=await cmd({action:'status'});return row.peers.length&&row}catch(e){if(String(e?.message||e)!=='正在处理配对设置。')throw e}});
    assert(paired.peers.length===1&&paired.peers[0].id===remote.peer&&paired.peers[0].fingerprint===remote.fingerprint,'exact pair and fingerprint');
    const noScope=await cmd({action:'mcp_status'});assert(!noScope.serving&&!noScope.client,'identity did not authorize measurement');
    get('Target').value='127.0.0.1';get('Target').dispatchEvent(new Event('input',{bubbles:true}));
    get('McpPort').value=String(await probe('peer-scope-port'));get('McpPort').dispatchEvent(new Event('input',{bubbles:true}));
    const purpose=get('McpPurpose');assert([...purpose.options].some(x=>x.value==='selected-routine'),'real product purpose');
    purpose.value='selected-routine';purpose.dispatchEvent(new Event('change',{bubbles:true}));
    await until('actual scope button',()=>start.textContent.trim()===(provider?'开放选定流程 MCP':'连接选定流程 MCP')&&get('Device').value==='0'&&get('Interface').value==='0'&&!start.disabled);
    start.scrollIntoView({block:'center'});await pause(250);await probe('peer-scope-ready');
    stage='actual-independent-native-purposes';
    let switched=false,cancelIdle=false,busyWindow=0;
    await until('actual owner scope test complete',async()=>{
      if(provider&&busyWindow<2&&await probe('peer-brand-busy-'+(busyWindow+1)+'-request')){
        // Explicit hosted synthetic-only long-render stress, while the real
        // original selected routine is already acquiring. No settings/output
        // or data change. Fixed 1.2s main-thread stall forces the actual COM
        // read to exceed the former 350ms budget, not a mocked clock.
        const n=busyWindow+1,started=await ask('status'),before=owner();
        assert(started.run?.state==='running'&&before?.tabId===priorOwner.tabId,'actual original run before busy rendering');
        await probe('peer-brand-busy-'+n+'-started');
        const deadline=performance.now()+1200;
        while(performance.now()<deadline){/* hosted fixed-duration synthetic busy surface */}
        const after=owner();
        assert(after?.tabId===before.tabId&&after.projectId===before.projectId&&after.mount===before.mount,'busy renderer preserved exact owner');
        await probe('peer-brand-busy-'+n+'-finished');busyWindow=n;
      }
      if(provider&&!firstArchive){
        const rows=(await ask('context')).runs.filter(x=>x.id.startsWith('dkts-routine-paired-')&&x.state==='completed');
        if(rows.length===1){
          const row=await ask('run_record',{runId:rows[0].id});
          if(!row.publicationDeferred&&row.rows===8&&row.artifactIds?.length===4){
            const data=await exactTimeData(row,'DO');assert(data.tables===2&&data.count===4,'actual DO time stage per loop');
            firstArchive={id:row.id,ids:[...row.artifactIds],value:await fullOriginalRecord(row)};
            const stats=await queryDevice('identityStats');assert(stats.timeStarts===2&&stats.timeDoTables===2&&stats.timeRdRows===2,'exact actual first finite time transcript');firstPreviewCount=stats.timeRdRows;
            await probe('peer-brand-time-first-archive-ready');
          }
        }
      }
      if(provider&&firstArchive&&!timePartialMarked&&await probe('peer-brand-time-partial-request')){
        const stats=await queryDevice('identityStats'),status=await ask('status');
        if(stats.timeStarts===3&&stats.timeRdRows>firstPreviewCount&&status.run?.state==='running'){
          await probe('peer-brand-time-partial-ready');timePartialMarked=true;
        }
      }
      if(provider&&!cancelIdle&&await probe('peer-brand-cancel-idle-request')&&await probe('peer-scope-idle')){
        await probe('peer-brand-cancel-idle-done');cancelIdle=true;
      }
      if(provider&&!switched&&await probe('peer-scope-project-switch')){
        assert(owner()?.tabId===priorOwner.tabId,'original scope before switch');
        stage='native-owner-switch';
        const b=document.querySelector('#newProjectTabBtn');assert(b&&!b.disabled,'actual new project control');b.click();
        await until('distinct native owner',()=>owner()?.tabId!==priorOwner.tabId&&owner()?.mount!==priorOwner.mount);
        // The new project must not receive original raw records.
        assert((await raw(previousIds[0]))==null&&(await raw(previousIds[1]))==null,'no old data in new project');
        for(const id of firstArchive.ids)assert((await raw(id))==null,'no preexisting time/DC data in the foreign project');
        assert(!(await ask('context')).runs.some(r=>r.id===firstArchive.id),'no old AI run record in foreign project');
        await probe('peer-scope-project-switched');switched=true;
      }
      if(await probe('peer-scope-finish'))return true;
      return false;
    },180000);
    const detached=await cmd({action:'mcp_status'});assert(!detached.serving&&!detached.client,'scope endpoints retired');
    if(provider){
      assert(switched&&busyWindow===2&&firstArchive&&timePartialMarked,'real busy windows, exact first time archive, actual partial RD and native owner switch');
      stage='reopen-original-archive';
      const original=[...document.querySelectorAll('#projectTabs .project-tab')].find(b=>b.dataset.tabId===priorOwner.tabId);
      assert(original,'original project remains open');original.click();
      await until('original native owner restored',()=>owner()?.tabId===priorOwner.tabId&&owner()?.mount>0);
      // Pending original-project raw publication may need same durable owner.
      await until('complete original project journal',async()=>{
        const rows=(await ask('context')).runs.filter(x=>x.id.startsWith('dkts-routine-paired-'));
        if(rows.length<3)return false;
        assert(rows.length===3,'unexpected extra stable run');
        const records=await Promise.all(rows.map(row=>ask('run_record',{runId:row.id})));
        if(records.some(row=>row.publicationDeferred||row.rows>0&&!row.artifactIds?.length))return false;
        assert(records.every(row=>row.source==='paired-selected-routine'),'unexpected original source');
        if(records.some(x=>!['completed','stopped','failed'].includes(x.state)))return false;
        assert(records.filter(x=>x.state==='completed').length===1&&records.filter(x=>x.state==='stopped').length===2,'wrong actual terminal outcomes');
        const complete=records.find(x=>x.state==='completed');
        assert(complete.id===firstArchive.id&&complete.rows===8&&complete.shutdown==='commands-sent','actual complete mixed SMU time/DC 2x2x2 rows');
        assert(stable(await fullOriginalRecord(complete))===stable(firstArchive.value),'exact first full original record and raw table history unchanged');
        const normal=await exactTimeData(complete,'DO');assert(normal.tables===2&&normal.count===4,'normal actual time raw values');
        // Stop request is the second issued run. Project-switch cancellation
        // is third; include its real captured RD prefix only if available.
        const stopped=records.filter(x=>x.state==='stopped');
        assert(stopped.some(x=>x.rows===1&&x.shutdown==='commands-sent'),'at least explicit stop preserves actual one-row RD archive');
        for(const row of records){
          await fullOriginalRecord(row);
          if(row.state==='stopped'&&row.rows>0){
            assert(row.rows===1&&row.shutdown==='commands-sent','no invented extra stopped samples');const partial=await exactTimeData(row,'RD');
            assert(partial.tables===1&&partial.count===1,'real partial RD row source and raw values preserved');
          }
        }
        return true;
      },45000);
      await until('native scoped journal fully retired',()=>probe('peer-scope-idle'),45000);
      for(const [i,id] of previousIds.entries())assert(JSON.stringify(await raw(id))===priorBytes[i],'original raw unchanged');
      const stats=await queryDevice('identityStats');
      assert(stats.rejected===0&&stats.systemStarts>=3&&stats.pointReads===4&&stats.zero>0&&stats.timeStarts>=3&&stats.timeDoTables===2&&stats.timeRdRows>=3&&stats.timeStops>=1,'real finite synthetic fixed-time and DC transcript, actual ME4');
      await probe('peer-brand-original-reopened');
      const report={archived:3,completed:1,stopped:2,legacyUnchanged:true,rows:8,inventory:stats.inventories,systemStarts:stats.systemStarts,pointReads:stats.pointReads,zero:stats.zero,timeTables:stats.timeDoTables,timeRdRows:stats.timeRdRows,timeStops:stats.timeStops,actualPartialPreserved:true,firstArchiveUnchanged:true};
      await invoke('top_fixture_report',{passed:true,message:'BRANDED_PRODUCT_SUMMARY '+JSON.stringify(report)+'\nPASS native paired branded provider: explicit independent purposes'});
      return;
    }
    await until('native client detached',()=>probe('peer-scope-idle'),30000);
    await invoke('top_fixture_report',{passed:true,message:'PASS native paired branded receiver: explicit independent purposes'});
 }catch(error){await invoke('top_fixture_report',{passed:false,message:'FAIL actual branded paired '+(provider?'provider':'receiver')+' stage='+stage+': '+String(error?.message||error).slice(0,180)});}
})();
