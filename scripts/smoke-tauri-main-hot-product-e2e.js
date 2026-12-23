// Actual packaged DKTS .264 -> .265 hosted signed main update; disposable only.
(async()=>{
'use strict';
const id='com.dkts.keithley-4200',activity='dkts-keithley-4200',bridge=window.DKDSTauriMainHotUpdateHost;
const invoke=(op,request={})=>window.__TAURI__.core.invoke('main_hot_product_rpc',{op,request});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const bounded=async(label,fn,ms=12000)=>{let timer;try{return await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' IPC timed out')),ms);})]);}finally{clearTimeout(timer);}};
const trace=message=>bounded('diagnostic trace',()=>invoke('trace',{message}),3000);
async function wait(label,fn,ms=45000){const until=Date.now()+ms;let last;while(Date.now()<until){try{const v=await bounded(label,fn,Math.min(ms,7000));if(v)return v;}catch(e){if(String(e?.message||e).includes(' IPC timed out'))throw e;last=e;}await sleep(150);}throw Error(label+' timed out '+String(last||''));}
const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
const equal=(a,b)=>canonical(a)===canonical(b);
const assert=(ok,label)=>{if(!ok)throw Error(label);};
const transient=new Set(['RECOVERY_LOADING','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','INSTRUMENT_UI_BUSY','RUNTIME_BUSY']);
let expectedConnection='disconnected';
async function recovery(label){
 let prior;
 const status=await wait(label,async()=>{
    const row=await DKDSKernel.call('dkts.status',{});
    const encoded=JSON.stringify({blocker:row.workspaceEditBlocker,connection:row.connection});
    if(encoded!==prior){prior=encoded;void invoke('trace',{message:'dkts-recovery '+label+' '+encoded});}
    if(transient.has(row.workspaceEditBlocker))return null;return row;
 });
 assert(status.workspaceEditBlocker===null,label+' stable blocker: '+String(status.workspaceEditBlocker));
 assert(status.connection===expectedConnection,label+' unexpected connection '+String(status.connection));
}
async function select(view){
 const el=[...document.querySelectorAll('#projectTabs [data-tab-id]')].find(e=>e.dataset.tabId===view.tabId);assert(el,'Original tab absent');
 el.click();await wait('exact current project tab',async()=> (await DKDSKernel.call('project.list')).some(x=>x.id===view.tabId&&x.active));
 await recovery('tab '+view.suffix+' recovery');
}
async function read(view){
 await select(view);
 const rows=await DKDSCapabilities.invoke('core.project-artifacts','list',{includeTransient:true});
 const artifact=rows.find(a=>a.id==='dkts-proof-'+view.suffix);
 assert(artifact?.y?.[0]===view.value&&Number(artifact?.y?.[1])===view.value+1&&!!artifact.transient===view.transient,'Actual DKTS raw/transient row differs');
 return DKDSPlugins.project.serialize({}, {strict:true});
}
function observeNativeStatus(){
 let applyingObserved=false;
 window.DKDSPlugins.events.on('plugin:official-hot-status',v=>{
   if(typeof v?.state!=='string'||typeof v?.version!=='string')return;
   if(v.state==='applying')applyingObserved=true;
   // A genuine Native applying->deferred transition is a safely aborted
   // durable transaction, not a transient preflight retry. Fail promptly
   // rather than waiting the entire process watchdog.
   const aborted=applyingObserved&&['deferred-active','deferred-unsupported','reconcile-required'].includes(v.state);
   void invoke('trace',{message:'actual native status '+v.version+' '+v.state}).then(()=>{if(aborted)return invoke('failure',{message:'Native applying transaction ended '+v.state});}).catch(()=>{});
 });
}
async function providerCurrent(){return DKDSCapabilities.invoke('network.tcp.interactive','current',{});}
async function connectedControl(){
 const endpoint=await invoke('simulator-endpoint');assert(endpoint.host==='127.0.0.1'&&Number.isInteger(endpoint.port),'Exact local native simulator endpoint absent');
 const opened=await DKDSCapabilities.invoke('network.tcp.interactive','open',{settings:{host:endpoint.host,port:endpoint.port,networkMode:'auto',interfaceName:'',localAddress:'127.0.0.1'},owner:''});
 assert(opened?.sessionId,'Actual native SDK local simulator session absent');
 await DKDSPlugins.workspace.setSuper(id);
 const button=await wait('actual DKTS connect toolbar',()=>{const b=document.getElementById('dkts-workspace-connect');return b&&b.dataset.pluginId===id&&b.dataset.pluginActivity===activity&&!b.disabled?b:null;});
 const label=button.textContent.trim();assert(['连接','Connect'].includes(label),'Actual DKTS connect label differs');
 if(button.getClientRects().length)button.click();
 else{
    assert(button.parentElement?.id==='contextOverflowMenu','Actual hidden connect action not in Core overflow');
    const trigger=document.getElementById('contextOverflowBtn');assert(trigger&&trigger.getClientRects().length&&!trigger.disabled,'Visible Core overflow trigger absent');trigger.click();
    await wait('Actual visible overflow connect',()=>{const rows=[...document.querySelectorAll('[role=menuitem],button')].filter(e=>e.id!==button.id&&!e.disabled&&e.getClientRects().length&&e.textContent.trim()===label);const distinct=rows.filter(e=>!rows.some(other=>other!==e&&e.contains(other)));if(distinct.length!==1)return false;distinct[0].click();return true;});
 }
 await wait('Actual DKTS recognized local identity',()=>['已识别','Identified'].includes(document.getElementById('dkts-workspace-connect')?.textContent.trim()));
 const provider=await providerCurrent();assert(provider.owner===id&&provider.sessionId===opened.sessionId,'Actual provider claim identity changed');
 const stats=await wait('Actual native read-only inventory transcript',async()=>{const x=await invoke('simulator-stats');return x.accepted===1&&x.active===1&&x.rejected===0&&x.queries>0&&x.inventories>0?x:null;});
 return provider.sessionId;
}
try{
 assert(bridge?.officialProduct===true&&!bridge.runFixture,'Actual full product native bridge unavailable or fixture transport exposed');
 const proof=window.__DKDS_SIGNED_MAIN_PROOF;
 assert(proof?.pendingVersion==='0.8.265'&&/^[a-f0-9]{64}$/.test(proof.packageDigest),'Exact signed successor proof identity absent');
 const connected=proof.connected===true;
 const recovering=proof.recovering===true,reloaded=recovering||new URLSearchParams(location.search).has('dkdsMainHot')||!!bridge.currentMainHotUpdateCandidate();
 await wait('actual DKTS + audited connectivity provider',()=>DKDSPlugins?.manager?.get(id)?.active&&DKDSPlugins.manager.get('builtin.connectivity-center')?.active&&!DKDSPlugins.startupState().deferredPending);
 if(proof.promotion){
   assert(DKDSPlugins.manager.get(id).version==='0.8.266'&&!bridge.currentMainHotUpdateCandidate(),'Actual higher embedded promotion mismatch');
   const ordinary=await window.__TAURI__.core.invoke('official_dkts_plugin',{request:{operation:'list'}});assert(!ordinary.packages.length&&!ordinary.trialIds.length,'Higher app ordinary signed selection still carries old override');
   await wait('actual higher native sharing owner',()=>invoke('lan-owner'));
   await invoke('proof-complete',{workspaceVerified:true,noDeviceOperations:true});return;
 }
 if(!reloaded){
   assert(DKDSPlugins.manager.get(id).version==='0.8.264','Actual embedded DKTS baseline version mismatch');
   for(const row of DKDSPlugins.manager.list())if(row.window?.activity)await DKDSPlugins.manager.setPrewarm(row.id,false);
   const selected=await DKDSPlugins.workspace.setSuper(id);assert(selected.available&&selected.activityId===activity,'Actual DKTS main SUPER not selected');
   await recovery('initial project before import');
   const D=window.DKDSData,seeded=[];
   for(const [suffix,value,transientFlag] of [['a',31,false],['b',41,true]]){
     await recovery('before canonical project '+suffix);
     const plugins=DKDSPlugins.project.serialize({}, {strict:true}),store=D.createStore();
     store.add({...D.createSeries({id:'dkts-proof-'+suffix,x:[0,1],y:[value,value+1]}),transient:transientFlag});
     const project={format:'dk-data-studio-project',schemaVersion:3,version:'3.72.93',dataModel:D.serializeStore(store,{includeTransient:true}),plugins,host:{projectId:'project-'+(suffix==='a'?'1':'2').repeat(32)}};
     const bytes=new TextEncoder().encode(JSON.stringify(project)),base64=btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
     const ok=await DKDSCapabilities.invoke('core.project-loader','openBase64',{base64,path:'fixture-'+suffix+'.dkds.json'});assert(ok===true,'Actual SDK canonical project import failed');
     const tab=(await DKDSKernel.call('project.list')).find(t=>t.active);assert(tab?.id,'Imported tab identity missing');
     seeded.push({tabId:tab.id,projectId:project.host.projectId,suffix,value,transient:transientFlag});
     await recovery('imported project '+suffix);
   }
   assert(seeded[0].tabId!==seeded[1].tabId,'Two actual distinct DKDS projects not restored');
   const before=[];for(const v of seeded)before.push(await read(v));
   const tabs=await DKDSKernel.call('project.list');assert(tabs.length>=2,'Actual project tabs absent');
   await recovery('current imported project before native lease');
   const selectedView=seeded[1],scope={projectId:selectedView.projectId,tabId:selectedView.tabId,activityId:activity,pendingVersion:proof.pendingVersion,packageDigest:proof.packageDigest};
   let sessionId=null;
   if(connected){sessionId=await connectedControl();expectedConnection='connected';}
   await trace('before native LAN document witness');
   const lanOwner=await wait('actual native sharing COM owner',()=>invoke('lan-owner'));assert(typeof lanOwner==='string'&&/^[a-f0-9]{32}$/.test(lanOwner),'Native sharing owner witness missing');
   const lanScope=await invoke('lan-scope');assert(lanScope.document===lanOwner&&lanScope.projectId===selectedView.projectId&&lanScope.tabId===selectedView.tabId&&lanScope.mount>0&&lanScope.projection===true,'Actual native LAN projection before update missing');
   await trace('native LAN document witness obtained');
   sessionStorage.setItem('dkds-signed-main-proof-snapshot',JSON.stringify({seeded,before,tabs,sessionId,lanOwner}));
   const api=window.DKDSTauriPluginStageHost.officialDkts;
   observeNativeStatus();
   await trace('before official signed Check');const checked=await bounded('official signed Check',()=>api.check(),25000);await trace('official Check result '+JSON.stringify({hotUpdate:checked?.hotUpdate===true,installedVersion:checked?.installedVersion||null,version:checked?.version||null}));assert(checked.hotUpdate===true&&checked.installedVersion==='0.8.264'&&checked.version===proof.pendingVersion&&checked.sha256===proof.packageDigest,'Actual full-catalog product hot capability missing');
   if(connected){
      assert(await invoke('simulator-arm-delay')===true,'Native identity simulator delay arm failed');
      const delayed=DKDSCapabilities.invoke('network.tcp.interactive','exchange',{sessionId,owner:id,base64:btoa('*IDN?\0'),responseTerminator:'nul',readTimeoutMs:18000,maxBytes:8192});
      await wait('actual local identity exchange delayed',async()=>(await invoke('simulator-stats')).delaying===true,3000);
      const staged=await api.install({version:checked.version,sha256:checked.sha256});
      assert(staged.hotPending===true&&staged.requiresRestart===false,'Actual product approved active pending update not staged');
      await wait('actual product deferred active state',async()=>{const v=await api.check();return v.hotState==='deferred-active';},6000);
      const busy=await invoke('simulator-stats');assert(busy.delaying===true&&busy.nativeUnbound===true&&busy.active===1&&busy.accepted===1,'Actual product preflight held/disrupted active socket');
      const reply=await delayed;assert(atob(reply.base64).includes('DKTS-LOCAL-SIM-4200'),'Existing native identity exchange interrupted');
      const after=await providerCurrent(),done=await invoke('simulator-stats');assert(after.sessionId===sessionId&&after.owner===id&&done.accepted===1&&done.active===1&&done.rejected===0,'Active product update changed existing socket');
      await invoke('trace',{message:'actual product active preflight deferred before native hold'});await sleep(1200);
   }
   const installed=await api.install({version:checked.version,sha256:checked.sha256});
   assert(installed.hotPending===true&&installed.requiresRestart===false&&installed.pendingVersion===proof.pendingVersion,'Actual signed product stage did not admit hot update');
   return;
 }
 await wait('native signed final ACK and ordinary UI admission',()=>bridge.isMainHotUpdatePublished()&&!document.body.inert);
 const restored=window.DKDSPlugins.workspace.super();assert(restored.available&&restored.pluginId===id&&restored.activityId===activity,'Actual DKTS SUPER not restored');
 const bootstrap=bridge.currentMainHotUpdateCandidate();
 const version=recovering?proof.recoveryVersion:bootstrap?.owner?.version||'0.8.265';
 assert(DKDSPlugins.manager.get(id).version===version,'Native signed restored version mismatch');
 if(connected){
    expectedConnection='connected';const expected=JSON.parse(sessionStorage.getItem('dkds-signed-main-proof-snapshot')||'null');
    const provider=await providerCurrent(),stats=await invoke('simulator-stats');
    assert(provider?.owner===id&&provider.sessionId===expected?.sessionId&&stats.accepted===1&&stats.active===1&&stats.rejected===0,'Actual restored same simulator socket differs');
    assert(['已识别','Identified'].includes(document.getElementById('dkts-workspace-connect')?.textContent.trim()),'Actual DKTS restored connected toolbar missing');
 }
 if(recovering){
   const bootstrap=bridge.currentMainHotUpdateCandidate(),checkpoint=bootstrap?.checkpoint?.snapshot;
   const oldRecovery=version==='0.8.264';
   assert(bootstrap?.phase===(oldRecovery?'rollback':'restore')&&(oldRecovery?bootstrap.rollbackOfTicket&&bootstrap.ticket!==bootstrap.rollbackOfTicket:!bootstrap.rollbackOfTicket)&&
      bootstrap.owner.documentGeneration!==bootstrap.previousOwner.documentGeneration&&bootstrap.owner.sessionId!==bootstrap.previousOwner.sessionId&&
      !bootstrap.connectionLeaseId,'Fresh-process selected/old owner or inherited socket differs');
   assert(checkpoint?.tabs?.length>=2,'Original signed checkpoint absent');
   const actualTabs=await DKDSKernel.call('project.list');
   assert(actualTabs.length===checkpoint.tabs.length&&actualTabs.some(t=>t.active&&t.id===checkpoint.activeTabId),'Fresh-process restored all-tab identity changed');
   for(const [suffix,value,transientFlag] of [['a',31,false],['b',41,true]]){
      const tab=checkpoint.tabs.find(t=>t.dataModel.artifacts.some(a=>a.id==='dkts-proof-'+suffix));
      assert(tab&&actualTabs.some(t=>t.id===tab.id),'Fresh-process original raw/transient tab absent');
      const state=await read({tabId:tab.id,projectId:tab.projectId,suffix,value,transient:transientFlag});
      assert(equal(state,tab.pluginState),'Fresh-process actual DKTS plugin state differs from native immutable checkpoint');
   }
   const lanScope=await invoke('lan-scope');assert(lanScope.projectId===checkpoint.tabs.find(t=>t.id===checkpoint.activeTabId).projectId&&lanScope.tabId===checkpoint.activeTabId&&lanScope.projection===true,'Actual higher-app recovered native LAN projection differs');
 }else{
   const expected=JSON.parse(sessionStorage.getItem('dkds-signed-main-proof-snapshot')||'null');assert(expected?.seeded?.length===2,'Original workspace witness missing');
   const freshLanOwner=await invoke('lan-owner');assert(typeof freshLanOwner==='string'&&freshLanOwner!==expected.lanOwner&&location.search==='?dkdsNativeOwner=1','Fresh native COM sharing owner or normalized shipping URL differs');
   const lanScope=await invoke('lan-scope'),wanted=expected.seeded[1];assert(lanScope.document===freshLanOwner&&lanScope.projectId===wanted.projectId&&lanScope.tabId===wanted.tabId&&lanScope.mount>0&&lanScope.projection===true,'Actual native LAN projection after update missing');
   assert(equal(await DKDSKernel.call('project.list'),expected.tabs),'Actual tab identities/active project changed');
   for(let i=0;i<expected.seeded.length;i++){
      const state=await read(expected.seeded[i]);assert(equal(state,expected.before[i]),'Exact actual DKTS per-tab plugin state changed');
   }
 }
 await recovery('restored current actual DKTS '+expectedConnection);
 const normal=await window.__TAURI__.core.invoke('official_dkts_plugin',{request:{operation:'list'}});
 assert(Array.isArray(normal.trialIds)&&normal.trialIds.length===0,'Ordinary native signed List remained in trial');
 if(recovering)assert(normal.packages.some(p=>p.manifest?.id===id&&p.manifest.version===version),'Actual higher-app historical recovery package missing');
 else assert(normal.packages.some(p=>p.manifest?.id===id&&p.manifest.version===version),'Ordinary signed List after native hot ACK failed');
 if(!recovering)await wait('actual native visible publication status',async()=>{const result=await window.DKDSTauriPluginStageHost.officialDkts.check();return result.hotState==='applied'&&result.installedVersion===version;});
 const expectedConnectionWitness=connected?JSON.parse(sessionStorage.getItem('dkds-signed-main-proof-snapshot')||'null'):null;
 const result=await invoke('proof-complete',{workspaceVerified:true,noDeviceOperations:!connected,...(expectedConnectionWitness?{sessionId:expectedConnectionWitness.sessionId}:{})});
 if(connected&&result?.next){
   assert(version==='0.8.265'&&result.next.pendingVersion==='0.8.266','Exact repeated signed product successor absent');
   const currentOwner=await invoke('lan-owner');assert(currentOwner!==expectedConnectionWitness.lanOwner,'First native LAN owner not refreshed');
   sessionStorage.setItem('dkds-signed-main-proof-snapshot',JSON.stringify({...expectedConnectionWitness,lanOwner:currentOwner}));
   observeNativeStatus();const api=window.DKDSTauriPluginStageHost.officialDkts,checked=await api.check();
   assert(checked.hotUpdate===true&&checked.version===result.next.pendingVersion&&checked.sha256===result.next.packageDigest,'Actual repeated signed product capability missing');
   const staged=await api.install({version:checked.version,sha256:checked.sha256});assert(staged.hotPending===true&&staged.requiresRestart===false,'Actual second signed product stage not hot');
   // The newly restored DKTS can still be flushing its passive recovery
   // state. Actual product refuses before native socket hold, then exposes
   // an already-approved pending package. Exercise the same ordinary manual
   // Check/Install retry that the UI offers (no second native confirmation
   // for the exact approved archive). Local plugin preflight remains final.
   const retryRequest={currentVersion:version,pendingVersion:result.next.pendingVersion,sessionId:expectedConnectionWitness.sessionId};
   for(let attempt=0;attempt<=4;attempt++){
      // If a real update proceeds, this old document is retired and the
      // fresh .266 document performs the terminal workspace/socket proof.
      await wait('exact native repeated pending deferral without any hold',async()=>await invoke('repeat-retry-ready',retryRequest)===true,45000);
      if(attempt===4)throw Error('Actual repeated signed stage remained deferred after four exact idle retries');
      await sleep(900);await recovery('repeated exact pending recovery before manual retry');
      const provider=await providerCurrent(),stats=await invoke('simulator-stats');
      assert(provider?.sessionId===retryRequest.sessionId&&provider.owner===id&&stats.accepted===1&&stats.active===1&&stats.rejected===0,'Actual repeated pending retry original socket changed');
      assert(await invoke('repeat-retry-ready',retryRequest)===true,'Native repeated pending retry no longer idle');
      const pending=await api.check();
      assert(pending.hotUpdate===true&&pending.hotState==='deferred-active'&&pending.installedVersion===version&&pending.pendingVersion===result.next.pendingVersion&&pending.version===result.next.pendingVersion&&pending.sha256===result.next.packageDigest,'Exact staged native repeat retry identity changed');
      await trace('actual manual retry of exact previously approved repeated pending archive '+(attempt+1));
      const again=await api.install({version:pending.version,sha256:pending.sha256});
      assert(again.hotPending===true&&again.requiresRestart===false&&again.pendingVersion===result.next.pendingVersion,'Exact repeated pending retry not admitted');
   }
 }
}catch(error){
 console.error('PRODUCT_MAIN_E2E FAILED',String(error?.stack||error));try{await bounded('diagnostic failure',()=>invoke('failure',{message:String(error?.stack||error)}),3000);}catch{}
}
})();
