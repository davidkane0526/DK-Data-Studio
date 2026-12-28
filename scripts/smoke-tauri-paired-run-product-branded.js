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
 const resume=globalThis.__dkdsNativeZipQaPhase==='mcp-peer-product-branded-recovery-resume';
 const provider=resume||globalThis.__dkdsNativeZipQaPhase==='mcp-peer-product-branded-provider';
 const cmd=request=>invoke('paired_peer',{request}),probe=probe=>invoke('mcp_fixture_probe',{probe});
 const kernel=(operation,input={})=>window.DKDSKernel.call(operation,input,{source:'view'});
 const tabs=()=>document.querySelector('#projectTabs .project-tab.selected');
 const owner=()=>window.__DKDSNativeProjectScope?.();
 let stage='actual-startup',rpcId=0,priorOwner,priorBytes=[];
 const ask=async(name,args={})=>{
    const {result,error}=await window.DKDSMcpRuntime.handle(JSON.stringify({jsonrpc:'2.0',id:++rpcId,method:'tools/call',params:{name:'dkts_'+name,arguments:args}}));
    assert(!error&&result&&!result.isError,'local fixture preparation API '+name);
    return result.structuredContent;
 };
 const queryDevice=action=>invoke('device_fixture',{request:{action,projectTabId:tabs()?.dataset?.tabId}});
 const previousIds=['paired-brand-original-fixture-a','paired-brand-original-fixture-b'];
 const raw=async id=>kernel('data.artifacts.get',{id});
 // Only the disposable fixture's actual original measurement raw tables,
 // no arbitrary data or user profile. Root render timestamps may be
 // regenerated on ordinary project restoration (sameAppendArtifact ignores
 // only those root fields); all original values/units/metadata are covered.
 const canonical=v=>{
  if(v===null)return ['null'];
  if(typeof v==='number')return ['number',Object.is(v,-0)?'-0':String(v)];
  if(typeof v==='string'||typeof v==='boolean')return [typeof v,v];
  if(Array.isArray(v)||ArrayBuffer.isView(v))return ['sequence',Array.from(v,canonical)];
  if(v&&typeof v==='object')return ['object',Object.keys(v).sort().map(k=>[k,canonical(v[k])])];
  return ['undefined'];
 };
 // Read-only diagnostics, no raw values, IDs, project names or capability
 // secrets in CI logs. A missing AI slice is distinguished from lost raw
 // tables, mismatched original owner, invalid metadata and changed digest.
 let lastRestartObservation='',restartOwner='',restartUi='';
 function restartTrace(row){
   if(!resume)return;
   const line=JSON.stringify(row);if(line===lastRestartObservation)return;
   lastRestartObservation=line;console.log('BRANDED_PRODUCT_TRACE archive-restart-observation '+line);
 }
 async function originalArchiveDigest(expectedDigest=null){
   const context=await ask('context'),rows=context.runs.filter(x=>/^dkts-routine-paired-[a-f0-9]{32}$/.test(x.id));
   const observation={aiRuns:rows.length,aiValid:0,rawTables:0,rawRows:0,digestMatch:false};
   if(resume){
    const descriptors=await kernel('data.artifacts.list',{kind:'data.table'});
    const tables=descriptors.filter(t=>typeof t.id==='string'&&/^dkts:kxci:dkts-routine-paired-[a-f0-9]{32}(?:-|$)/.test(t.id));
    observation.rawTables=tables.length;
    observation.rawRows=tables.reduce((n,t)=>n+(Number.isSafeInteger(t.rowCount)?t.rowCount:0),0);
   }
   const invalid=()=>{restartTrace(observation);return null;};
   if(rows.length!==2)return invalid();
   const records=await Promise.all(rows.map(row=>ask('run_record',{runId:row.id})));
   const valid=x=>!x.publicationDeferred&&x.source==='paired-selected-routine'&&x.state==='completed'&&x.rows===8&&x.shutdown==='commands-sent'&&x.artifactIds?.length;
   observation.aiValid=records.filter(valid).length;
   if(observation.aiValid!==2)return invalid();
   const witnesses=[];
   for(const row of records.sort((a,b)=>a.id.localeCompare(b.id,'en'))){
    const tables=[];
    for(const id of row.artifactIds){
     const table=await raw(id);if(!table||table.kind!=='data.table'||table.metadata?.rawInstrumentResponse!==true)return invalid();
     const {createdAt,updatedAt,...exact}=table;tables.push(exact);
    }
    // dkts_run_record returns the stored detailed row, including instrument
   // trace and receipt fields, without recomputing live state. Compare all.
   witnesses.push({record:row,tables});
   }
   const bytes=new TextEncoder().encode(JSON.stringify(canonical({projectId:owner()?.projectId,witnesses})));
   const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
   observation.digestMatch=expectedDigest!==null&&digest===expectedDigest;restartTrace(observation);return digest;
 }
 try{
    await until('Actual owner ready',()=>window.DKDSKernel&&window.DKDSData&&tabs()&&owner()?.mount>0);
    if(provider){
      assert(window.DKDSProduct?.appId==='studio.dk.test'&&window.DKDSProduct?.protectExistingData===true,'actual DKTS brand/protected data identity');
      await until('Actual selected signed renderer capability .9002',()=>document.querySelector('#dktsKeithley4200Page [data-dkts-nav]')&&window.DKDSCapabilities?.get?.('dkts.paired-test-context')?.version==='0.8.9002');
      // Native identity must report the actual selected .9002, not the .290
      // baseline or a fallback. Actual production route binds this digest.
      const signed=await invoke('official_dkts_plugin',{request:{operation:'list'}});
      assert(signed?.fallback==null&&signed?.trialIds?.length===0&&signed?.packages?.length===1&&signed.packages[0].manifest?.version==='0.8.9002','actual signed selected fixture version');
      await until('Full recovery initialized',async()=>{const s=await ask('status');return s.workspaceEditBlocker===null});
      if(resume){
        stage='restart-exact-original-archive';
        const expectedDigest=await probe('peer-brand-recovery-witness-read');
        assert(typeof expectedDigest==='string'&&/^[a-f0-9]{64}$/.test(expectedDigest),'bounded original archive witness');
        const initialDiagnosis=await cmd({action:'mcp_run_recovery'});
        restartOwner=JSON.stringify({state:initialDiagnosis.state,stage:initialDiagnosis.stage,currentProjectMatch:initialDiagnosis.currentProjectMatch===true,runLinked:initialDiagnosis.runLinked===true,archiveRecoveryEligible:initialDiagnosis.archiveRecoveryEligible===true});
        await until('actual old project and measurement archive restored',async()=>await originalArchiveDigest(expectedDigest)===expectedDigest,90000);
        const idle=await ask('status');
        assert(!idle.run?.running,'no actual run after recovery restart');
        const unsupportedDevice=await queryDevice('identityStats').then(()=>false,()=>true);
        assert(unsupportedDevice,'recovery resume cannot invoke the synthetic device fixture');
        const diagnosis=await cmd({action:'mcp_run_recovery'});
        assert(diagnosis.state==='pending'&&diagnosis.stage==='terminal-archive-pending'&&diagnosis.counts.pending===1&&
          diagnosis.currentProjectMatch===true&&diagnosis.runLinked===true&&diagnosis.archiveRecoveryEligible===true,'exact V2 original archive native recovery target');
        const support=await cmd({action:'mcp_status'});
        assert(support.runControlVerifiedArchiveRecoverySupported===true&&!support.serving&&!support.client,'actual signed recovery feature, no remote listener');
        const menu=document.getElementById('manageMenu');
        const leaf=await until('actual MCP settings command',()=>[...menu.querySelectorAll('button')].find(b=>b.textContent.trim()==='AI Agent / MCP…'));
        document.getElementById('manageMenuBtn').click();leaf.click();
        const purpose=await until('actual recovery purpose UI',()=>{const x=document.getElementById('dkaiPeerMcpPurpose');return x&&[...x.options].some(o=>o.value==='selected-routine')?x:null});
        purpose.value='selected-routine';purpose.dispatchEvent(new Event('change',{bubbles:true}));
        const button=await until('actual local recovery diagnosis button',()=>{const b=document.getElementById('dkaiPeerMcpRecovery');return b&&!b.disabled&&b.getClientRects().length?b:null});
        // The harness clicks the actual trusted UI. Observe only fixed
        // controls and safe booleans to distinguish click delivery, native
        // diagnosis, DOM presentation, and UIA visibility. No synthetic
        // action, no mutation of the product's actual diagnosis or consent.
        let diagnosisClicks=0,verifyClicks=0,everEligible=false,everMatched=false;
        const afterTrustedClick=event=>{
         if(event.isTrusted!==true)return;
         const target=event.target?.closest?.('button');
         if(target?.id==='dkaiPeerMcpRecovery')diagnosisClicks++;
         if(target?.id==='dkaiPeerMcpRecoverArchive')verifyClicks++;
        };
        document.addEventListener('click',afterTrustedClick,{capture:true});
        const readUI=()=>{
         const recover=document.getElementById('dkaiPeerMcpRecoverArchive');
         const status=document.getElementById('dkaiPeerMcpRecoveryState')?.textContent||'';
         const matched=status.includes('当前工程匹配'),eligible=!!recover&&!recover.disabled&&recover.getClientRects().length>0&&!recover.classList.contains('hidden');
         everMatched||=matched;everEligible||=eligible;
         const ui={diagnosisClicks,verifyClicks,everMatched,everEligible,diagnosisBusy:button.disabled,
          selectedRoutine:purpose.value==='selected-routine',status:matched?'matched':status.includes('正在诊断')?'diagnosing':status.includes('暂不可用')?'unavailable':status?'other':'blank',
          visible:!!recover&&recover.getClientRects().length>0,enabled:!!recover&&!recover.disabled};
         restartUi=JSON.stringify(ui);return ui;
        };
        button.scrollIntoView({block:'center'});await probe('peer-brand-recovery-ui-ready');
        stage='actual-first-recovery-ui-controls';
        try{await until('actual first trusted diagnostic and verified archive controls',()=>{readUI();return diagnosisClicks===1&&verifyClicks===1&&everEligible},25000);}
        catch(error){
         readUI();const row=await cmd({action:'mcp_run_recovery'}).catch(()=>null),scope=await cmd({action:'mcp_status'}).catch(()=>null);
         restartOwner=JSON.stringify({state:row?.state,stage:row?.stage,currentProjectMatch:row?.currentProjectMatch===true,archiveRecoveryEligible:row?.archiveRecoveryEligible===true,verifiedArchiveRecoverySupported:scope?.runControlVerifiedArchiveRecoverySupported===true,serving:!!scope?.serving});
         throw error;
        }finally{document.removeEventListener('click',afterTrustedClick,{capture:true});}
        stage='actual-local-native-original-archive-recovery';
        await until('actual confirmed local recovery',async()=>{
          const row=await cmd({action:'mcp_run_recovery'});return row.state==='ready'&&row.counts.pending===0;
        },90000);
        assert(await originalArchiveDigest()===expectedDigest,'original historical and interrupted-ACK raw values unchanged');
        assert(!(await ask('status')).run?.running,'recovery did not launch new local run');
        const after=await cmd({action:'mcp_status'});assert(!after.serving&&!after.client,'recovery did not open remote endpoint');
        await probe('peer-brand-recovery-complete');
        await until('actual native recovery WAL check complete',()=>probe('peer-brand-recovery-finish'),60000);
        await invoke('top_fixture_report',{passed:true,message:'BRANDED_ARCHIVE_RECOVERY_PROOF '+JSON.stringify({sameOriginalRaw:true,records:2,rows:16,deviceFixtureDenied:true,newMeasurement:false,remoteClosed:true})+'\nPASS native paired archive recovery: actual original signed read-only archive'});
        return;
      }
      stage='saved-test-fixture';
      const cursor=({tabId,revision})=>({tabId,revision});
      const list=()=>ask('device_list');
      const initial=await list();
      assert(initial.devices.length&&initial.tabId===tabs().dataset.tabId,'exact current original tab');
      const first=await ask('routine_create',{...cursor(initial),deviceId:initial.devices[0].id,templateId:'dc',name:'Synthetic paired routine',loops:2});
      const second=await ask('page_create',{...cursor(await list()),routineId:first.routineId,templateId:'dc',name:'Synthetic point stage'});
      for(const [row,kind] of [[first,'optimized'],[second,'point-by-point']]){
        await ask('page_edit',{pageId:row.pageId,set:{type:kind,'dc.strategy.onLimit':'stop','dc.terminals.D.segments.0.start':'0','dc.terminals.D.segments.0.stop':'0.1','dc.terminals.D.segments.0.step':'0.1'}});
      }
      const before=await list();
      assert(before.pages.filter(p=>p.routineId===first.routineId).length===2&&Number(before.routines.find(r=>r.id===first.routineId)?.loops)===2,'exact saved two-stage recipe');
      const persisted=window.DKDSPlugins.project.serialize({}, {onlyPlugin:'com.dkts.keithley-4200'})['com.dkts.keithley-4200']?.settings;
      assert(persisted?.activeRoutineId===first.routineId&&persisted.pages.filter(x=>x.routineId===first.routineId).length===2,'actual selected saved native recipe');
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
      assert(window.__DKDSPairedRoutineMountEnabled===true&&window.__DKDSPairedBrandProofDiagnostic===true&&typeof window.__DKDSPairedRoutineScopeAccept==='function','actual native private host mounted');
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
      if(provider&&await probe('peer-brand-recovery-pause-ready')){
        // Actual local native archive callback has arrived, but the exact
        // provider's WAL ACK is deliberately not written before process kill.
        assert(owner()?.projectId===priorOwner.projectId,'original project still current');
        const original=await until('actual durable old and second original raw proof',()=>originalArchiveDigest(),15000);
        for(const [i,id] of previousIds.entries())assert(JSON.stringify(await raw(id))===priorBytes[i],'existing original data unchanged before crash');
        const stats=await queryDevice('identityStats');assert(stats.rejected===0&&stats.systemStarts===4&&stats.pointReads===8&&stats.zero>0,'two actual finite synthetic routines only');
        await probe('peer-brand-recovery-witness:'+original);
        // Native host is about to be killed by the disposable Windows
        // harness; it must not report success or dispatch another test.
        await new Promise(()=>{});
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
        await probe('peer-scope-project-switched');switched=true;
      }
      if(await probe('peer-scope-finish'))return true;
      return false;
    },180000);
    const detached=await cmd({action:'mcp_status'});assert(!detached.serving&&!detached.client,'scope endpoints retired');
    if(provider){
      assert(switched&&busyWindow===2,'real long-test busy windows and actual native owner switch');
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
        assert(complete.rows===8&&complete.shutdown==='commands-sent','actual complete 2x2x2 rows');
        for(const row of records)for(const id of row.artifactIds??[]){
          const table=await raw(id);
          assert(table&&table.kind==='data.table'&&table.metadata?.rawInstrumentResponse===true,'actual raw table durable references');
        }
        return true;
      },45000);
      await until('native scoped journal fully retired',()=>probe('peer-scope-idle'),45000);
      for(const [i,id] of previousIds.entries())assert(JSON.stringify(await raw(id))===priorBytes[i],'original raw unchanged');
      const stats=await queryDevice('identityStats');
      assert(stats.rejected===0&&stats.systemStarts>=2&&stats.pointReads>=4&&stats.zero>0,'real finite fake KXCI transcript');
      await probe('peer-brand-original-reopened');
      const report={archived:3,completed:1,stopped:2,legacyUnchanged:true,rows:8,inventory:stats.inventories,systemStarts:stats.systemStarts,pointReads:stats.pointReads,zero:stats.zero};
      await invoke('top_fixture_report',{passed:true,message:'BRANDED_PRODUCT_SUMMARY '+JSON.stringify(report)+'\nPASS native paired branded provider: explicit independent purposes'});
      return;
    }
    await until('native client detached',()=>probe('peer-scope-idle'),30000);
    await invoke('top_fixture_report',{passed:true,message:'PASS native paired branded receiver: explicit independent purposes'});
 }catch(error){const diagnostic=resume?'\nBRANDED_PRODUCT_TRACE archive-restart-owner '+restartOwner+'\nBRANDED_PRODUCT_TRACE archive-restart-observation '+lastRestartObservation+'\nBRANDED_PRODUCT_TRACE archive-restart-controls '+restartUi:'';await invoke('top_fixture_report',{passed:false,message:'FAIL actual branded paired '+(provider?'provider':'receiver')+' stage='+stage+': '+String(error?.message||error).slice(0,180)+diagnostic});}
})();
