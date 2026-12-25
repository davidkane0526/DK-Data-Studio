// Hosted-only: real Pulse owner, real isolated candidate and native durable startup.
(async()=>{
'use strict';
const id='com.dkds.tools.pulse-sampler',activity='pulse-sampler-tool',pending=globalThis.__DKDS_SIGNED_PULSE_PROOF;
const bridge=window.DKDSTauriActivityHost,invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,timeout=45000){const until=Date.now()+timeout;while(Date.now()<until){const value=await fn();if(value)return value;await sleep(100);}throw Error(label+' timed out');}
const manager=()=>window.DKDSPlugins?.manager,plugin=()=>manager()?.get(id);
// Actual known synthetic data, never instrumentation data. The signed
// task worker sees exactly the same three waveform boundary samples as
// a normal user source; physical buttons are verified by the native fixture.
async function configureSyntheticCopy(call,domain,wave){
 const copyTimes=wave.time.slice(0,3),copySourceId='signed-pulse-copy-synthetic';
 if(copyTimes.length!==3||wave.voltage[0]!==0||wave.voltage[2]!==0)throw Error('Synthetic clipboard waveform fixture changed');
 if(await call('data.artifacts.get',{id:copySourceId}))throw Error('Synthetic clipboard source must be new');
 await call('data.artifacts.upsert',{artifact:window.DKDSData.createTable({id:copySourceId,name:'Synthetic Pulse clipboard witness',semanticType:'science.transport.iv',metadata:{synthetic:true,importedSource:true,dataAssignments:[id]},source:{name:'Synthetic Pulse clipboard witness',path:'synthetic://pulse-copy-fixture.csv'},columns:[
   {id:'t',key:'t',name:'Time',unit:'s',role:'x',values:copyTimes},
   {id:'I',key:'I',name:'Current',unit:'A',role:'y',values:[2,3,4]}
 ]})});
 const sourceCatalog=window.DKDSCapabilities?.localProxy?.('core.data-sources');
 const matches=(sourceCatalog?.list?.({consumer:id})||[]).filter(row=>row.artifactId===copySourceId);
 if(matches.length!==1||matches[0].points!==3||!matches[0].assignments?.includes(id))throw Error('Exact synthetic imported source not in actual main source catalog');
 await domain.invoke('setAnalysis',{sourceId:copySourceId,timeKey:'t',currentKey:'I',trimLeft:0,trimRight:0,xMode:'readVoltage',yMode:'readCurrent'});
}
async function clickSyntheticCopy(){
 const extracted=await invoke('top_fixture_report',{passed:false,message:'',focusRole:'pulse-sampler-extract'});
 if(!extracted.foreground||!extracted.documentFocus)throw Error('Actual synthetic extraction was not clicked');
 let last;
 await wait('actual synthetic extraction result',async()=>{
   last=await invoke('top_fixture_report',{passed:false,message:'',focusRole:'pulse-sampler-copy-diagnostic'}).catch(()=>null);
   return last?.table===true&&last.rows===2&&last.header===true&&last.values===true?last:null;
 }).catch(()=>{
   const codes=['extracted','extracting','no-source','trim','boundary','task-unavailable','task-error','ready','other'];
   const summary=Object.fromEntries(['source','time','current','trimLeft','trimRight','table','header','values'].map(k=>[k,last?.[k]===true]));
   summary.rows=Number.isInteger(last?.rows)&&last.rows>=0&&last.rows<=3?last.rows:null;
   summary.status=codes.includes(last?.status)?last.status:'unavailable';
   throw Error('Synthetic signed Pulse copy result not ready: '+JSON.stringify(summary));
 });
 const copied=await invoke('top_fixture_report',{passed:false,message:'',focusRole:'pulse-sampler-copy-result'});
 if(!copied.foreground||!copied.documentFocus)throw Error('Actual synthetic Copy result was not clicked');
 await sleep(250);
}
try{
 await wait('real Pulse main factory',()=>document.readyState==='complete'&&plugin()?.active===true&&bridge?.main);
 if(pending.reopen){
  if(plugin().version!==pending.version)throw Error('durable selected Pulse main factory mismatch');
  if(pending.copyProof){
   const call=(name,args)=>window.DKDSKernel.call(name,args,{source:'view'});
   const scope=window.DKDSServices.createScope('hosted.pulse.selected-copy-proof',{dependencies:[id]});
   const domain=scope.domain.connect(id+'/live');
   try{
    const wave=await domain.invoke('generate',{channel:'Vd',parameters:{voltageMax:4,voltageStep:.5,voltageRead:0,pulseTime:.05,readTime:.05,timeShift:0,cycle:3,ratio:1}});
    if(wave.time.length!==181||wave.time.at(-1)!==9.05||!await domain.invoke('addSegment',{channel:'Vd'}))throw Error('Selected signed Pulse waveform not active');
    await configureSyntheticCopy(call,domain,wave);
   }finally{scope.dispose();}
  }
  // Actual selected dedicated child construction is native-gated by the
  // startup activation acknowledgement, not by JS version text alone.
  if(await window.DKDSPlugins.activities.set(activity)!=='window')throw Error('selected signed child did not open after restart');
  await wait('selected signed native owner',()=>bridge.hasSessions());
  const catalog=await invoke('activity_signed_bundled_startup',{request:{operation:'list'}});
  if(catalog.digest!==pending.packageDigest||catalog.trialIds.length)throw Error('restart selector not confirmed');
  if(pending.copyProof){
   const focus=await wait('signed Pulse selected native focus',()=>invoke('top_fixture_report',{passed:false,message:'',focusRole:activity}).catch(()=>null));
   if(!focus.foreground||!focus.documentFocus)throw Error('Signed Pulse selected owner not physically focused');
   await clickSyntheticCopy();
   await invoke('top_fixture_report',{passed:true,message:'PASS real public signed Pulse selected startup synthetic actual Extract and Copy controls clicked.'});
  }else{
   await sleep(4000); // runner independently requires exact Ready
   await invoke('top_fixture_report',{passed:true,message:'PASS real signed Pulse startup main activation and selected native child open.'});
  }
  return;
 }
 if(plugin().version===pending.version)throw Error('pending signed revision leaked into original startup');
 const call=(name,args)=>window.DKDSKernel.call(name,args,{source:'view'});
 const rowId='signed-pulse-protected-'+pending.version;
 if(await call('data.artifacts.get',{id:rowId}))throw Error('Synthetic proof row must be new.');
 const table=window.DKDSData.createTable({id:rowId,name:'Synthetic Pulse witness',semanticType:'science.transport.iv',metadata:{synthetic:true},columns:[
 {id:'t',key:'t',name:'Time',unit:'s',role:'x',values:[0,1,2]},{id:'I',key:'I',name:'Current',unit:'A',role:'y',values:[1,3,5]}]});
 await call('data.artifacts.upsert',{artifact:table});
 if(pending.product){
  if(bridge.hasSessions())throw Error('Product proof must begin unopened');
  await wait('ordinary manager UI',()=>window.DKDSPluginManagerUI&&window.DKDSTauriPluginStageHost?.signedPulse?.productAvailable===true);
  const beforeActivity=window.DKDSPlugins.activities.active();
  let realDomain=null,legacySegments=null,proofScope=null;
  // Native serde checkpoint transport may reorder object members. Preserve
  // every value and array index; compare object members in canonical order.
  const canonical=value=>Array.isArray(value)?value.map(canonical):
   value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const savedSegments=()=>{
   // The Core serializer namespaces first by plugin ID and then by its
   // registered slice ID. Inspect the exact persisted segment, not a view.
   const slice=window.DKDSPlugins.project.serialize({}, {onlyPlugin:id,strict:true})[id]?.['pulse-sampler-tool'];
   const segments=slice?.channels?.Vd?.segments;
   if(!Array.isArray(segments)||segments.length!==1||segments[0]?.time?.length!==241||segments[0]?.voltage?.length!==241)
      throw Error('Expected exactly one persisted legacy synthetic segment');
   return JSON.stringify(canonical(segments));
  };
  const cycleParams={voltageMax:4,voltageStep:.5,voltageRead:0,pulseTime:.05,readTime:.05,timeShift:0,cycle:3,ratio:1};
  if(pending.realFeed){
   // A disposable synthetic old fragment must survive exact native owner
   // adoption. This invokes only the normal local waveform domain, no
   // hardware, task extraction or measurement artifact mutation.
   proofScope=window.DKDSServices.createScope('hosted.pulse.feed-proof',{dependencies:[id]});
   realDomain=proofScope.domain.connect(id+'/live');
   const oldWave=await realDomain.invoke('generate',{channel:'Vd',parameters:cycleParams});
   if(oldWave.time.length!==241||oldWave.time.at(-1)!==12.05||!await realDomain.invoke('addSegment',{channel:'Vd'}))throw Error('Released baseline waveform contract changed');
   legacySegments=savedSegments();
  }
  window.DKDSPluginManagerUI.open();
  // Ordinary search narrows the visible manager before the physical update
  // witness. No update/confirmation action is invoked by the fixture.
  const search=await wait('ordinary plugin manager search',()=>document.querySelector('#pluginManagerSearch'));
  search.value=id;search.dispatchEvent(new Event('input',{bubbles:true}));
  await wait('only the exact Pulse manager card is visible',()=>{
   const cards=[...document.querySelectorAll('#pluginManagerList [data-plugin-id]')];
   return cards.length===1&&cards[0].dataset.pluginId===id;
  });
  let clickStage=null;
  window.addEventListener('dkds:status-changed',event=>{
   if(!clickStage)return;
   const message=String(event.detail?.message||'');
   const step=message.startsWith('检查插件更新失败：')?'ui-failed':message==='插件已是最新版本。'?'ui-current':null;
   if(step)void invoke('top_fixture_report',{passed:false,message:clickStage+':'+step,focusRole:'signed-pulse-product-trace'}).catch(()=>{});
  });
  async function click(stage){
   clickStage=stage;
   const selector='[data-plugin-id="'+id+'"] .plugin-signed-pulse-update-btn';
   // Manager renders may synchronously replace a button while an awaited
   // predicate resumes. Capture a real current geometry in the same turn,
   // after the ordinary viewport settles; never re-read a detached node.
   let clicked=null,last=null,stableSince=0;
   const trace=step=>invoke('top_fixture_report',{passed:false,message:stage+':'+step,focusRole:'signed-pulse-product-trace'});
   const observe=event=>{
    if(!event.isTrusted)return;
    const target=event.target.closest?.(selector);
    if(target?.isConnected&&!target.disabled&&target===document.querySelector(selector)){
     clicked=target;void trace('trusted-click').catch(()=>{});
    }else void trace('other-click').catch(()=>{});
   };
   document.addEventListener('click',observe,true);
   try{
    await wait('visible stable Pulse manager action',async()=>{
     const b=document.querySelector(selector);if(!b||b.disabled||!b.isConnected){last=null;return false;}
     const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
     if(r.width<=20||r.height<=10||x<=0||x>=innerWidth||y<=0||y>=innerHeight||!b.contains(document.elementFromPoint(x,y))){
      b.scrollIntoView({block:'nearest',behavior:'instant'});last=null;return false;
     }
     const geometry={stage,x,y,width:innerWidth,height:innerHeight,scale:devicePixelRatio};
     const identity=JSON.stringify(geometry);
     if(last?.button!==b||last?.identity!==identity){last={button:b,identity};stableSince=performance.now();return false;}
     if(performance.now()-stableSince<500)return false;
     await invoke('top_fixture_report',{passed:false,message:identity,focusRole:'hot-update-click'});
     return true;
    });
    return await wait('physical '+stage+' click',()=>clicked);
   }finally{document.removeEventListener('click',observe,true);}
  }
  const cancelledButton=await click('bad');
  await wait('cancel leaves no selected or pending new version',async()=>{
   const button=document.querySelector('[data-plugin-id="'+id+'"] .plugin-signed-pulse-update-btn');
   if(!button||button===cancelledButton||button.disabled)return false;
   const check=await invoke('activity_signed_bundled_startup',{request:{operation:'check'}});
   return check.version===pending.version&&check.approved!==true&&!bridge.hasSessions()&&plugin().version!==pending.version;
  });
  await click('good');
  const terminal=new Set(['rollback','deferred-unsupported','deferred-active','reconcile-required']);
  const reasonCodes=new Set(['no-open-owner','owner-unavailable','multiple-owners','candidate-failed','owner-busy','unsupported-lifecycle','native-preflight-deferred','stage-receipt-unavailable','candidate-rollback-unconfirmed','candidate-presentation-unconfirmed','owner-release-unconfirmed','old-owner-retirement-unconfirmed','registry-receipt-unconfirmed','native-receipt-unavailable','approved-restart-requested','approved-restart-unavailable','different-update-pending']);
  const diagnosticPhases=new Set(['prepare','checkpoint','native-stage','child-ready','main-factory','main-ack','verify-checkpoint','child-commit','native-publish']);
  await wait('automatic exact signed owner activation',()=>{
   const p=plugin();if(p?.version===pending.version)return true;
   if(terminal.has(p?.hotUpdateState)){
    const diag=p.hotUpdateProofDiagnostic||{};
    throw Error('automatic product result '+p.hotUpdateState+'/'+(reasonCodes.has(p.hotUpdateReason)?p.hotUpdateReason:'other')+
      ';phase='+(diagnosticPhases.has(diag.phase)?diag.phase:'none')+';owner='+String(bridge.hasSessions()));
   }
   return false;
  });
  await wait('transient owner automatically retired',()=>!bridge.hasSessions());
  const final=await invoke('activity_signed_bundled_startup',{request:{operation:'list'}});
  const saved=await call('data.artifacts.get',{id:rowId});
  if(final.digest!==pending.packageDigest||final.trialIds.length||window.DKDSPlugins.activities.active()!==beforeActivity||JSON.stringify(saved?.columns?.find(c=>c.id==='I')?.values)!=='[1,3,5]')throw Error('Automatic product update changed selected project or protected row');
  if(pending.realFeed){
   const newWave=await realDomain.invoke('generate',{channel:'Vd',parameters:cycleParams});
   const sameSegments=savedSegments()===legacySegments;
   if(newWave.time.length!==181||newWave.voltage.length!==181||newWave.time.at(-1)!==9.05)
      throw Error('Real signed Pulse generated synthetic waveform count='+newWave.time.length+'/'+newWave.voltage.length+'; end='+newWave.time.at(-1)+'; savedEqual='+sameSegments);
   if(!sameSegments)throw Error('Real signed Pulse generated expected 181/181; end=9.05; canonical saved synthetic segment equality=false');
   await configureSyntheticCopy(call,realDomain,JSON.parse(legacySegments)[0]);
   proofScope.dispose();
   // Reopen the real native selected revision after the transient update
   // owner was retired. Native fixture focuses only the unique Ready owner.
   if(await window.DKDSPlugins.activities.set(activity)!=='window')throw Error('Real signed Pulse observation child did not open');
   const focus=await wait('signed Pulse native focus',()=>invoke('top_fixture_report',{passed:false,message:'',focusRole:activity}).catch(()=>null));
   if(!focus.foreground||!focus.documentFocus)throw Error('Signed Pulse owner not physically focused');
   const observe=async(semantic,role,names)=>{
     let last;
     const tree=await wait('signed Pulse exact read-only '+semantic,async()=>{
       const r=last=await call('ui.controls.tree',{renderer:'focused',semantic,limit:2,includeOffscreen:true});
       return r?.selection==='focused'&&r.frame?.activity===activity&&r.nodes?.length===1&&
         r.nodes[0].role===role&&r.nodes[0].semantic?.staticControl===semantic&&names.includes(r.nodes[0].name)?r:null;
     }).catch(()=>{
       const reasons=['no-current-project','observer-unavailable','no-verified-observation-owner','focus-or-window-changed',
         'no-focused-owned-window','focused-window-not-owned','focused-window-not-bundled-or-project-changed',
         'unknown-static-semantic-filter','focus-changed-or-observer-busy','no-verified-response','project-changed',
         'no-verified-project-scope','project-scope-changed','native-observer-unavailable'];
       const node=last?.nodes?.[0];
       throw Error('Signed Pulse static observation '+semantic+
         '; focused='+String(last?.selection==='focused')+
         '; unavailable='+String(last?.state==='unavailable')+
         '; reason='+(reasons.includes(last?.reason)?last.reason:'other')+
         '; pulseFrame='+String(last?.frame?.activity===activity)+
         '; nodes='+Math.min(3,last?.nodes?.length||0)+
         '; roleMatch='+String(node?.role===role)+
         '; keyMatch='+String(node?.semantic?.staticControl===semantic)+
         '; nameMatch='+String(names.includes(node?.name)));
     });
     if([...tree.nodes,...(tree.ancestors||[])].some(n=>['invoke','value','controlRef','windowId','itemId'].some(k=>Object.hasOwn(n,k))||
       Object.keys(n.semantic||{}).some(k=>k!=='staticControl')))throw Error('Signed Pulse observation disclosed non-static data or action');
   };
   await observe('window.close','button',['关闭窗口','Close window']);
   await observe('pulse-sampler.analysis.extract','button',['提取稳态电流','Extract steady current']);
   await observe('pulse-sampler.analysis.source','combobox',['工程数据','Project data']);
   await clickSyntheticCopy();
   const closed=await wait('unmounted parameter returns no stale geometry',async()=>{
     const r=await call('ui.controls.tree',{renderer:'focused',semantic:'pulse-sampler.preview.generate',limit:2,includeOffscreen:true});
     return r?.selection==='focused'&&r.frame?.activity===activity&&r.nodes?.length===0?r:null;
   });
   if(closed.ancestors?.length)throw Error('Unmounted parameter supplied a stale control ancestor');
   const shown=await invoke('top_fixture_report',{passed:false,message:'',focusRole:'pulse-sampler-parameters'});
   if(!shown.foreground||!shown.documentFocus)throw Error('Exact native Parameters control not clicked');
   await observe('pulse-sampler.preview.generate','button',['生成预览','Preview']);
   await observe('pulse-sampler.parameter.voltage-max','spinbutton',['脉冲电压上限','Pulse limit']);
   await invoke('top_fixture_report',{passed:true,message:'PASS real Pulse manager Check, native Cancel and Update, automatic hidden owner, actual public signed 1.9.34 fixed cycle waveform and unchanged saved synthetic old segment. Selected signed native focused button and field read-only. Unmounted empty, Parameters actual click, analysis and designer controls observed. Synthetic actual Extract and Copy controls clicked.'});
  }else await invoke('top_fixture_report',{passed:true,message:'PASS real Pulse manager Check, native Cancel and Update, automatic hidden owner, durable signed selection and transient retirement.'});
  return;
 }
 if(await window.DKDSPlugins.activities.set(activity)!=='window')throw Error('real old Pulse dedicated window did not open');
 await wait('real owner transport',()=>bridge.hasSessions());
 // This exact digest and version were obtained by the native disposable
 // signer fixture, not a renderer-selected package or a production key.
 let result;
 await wait('actual Pulse candidate lifecycle',async()=>{
  result=await bridge.updateDedicatedPlugin(id,{version:pending.version,packageDigest:pending.packageDigest});
  if(result?.state==='applied')return true;
  if(['rollback','reconcile-required'].includes(result?.state))throw Error('candidate '+JSON.stringify(result));
  return false;
 });
 const final=await invoke('activity_signed_bundled_startup',{request:{operation:'list'}});
 if(final.digest!==pending.packageDigest||final.trialIds.length||plugin().version!==pending.version)throw Error('main factory durable publication mismatch');
 const saved=await call('data.artifacts.get',{id:rowId});
 if(JSON.stringify(saved?.columns?.find(c=>c.id==='I')?.values)!=='[1,3,5]')throw Error('protected synthetic data changed');
 await invoke('top_fixture_report',{passed:true,message:'PASS real signed Pulse isolated native child and main factory CAS, protected synthetic data unchanged.'});
}catch(error){await invoke('top_fixture_report',{passed:false,message:'Signed Pulse real WebView proof: '+(error?.message||error)});}
})();
