// Actual packaged DKTS .264 -> .265 hosted signed main update; disposable only.
(async()=>{
'use strict';
const id='com.dkts.keithley-4200',activity='dkts-keithley-4200',bridge=window.DKDSTauriMainHotUpdateHost;
const invoke=(op,request={})=>window.__TAURI__.core.invoke('main_hot_product_rpc',{op,request});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const bounded=async(label,fn,ms=12000)=>{let timer;try{return await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' IPC timed out')),ms);})]);}finally{clearTimeout(timer);}};
const trace=message=>bounded('diagnostic trace',()=>invoke('trace',{message}),3000);
async function wait(label,fn,ms=45000){const until=Date.now()+ms;let last;while(Date.now()<until){try{const v=await bounded(label,fn,5000);if(v)return v;}catch(e){if(String(e?.message||e).includes(' IPC timed out'))throw e;last=e;}await sleep(150);}throw Error(label+' timed out '+String(last||''));}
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
try{
 assert(bridge?.officialProduct===true&&!bridge.runFixture,'Actual full product native bridge unavailable or fixture transport exposed');
 const proof=window.__DKDS_SIGNED_MAIN_PROOF;
 assert(proof?.pendingVersion==='0.8.265'&&/^[a-f0-9]{64}$/.test(proof.packageDigest),'Exact signed successor proof identity absent');
 const connected=false;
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
   const sessionId=null;
   await trace('before native LAN document witness');
   const lanOwner=await wait('actual native sharing COM owner',()=>invoke('lan-owner'));assert(typeof lanOwner==='string'&&/^[a-f0-9]{32}$/.test(lanOwner),'Native sharing owner witness missing');
   await trace('native LAN document witness obtained');
   sessionStorage.setItem('dkds-signed-main-proof-snapshot',JSON.stringify({seeded,before,tabs,sessionId,lanOwner}));
   const api=window.DKDSTauriPluginStageHost.officialDkts;
   await trace('before official signed Check');
   const checked=await bounded('official signed Check',()=>api.check(),25000);await trace('official Check result: '+JSON.stringify({hotUpdate:checked?.hotUpdate===true,installedVersion:checked?.installedVersion||null,version:checked?.version||null}));assert(checked.hotUpdate===true&&checked.installedVersion==='0.8.264'&&checked.version===proof.pendingVersion&&checked.sha256===proof.packageDigest,'Actual full-catalog product hot capability missing');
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
   await trace('before official signed Install');
   const installed=await bounded('official signed Install',()=>api.install({version:checked.version,sha256:checked.sha256}),120000);await trace('official Install returned: '+JSON.stringify({hotPending:installed?.hotPending===true,requiresRestart:installed?.requiresRestart===true,pendingVersion:installed?.pendingVersion||null}));
   assert(installed.hotPending===true&&installed.requiresRestart===false&&installed.pendingVersion===proof.pendingVersion,'Actual signed product stage did not admit hot update');
   return;
 }
 await wait('native signed final ACK and ordinary UI admission',()=>bridge.isMainHotUpdatePublished()&&!document.body.inert);
 const restored=window.DKDSPlugins.workspace.super();assert(restored.available&&restored.pluginId===id&&restored.activityId===activity,'Actual DKTS SUPER not restored');
 const bootstrap=bridge.currentMainHotUpdateCandidate();
 const version=recovering?'0.8.264':bootstrap?.owner?.version||'0.8.265';
 assert(DKDSPlugins.manager.get(id).version===version,'Native signed restored version mismatch');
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
   const freshLanOwner=await invoke('lan-owner');assert(typeof freshLanOwner==='string'&&freshLanOwner!==expected.lanOwner&&location.search==='?dkdsNativeOwner=1','Fresh native COM sharing owner or normalized shipping URL differs');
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
 await wait('actual native visible publication status',async()=>{const result=await window.DKDSTauriPluginStageHost.officialDkts.check();return result.hotState==='applied'&&result.installedVersion===version;});
 await invoke('proof-complete',{workspaceVerified:true,noDeviceOperations:true});
}catch(error){
 console.error('PRODUCT_MAIN_E2E FAILED',String(error?.stack||error));try{await bounded('diagnostic failure',()=>invoke('failure',{message:String(error?.stack||error)}),3000);}catch{}
}
})();
