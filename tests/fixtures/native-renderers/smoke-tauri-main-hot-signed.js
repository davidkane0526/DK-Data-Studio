// Actual packaged DKTS .264 -> .265 hosted signed main update; disposable only.
(async()=>{
'use strict';
const id='com.dkts.keithley-4200',activity='dkts-keithley-4200',bridge=window.DKDSTauriMainHotUpdateHost;
const invoke=(op,request={})=>window.__TAURI__.core.invoke('main_hot_product_rpc',{op,request});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,ms=45000){const until=Date.now()+ms;let last;while(Date.now()<until){try{const v=await fn();if(v)return v;}catch(e){last=e;}await sleep(150);}throw Error(label+' timed out '+String(last||''));}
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
    if(encoded!==prior){prior=encoded;bridge.trace('dkts-recovery',label+' '+encoded);}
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
 assert(bridge,'Signed main native bridge unavailable');
 const proof=window.__DKDS_SIGNED_MAIN_PROOF;
 assert(proof?.pendingVersion==='0.8.265'&&/^[a-f0-9]{64}$/.test(proof.packageDigest),'Exact signed successor proof identity absent');
 const connected=proof.connected===true;
 const recovering=proof.recovering===true,reloaded=recovering||new URLSearchParams(location.search).has('dkdsMainHot')||!!bridge.currentMainHotUpdateCandidate();
 await wait('actual DKTS + audited connectivity provider',()=>DKDSPlugins?.manager?.get(id)?.active&&DKDSPlugins.manager.get('builtin.connectivity-center')?.active&&!DKDSPlugins.startupState().deferredPending);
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
   if(connected){
      sessionId=await connectedControl();expectedConnection='connected';
      // Real read-only provider exchange is held by the local simulator. A
      // local preflight refusal must leave it undisturbed and not reserve TCP.
      assert(await invoke('simulator-arm-delay')===true,'Local delayed identity test arm failed');
      const delayed=DKDSCapabilities.invoke('network.tcp.interactive','exchange',{sessionId,owner:id,base64:btoa('*IDN?\0'),responseTerminator:'nul',readTimeoutMs:10000,maxBytes:8192});
      await wait('actual local identity exchange delayed',async()=> (await invoke('simulator-stats')).delaying===true,3000);
      const refused=await bridge.runFixture(scope,{expectDeferred:true});
      assert(refused?.deferred===true&&refused.blocked==='builtin.connectivity-center'&&['local-operations-in-flight','local-tcp-session-or-draft'].includes(refused.providerReason),'Actual local connected busy preflight not deferred by exact active provider');
      assert((await invoke('simulator-stats')).delaying===true,'Actual delayed native exchange finished before preflight refusal');
      const reply=await delayed;assert(atob(reply.base64).includes('DKTS-LOCAL-SIM-4200'),'Existing in-flight identity exchange interrupted');
      const after=await providerCurrent(),stats=await invoke('simulator-stats');assert(after.sessionId===sessionId&&after.owner===id&&stats.accepted===1&&stats.active===1&&stats.rejected===0,'Active preflight disturbed native connection');
      bridge.trace('actual-active-preflight-deferred-no-native-hold');
      await sleep(1200);
   }
   sessionStorage.setItem('dkds-signed-main-proof-snapshot',JSON.stringify({seeded,before,tabs,sessionId}));
   await bridge.runFixture(scope);
   return;
 }
 await wait('native signed final ACK and ordinary UI admission',()=>bridge.isMainHotUpdatePublished()&&!document.body.inert);
 const restored=window.DKDSPlugins.workspace.super();assert(restored.available&&restored.pluginId===id&&restored.activityId===activity,'Actual DKTS SUPER not restored');
 const bootstrap=bridge.currentMainHotUpdateCandidate();
 const version=recovering?'0.8.264':bootstrap?.owner?.version||'0.8.265';
 assert(DKDSPlugins.manager.get(id).version===version,'Native signed restored version mismatch');
 if(connected){
    expectedConnection='connected';
    const expected=JSON.parse(sessionStorage.getItem('dkds-signed-main-proof-snapshot')||'null');
    const provider=await providerCurrent(),stats=await invoke('simulator-stats');
    assert(provider?.owner===id&&provider.sessionId===expected?.sessionId&&stats.accepted===1&&stats.active===1&&stats.rejected===0,'Actual restored same simulator socket differs');
    assert(['已识别','Identified'].includes(document.getElementById('dkts-workspace-connect')?.textContent.trim()),'Actual DKTS restored connected toolbar missing');
 }
 if(recovering){
   const bootstrap=bridge.currentMainHotUpdateCandidate(),checkpoint=bootstrap?.checkpoint?.snapshot;
   assert(bootstrap?.phase==='rollback'&&bootstrap.rollbackOfTicket&&bootstrap.ticket!==bootstrap.rollbackOfTicket&&
      bootstrap.owner.documentGeneration!==bootstrap.previousOwner.documentGeneration&&bootstrap.owner.sessionId!==bootstrap.previousOwner.sessionId&&
      !bootstrap.connectionLeaseId,'Fresh-process exact old owner/no-inherited-socket proof missing');
   assert(checkpoint?.tabs?.length>=2,'Original signed checkpoint absent');
   const actualTabs=await DKDSKernel.call('project.list');
   assert(actualTabs.length===checkpoint.tabs.length&&actualTabs.some(t=>t.active&&t.id===checkpoint.activeTabId),'Fresh-process restored all-tab identity changed');
   for(const [suffix,value,transientFlag] of [['a',31,false],['b',41,true]]){
      const tab=checkpoint.tabs.find(t=>t.dataModel.artifacts.some(a=>a.id==='dkts-proof-'+suffix));
      assert(tab&&actualTabs.some(t=>t.id===tab.id),'Fresh-process original raw/transient tab absent');
      const state=await read({tabId:tab.id,projectId:tab.projectId,suffix,value,transient:transientFlag});
      assert(equal(state,tab.pluginState),'Fresh-process actual DKTS plugin state differs from native immutable checkpoint');
   }
 }else{
   const expected=JSON.parse(sessionStorage.getItem('dkds-signed-main-proof-snapshot')||'null');assert(expected?.seeded?.length===2,'Original workspace witness missing');
   assert(equal(await DKDSKernel.call('project.list'),expected.tabs),'Actual tab identities/active project changed');
   for(let i=0;i<expected.seeded.length;i++){
      const state=await read(expected.seeded[i]);assert(equal(state,expected.before[i]),'Exact actual DKTS per-tab plugin state changed');
   }
 }
 await recovery('restored current actual DKTS '+expectedConnection);
 const normal=await window.__TAURI__.core.invoke('official_dkts_plugin',{request:{operation:'list'}});
 assert(Array.isArray(normal.trialIds)&&normal.trialIds.length===0,'Ordinary native signed List remained in trial');
 if(recovering)assert(!normal.packages.length,'Recovered embedded baseline should not have override');
 else assert(normal.packages.some(p=>p.manifest?.id===id&&p.manifest.version===version),'Ordinary signed List after native hot ACK failed');
 const expected=connected?JSON.parse(sessionStorage.getItem('dkds-signed-main-proof-snapshot')||'null'):null;
 const result=await invoke('proof-complete',{workspaceVerified:true,noDeviceOperations:!connected,...(expected?{sessionId:expected.sessionId}:{})});
 if(connected&&result?.next){
   assert(version==='0.8.265'&&result.next.pendingVersion==='0.8.266','Exact repeated signed successor identity absent');
   const selectedView=expected.seeded[1];
   await bridge.runFixture({projectId:selectedView.projectId,tabId:selectedView.tabId,activityId:activity,...result.next});
 }
}catch(error){
 try{await invoke('failure',{message:String(error?.stack||error)});}catch{}
}
})();
