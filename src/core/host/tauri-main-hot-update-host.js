(()=>{'use strict';
const invoke=window.__TAURI__?.core?.invoke;
if(!invoke)return;
const signedProof=document.documentElement.dataset.dkdsMainHotSigned==='1';
const rpc=(op,request={})=>invoke(signedProof?'main_hot_product_rpc':'main_hot_fixture_rpc',{op,request});
const key='dkds-main-hot-isolated-profile-sentinel';
const trace=(stage,detail='')=>{void rpc('trace',{stage,detail:String(detail).slice(0,240)}).catch(()=>{});};
window.addEventListener('error',event=>trace('script-error',event.message||'unidentified'));
window.addEventListener('unhandledrejection',event=>trace('unhandled-rejection',event.reason?.message||event.reason||'unidentified'));
trace('bridge-loaded');
let ownerController=null,candidateController=null,callback=null,currentOwner=null,bootstrap=null,published=false;
let sourceConnection=null,sourceAccepted=null,sourceLeaseId=null,sourceOutcome=null,connectionReceipt=null,connectivityWitness=null,connectivityOutcome=null;
const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
const equal=(a,b)=>{try{return canonical(a)===canonical(b);}catch{return false;}};
const clone=value=>JSON.parse(JSON.stringify(value));
const same=(a,b)=>!!a&&!!b&&['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'].every(k=>a[k]===b[k]);
function dispatchOwner(owner,f){if(currentOwner)throw Error('Main owner dispatch already active');currentOwner=owner;try{return f();}finally{currentOwner=null;}}
async function denied(){
 try{await invoke('tcp_open',{request:{host:'127.0.0.1',port:1,connectTimeoutMs:50}});return false;}
 catch(error){return String(error?.message||error).includes('Main hot staged or preview owner has no native data/device rights');}
}
async function getBootstrap(){
 trace('bootstrap-start');
 try{
  const result=await rpc('bootstrap');
  if(result?.privateConnectionReceipt){const {privateConnectionReceipt,...descriptor}=result;connectionReceipt=clone(privateConnectionReceipt);bootstrap=descriptor;}
  else bootstrap=result;
  trace('bootstrap-complete',bootstrap?.phase||'ordinary-original');return bootstrap;
 }
 catch(error){trace('bootstrap-error',error?.message||error);throw error;}
}
async function reportPreview(receipt){
 if(!bootstrap||bootstrap.phase!=='preview'||!same(receipt.owner,bootstrap.owner))return false;
 const isolated=localStorage.getItem(key)===null;
 localStorage.setItem(key,'isolated-preview');
 return await rpc('preview-ready',{receipt,isolated,tcpDenied:await denied()})===true;
}
async function reportReady(receipt){
 if(!bootstrap||!['restore','rollback'].includes(bootstrap.phase)||!same(receipt.owner,bootstrap.owner)||!candidateController||!callback)return false;
 if(await rpc('ready',{receipt,oldProfile:localStorage.getItem(key)==='original-profile',tcpDenied:await denied(),inert:document.body.inert})!==true)return false;
 const request={owner:bootstrap.owner,ticket:bootstrap.ticket,checkpointReceipt:bootstrap.checkpoint.receipt,...(bootstrap.phase==='rollback'?{rollbackOfTicket:bootstrap.rollbackOfTicket}:{})};
 const rollback=async()=>{
   if(bootstrap.phase==='rollback'||candidateController.rollback(request)!==true)return false;
   if(await denied()!==true||document.body.inert!==true)return false;
   return await rpc('rollback',{...request,ack:true})===true;
 };
 if(candidateController.commit(request)!==true)return rollback();
 if(await rpc('commit-ack',{...request,ack:true})!==true)return false;
 if(await denied()!==true||document.body.inert!==true)return false;
 if(candidateController.publish(request)!==true)return rollback();
 if(await denied()!==true||document.body.inert!==true)return false;
 if(await rpc('publish-ack',{...request,ack:true})!==true)return false;
 published=true;
 if(signedProof&&bootstrap?.phase&&new URLSearchParams(location.search).has('dkdsMainHot')){
   // Native generation has published. Normalize the fixed bundled URL without
   // navigation so subsequent ordinary signed List/Check remain usable; do
   // not retain a one-use staging nonce as the everyday document address.
   history.replaceState(history.state,'',location.pathname);
 }
 if(callback()!==true){published=false;return false;}
 return true;
}
async function runFixture(scope){
 if(!ownerController||bootstrap)throw Error('Main owner controller unavailable');
 trace('original-scope-start');
 let original=null;
 for(let i=0;i<20;i++){try{original=await rpc('old-scope',scope);break;}catch(error){
   if(!String(error?.message||error).includes('Hosted connectivity resources not idle')||i===19)throw error;
   await new Promise(resolve=>setTimeout(resolve,100));
 }}
 const owner=original?.owner||original;
 if(original?.connectivityWitness){
   connectivityWitness=clone(original.connectivityWitness);
   if(window.DKDSPlugins?.manager?.get('builtin.connectivity-center')?.active!==true)throw Error('Actual connectivity provider not active');
 }
 if(original?.connectionProof){sourceConnection=clone(original.connectionProof);sourceLeaseId=crypto.randomUUID();
   if(window.__dkdsMainFixture?.bindConnection?.(clone(sourceConnection))!==true)throw Error('Synthetic old connection facade missing');}
 let lease=dispatchOwner(owner,()=>ownerController.prepare(owner));
 if(lease?.ready===false&&!sourceConnection&&!connectivityWitness)lease=dispatchOwner(owner,()=>ownerController.prepare(owner));
 // Local startup asynchronous work may legitimately trail native idle counts.
 // Abort the precise native reservation, wait for that old Core lease to
 // release, and acquire a *fresh* reservation only on explicit transient
 // provider reasons. Never retry unknown scope, draft or active measurement.
 const allowedTargetRetries=new Set(['RECOVERY_LOADING','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','INSTRUMENT_UI_BUSY','RUNTIME_BUSY']);
 const transientProviderBusy=value=>{
   if(value?.ready!==false||value.connectionAdoption)return false;
   const provider=value.providerId||value.blockedPluginId;
   const providerTransient=provider==='builtin.connectivity-center'&&['local-operations-in-flight','local-callbacks-pending'].includes(value.providerReason)||
     provider==='builtin.status-monitor'&&value.providerReason==='STATUS_POLL_INFLIGHT';
   const targetTransient=signedProof&&value.blockedPluginId==='com.dkts.keithley-4200'&&allowedTargetRetries.has(value.targetReason);
   if(value.reason==='deferred-active'&&!value.leaseId)
     return providerTransient&&value.providerRetryable===true||targetTransient&&value.targetRetryable===true;
   // This is NOT an authorization to skip release. The old native reservation
   // must first abort and the exact private Core lease must then release,
   // before a fresh same-document witness may be requested.
   return value.state==='reconcile-required'&&typeof value.leaseId==='string'&&!!value.leaseId&&value.retryAfterNativeAbort===true&&(providerTransient||targetTransient);
 };
 const zeroCounts=['tcpSessions','tcpOperations','smbOperations','mcpServers','mcpClients','mcpRequests','aiRequests','other'];
 const zeroRetryScope=()=>!sourceConnection&&connectivityWitness&&connectivityWitness.allowedSession==null&&
   Object.keys(connectivityWitness.counts||{}).length===zeroCounts.length&&zeroCounts.every(key=>connectivityWitness.counts[key]===0);
 for(let i=0;zeroRetryScope()&&transientProviderBusy(lease)&&i<25;i++){
   if(await rpc('connectivity-abort')!==true)throw Error('Native connectivity retry could not release source');
   connectivityOutcome='abort';
   if(lease.leaseId){
      const result=dispatchOwner(owner,()=>ownerController.release({owner,leaseId:lease.leaseId}));
      if(result?.state!=='released')throw Error('Old Core lease not released for connectivity retry');
   }
   await new Promise(resolve=>setTimeout(resolve,120));
   let fresh=null;
   for(let j=0;j<20;j++){try{fresh=await rpc('connectivity-retry',connectivityWitness);break;}catch(error){
      if(!String(error?.message||error).includes('Hosted connectivity resources not idle')||j===19)throw error;
      await new Promise(resolve=>setTimeout(resolve,100));
   }}
   if(!fresh||!same(fresh.owner,owner)||!fresh.connectivityWitness||fresh.connectivityWitness.leaseId===connectivityWitness.leaseId)throw Error('Fresh native connectivity lease missing');
   connectivityWitness=clone(fresh.connectivityWitness);connectivityOutcome=null;
   trace('connectivity-retry',i+1);
   lease=dispatchOwner(owner,()=>ownerController.prepare(owner));
 }

 if(!lease?.ready||!same(lease.owner,owner)){
   if(sourceConnection)try{if(await rpc('connection-abort')===true){sourceOutcome='abort';if(lease?.leaseId)dispatchOwner(owner,()=>ownerController.release({owner,leaseId:lease.leaseId}));}}catch{}
   if(connectivityWitness)try{if(await rpc('connectivity-abort')===true){connectivityOutcome='abort';if(lease?.leaseId)dispatchOwner(owner,()=>ownerController.release({owner,leaseId:lease.leaseId}));}}catch{}
   // Report only finite admission categories before any owner identifiers.
   // A failing release can otherwise mask the source reason when native
   // diagnostic output is bounded. Never report plugin state or raw receipts.
   const finite=value=>typeof value==='string'&&/^[a-zA-Z0-9._-]{1,80}$/.test(value)?value:null;
   const blocked=/^Main plugin (?:is busy|lacks cooperative lease): ([a-z0-9._-]{1,96})/.exec(String(lease?.error||''))?.[1];
   const refused={reason:finite(lease?.reason),state:finite(lease?.state),blockedPlugin:finite(lease?.blockedPluginId)||finite(blocked),
     providerReason:finite(lease?.providerReason),targetReason:finite(lease?.targetReason),
     providerRetryable:lease?.providerRetryable===true,targetRetryable:lease?.targetRetryable===true,retryAfterNativeAbort:lease?.retryAfterNativeAbort===true,releasePending:!!lease?.leaseId};
   throw Error('Main cooperative lease refused '+JSON.stringify(refused));
 }
 const args={owner,leaseId:lease.leaseId};
 try{
    if(sourceConnection){
      if(!lease.connectionAdoption||await rpc('connection-witness',lease.connectionAdoption)!==true)throw Error('Native connection witness refused');
      sourceAccepted=clone(lease.connectionAdoption);
    }else if(lease.connectionAdoption)throw Error('Unexpected private connection witness');
    const checkpoint=dispatchOwner(owner,()=>ownerController.checkpoint(args));trace('old-checkpoint-captured');
    localStorage.setItem(key,'original-profile');
    await rpc('checkpoint',checkpoint);
    const deadline=Date.now()+30000;
    for(;;){
       if(Date.now()>deadline)throw Error('Main hidden preview Ready timed out');
       const status=await rpc('status');
       if(status.phase==='preview-ready')break;
       await new Promise(resolve=>setTimeout(resolve,100));
    }
    const proof={...args,receipt:checkpoint.receipt};
    if(dispatchOwner(owner,()=>ownerController.verifyCheckpoint(proof))!==true)throw Error('Main pre-reload checkpoint changed');
    trace('reload-request');await rpc('reload',{...proof,verified:true});
 }catch(error){
    if(sourceConnection)try{if(await rpc('connection-abort')===true)sourceOutcome='abort';}catch{}
    if(connectivityWitness)try{if(await rpc('connectivity-abort')===true)connectivityOutcome='abort';}catch{}
    dispatchOwner(owner,()=>ownerController.release(args));throw error;
 }
}
function sourceCurrent(scope){return sourceConnection&&currentOwner&&scope?.role==='source'&&same(scope.owner,currentOwner);}
function verifySource(scope,witness){
 if(!sourceCurrent(scope)||!witness||witness.schema!==1||!same(witness.owner,currentOwner)||witness.leaseId!==sourceLeaseId)return false;
 const native=sourceConnection,grant=native.nativeGrant;
 if(!equal(witness.nativeGrant,grant)||witness.state?.phase!=='connected'||!equal(witness.state.connection,native.connection)||
    !equal(witness.state.settings,native.settings)||!equal(witness.runtimeState?.sharedSessionIds,[grant.sessionId]))return false;
 return !sourceAccepted||equal(sourceAccepted,witness);
}
function candidateCurrent(scope){
 const r=connectionReceipt;
 return !!r&&scope?.role==='candidate'&&bootstrap&&same(scope.owner,r.owner)&&same(scope.previousOwner,r.previousOwner)&&
   scope.ticket===r.ticket&&scope.checkpointReceipt===r.checkpointReceipt&&scope.connectionLeaseId===r.leaseId&&
   (scope.rollbackOfTicket??null)===(r.rollbackOfTicket??null);
}
function readConnectionReceipt(scope){
 if(sourceCurrent(scope))return Object.freeze({
  readOldOwner:()=>sourceCurrent(scope)?clone(currentOwner):null,
  canLease:(owner,id)=>sourceCurrent(scope)&&same(owner,currentOwner)&&id===sourceConnection.nativeGrant.sessionId?clone(sourceConnection.nativeGrant):null,
  nonce:()=>sourceCurrent(scope)?sourceLeaseId:null,
  verifyOldWitness:witness=>verifySource(scope,witness),
  canRelease:witness=>sourceOutcome==='abort'&&verifySource(scope,witness),
  canRetire:()=>false // same-main original document retired by proved navigation
 });
 if(candidateCurrent(scope))return Object.freeze({
  readCandidate:()=>candidateCurrent(scope)?clone(connectionReceipt):null,
  isPublished:receipt=>candidateCurrent(scope)&&published&&equal(connectionReceipt,receipt)
 });
 return null;
}
async function probeConnection(){
 if(!connectionReceipt||!published)return false;
 return await rpc('connection-probe',connectionReceipt)===true;
}
function readConnectivityReceipt(scope){
 const w=connectivityWitness;
 const current=()=>w&&currentOwner&&scope?.role==='main-connectivity'&&same(scope.owner,currentOwner)&&same(w.owner,currentOwner)&&equal(scope.provider,w.provider);
 if(!current())return null;
 return Object.freeze({readIdle:()=>current()?clone(w):null,verifyIdle:witness=>!!current()&&equal(w,witness),
  canRelease:witness=>connectivityOutcome==='abort'&&!!current()&&equal(w,witness),canRetire:()=>false});
}
window.DKDSTauriMainHotUpdateHost=Object.freeze({
 getMainHotUpdateBootstrap:getBootstrap,
 currentMainHotUpdateCandidate:()=>bootstrap,
 currentMainHotUpdateOwner:()=>currentOwner,
 readMainHotUpdateConnectionReceipt:readConnectionReceipt,
 readMainHotUpdateConnectivityReceipt:readConnectivityReceipt,
 probeFixtureConnection:probeConnection,
 hasFixtureConnection:()=>connectionReceipt!==null,
 configureMainHotUpdateOwner(c){if(ownerController)throw Error('Duplicate main owner controller');ownerController=c;},
 configureMainHotUpdateCandidate(c,onPublished){if(candidateController||!bootstrap)throw Error('Main candidate scope unavailable');candidateController=c;callback=onPublished;},
 trace,reportMainHotUpdatePreviewReady:reportPreview,reportMainHotUpdateReady:reportReady,
 isMainHotUpdatePublished:()=>published,
 // The native endpoint refuses every operation outside the isolated hosted fixture.
 runFixture
});
})();
