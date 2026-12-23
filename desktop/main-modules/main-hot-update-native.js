'use strict';
// Native same-main WebContents transactional handoff. Production package
// admission and private resource authority are supplied by the signed host.
const crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {sameOwner}=require('./auxiliary-hot-owner-transport');
const {isolatedSession}=require('./auxiliary-hot-candidate-runtime');
const clone=x=>JSON.parse(JSON.stringify(x));
const canonical=x=>JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const workspaceDigest=x=>crypto.createHash('sha256').update(canonical(x)).digest('hex');
const sameWorkspace=(a,b)=>['pluginId','ownerId','projectId','tabId','activityId'].every(k=>typeof a?.[k]==='string'&&a[k]===b?.[k]);
const targetReasons=new Set(['OWNER_SCOPE','RECOVERY_UNAVAILABLE','RECOVERY_FAILED','RECOVERY_LOADING','RECOVERY_PENDING_OTHER_PROJECT','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','UNARCHIVED_RUN','AI_SESSION','EDITOR_TRANSACTION','UNDO_HISTORY','INSTRUMENT_UI_BUSY','DIRTY_DRAFT','FOCUSED_EDIT','RUNTIME_BUSY']);
const transientTargetReasons=new Set(['RECOVERY_LOADING','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','INSTRUMENT_UI_BUSY','RUNTIME_BUSY']);
const providerReasons=new Map([['builtin.status-monitor',new Set(['STATUS_POLL_INFLIGHT'])],['builtin.connectivity-center',new Set(['local-admission-held-or-staged','local-operations-in-flight','local-callbacks-pending','provider-owner-invalid','native-receipt-unavailable','native-idle-witness-invalid','local-state-unavailable','local-interactive-lease-refused','local-interactive-session-unavailable','local-post-lease-verification-refused','local-auxiliary-context','local-settings-visible','local-chat-visible','local-settings-draft','local-ai-task-active','local-mcp-active','local-ai-completion-pending','local-chat-draft-or-private-turn','local-tcp-session-or-draft','local-smb-task-or-draft','local-document-task-or-draft'])]]);
function providerRefusal(lease,status){
 const known=providerReasons.get(lease?.providerId)?.has(lease?.providerReason);
 const transient=lease?.providerId==='builtin.status-monitor'&&lease.providerReason==='STATUS_POLL_INFLIGHT'||lease?.providerId==='builtin.connectivity-center'&&['local-operations-in-flight','local-callbacks-pending'].includes(lease.providerReason);
 return known?{providerId:lease.providerId,providerReason:lease.providerReason,providerRetryable:transient&&lease.providerRetryable===true&&status?.reserved===false&&!status?.localPending}:{};
}
function targetRefusal(owner,lease,status){
 if(owner?.pluginId!=='com.dkts.keithley-4200'||!targetReasons.has(lease?.targetReason))return {};
 return {targetReason:lease.targetReason,targetRetryable:lease.targetRetryable===true&&status?.reserved===false&&!status?.localPending&&transientTargetReasons.has(lease.targetReason)};
}
function create({BrowserWindow,mainWindow,entry,preload,appRoot,ownerTransport,registry,admitPackage=null,allowSynthetic=null,bootDocument=async()=>{},commitSelection=()=>true,beforeFinalize=()=>true,connectionHooks=null,publicationHooks=null,requiresLocalPreflight=false,nonce=crypto.randomUUID,timeoutMs=5000}){
 if(publicationHooks&& !['begin','arm','finalize','authorityAllows','acknowledgeLive','cancelOld','acknowledgeOld'].every(k=>typeof publicationHooks[k]==='function'))throw Error('Incomplete signed global publication hooks.');
 const records=new Map(),expected=pathToFileURL(entry);
 function record(event){return records.get(event?.sender?.id);}
 function exact(event,row){
  if(!row||row.invalid||row.win.isDestroyed()||event?.sender!==row.win.webContents||event.senderFrame!==row.win.webContents.mainFrame)return false;
  try{const u=new URL(event.senderFrame.url);return row.navigationStarted===true&&u.protocol===expected.protocol&&u.host===expected.host&&u.pathname===expected.pathname&&u.searchParams.get('dkdsMainHotTicket')===row.descriptor.ticket;}catch{return false;}
 }
 function invalidate(row){
  row.invalid=true;
  if(row.wait){clearTimeout(row.wait.timer);row.wait.resolve(null);row.wait=null;}
  if(row.pending){clearTimeout(row.pending.timer);row.pending.resolve(false);row.pending=null;}
 }
 function bindWindow(win,row){
  const id=win.webContents.id;records.set(id,row);
  // A native-only controlled load owns the first navigation for this row;
  // any additional navigation invalidates this exact document's authority.
  const start=()=>{if(records.get(id)!==row)return;if(row.navigationStarted)invalidate(row);else row.navigationStarted=true;};
  const gone=()=>{if(records.get(id)===row)invalidate(row);};
  win.webContents.on('did-start-navigation',start);win.webContents.on('render-process-gone',gone);
  win.once('closed',()=>{if(records.get(id)===row){invalidate(row);records.delete(id);}});
  row.detach=()=>{win.webContents.removeListener('did-start-navigation',start);win.webContents.removeListener('render-process-gone',gone);};
 }
 function snapshotValid(snapshot,owner){
  return snapshot?.schema===1&&Array.isArray(snapshot.tabs)&&snapshot.tabs.length>0&&snapshot.activeTabId===owner.tabId&&snapshot.activityId===owner.activityId&&
    new Set(snapshot.tabs.map(t=>t.id)).size===snapshot.tabs.length&&new Set(snapshot.tabs.map(t=>t.projectId)).size===snapshot.tabs.length&&
    snapshot.tabs.every(t=>typeof t.id==='string'&&typeof t.projectId==='string'&&t.host?.projectId===t.projectId&&t.dataModel&&t.pluginState&&Number.isSafeInteger(t.artifactRevision)&&t.artifactRevision>=0)&&
    snapshot.tabs.some(t=>t.id===owner.tabId&&t.projectId===owner.projectId);
 }
 function checkedPackage(packageDigest,owner){
  const pkg=registry.readPackageByDigest(packageDigest);
  if(pkg.manifest.id!==owner.pluginId||pkg.manifest.version!==owner.version||(admitPackage||allowSynthetic||(()=>false))(pkg.manifest)!==true)throw Error('Main candidate package not admitted.');
  return pkg;
 }
 function descriptor(phase,previousOwner,checkpoint,pending,opts={}){
  const owner={...previousOwner,version:pending.version,sessionId:nonce(),documentGeneration:nonce()};
  return clone({kind:'main-workspace',phase,ticket:nonce(),owner,previousOwner,pending,checkpoint,...opts});
 }
 function rowFor(win,d){
  const pkg=checkedPackage(d.pending.packageDigest,d.owner);
  return {win,descriptor:d,pkg,publicationId:nonce(),phase:'staged',invalid:false,navigationStarted:false,bootstrapRead:false,ready:null,wait:null,pending:null,published:false};
 }
 function info(row){const d=row.descriptor,t=d.checkpoint.snapshot.tabs.find(t=>t.id===d.owner.tabId);return {ticket:d.ticket,publicationId:row.publicationId,packageDigest:d.pending.packageDigest,checkpointReceipt:d.checkpoint.receipt,workspaceDigest:d.checkpoint.digest,artifactRevision:t.artifactRevision};}
 function publicationContext(row,authorization){return {descriptor:clone(row.descriptor),info:info(row),pkg:clone(row.pkg),authorization};}
 function nativeBootstrap(event){
  const row=record(event);
  if(!row)return null;
  if(!exact(event,row)||row.bootstrapRead||row.phase!=='staged')return null;
  row.bootstrapRead=true;
  // Exact native package content, not a renderer-provided version or URL.
  const privateReceipts=row.descriptor.phase!=='preview'&&row.descriptor.connectionLeaseId?connectionHooks?.privateReceipts(row.descriptor):null;
  if(row.descriptor.connectionLeaseId&&!privateReceipts)throw Error('Private native candidate connection receipts unavailable.');
  return clone({...row.descriptor,package:{manifest:row.pkg.manifest,files:row.pkg.files},...(privateReceipts?{privateReceipts}:{})});
 }
 function sameSnapshot(snapshot,checkpoint){try{return workspaceDigest(snapshot)===checkpoint.digest&&canonical(snapshot)===canonical(checkpoint.snapshot);}catch{return false;}}
 function receiveReady(event,receipt,preview){
  const row=record(event),d=row?.descriptor;
  const refuse=reason=>{if(row)row.readyFailure=reason;return false;};
  if(!exact(event,row)||!row.bootstrapRead)return refuse('READY_DOCUMENT');
  if((d.phase==='preview')!==preview||!['staged','ready'].includes(row.phase))return refuse('READY_PHASE');
  if(receipt?.ticket!==d.ticket||!sameOwner(receipt.owner,d.owner))return refuse('READY_OWNER');
  if(receipt.checkpointReceipt!==d.checkpoint.receipt||receipt.workspaceDigest!==d.checkpoint.digest||receipt.packageDigest!==d.pending.packageDigest)return refuse('READY_DIGEST');
  if(!sameSnapshot(receipt.snapshot,d.checkpoint))return refuse('READY_SNAPSHOT');
  if(!preview&&(receipt.restored!==true||(d.phase==='rollback'&&receipt.rollbackOfTicket!==d.rollbackOfTicket)))return refuse('READY_RESTORE');
  if(!preview&&d.connectivityLeaseId&&connectionHooks?.verifyReady(receipt.providerReady)!==true)return refuse('READY_PROVIDER');
  if(row.ready)return true;
  row.ready=clone(receipt);row.readyFailure=null;row.phase='ready';
  if(row.wait){clearTimeout(row.wait.timer);row.wait.resolve(row.ready);row.wait=null;}
  return true;
 }
 function waitReady(row){
  if(row.invalid)return Promise.resolve(null);if(row.ready)return Promise.resolve(row.ready);
  return new Promise(resolve=>{row.wait={resolve,timer:setTimeout(()=>{row.wait=null;resolve(null);},timeoutMs)};});
 }
 function decision(row,method){
  if(row.invalid||row.pending)return Promise.resolve(false);
  const d=row.descriptor,requestId=nonce();
  return new Promise(resolve=>{
   row.pending={method,requestId,resolve,timer:setTimeout(()=>{row.pending=null;resolve(false);},timeoutMs)};
   const channel=method==='connection-live'?'windows:mainHotUpdateConnectionLive':method==='live'?'windows:mainHotUpdateLive':method==='affirm'?'windows:mainHotUpdatePublication':'windows:mainHotUpdateDecision';
   try{row.win.webContents.send(channel,{method,requestId,ticket:d.ticket,owner:d.owner,checkpointReceipt:d.checkpoint.receipt,publicationId:row.publicationId});}
   catch{clearTimeout(row.pending.timer);row.pending=null;resolve(false);}
  });
 }
 function decisionReply(event,payload={}){
  const row=record(event),pending=row?.pending,d=row?.descriptor;
  if(!exact(event,row)||!pending||payload.requestId!==pending.requestId||payload.method!==pending.method||payload.ticket!==d.ticket||
    !sameOwner(payload.owner,d.owner)||payload.checkpointReceipt!==d.checkpoint.receipt||(['affirm','live','connection-live'].includes(pending.method)&&payload.publicationId!==row.publicationId))return false;
  if(payload.result===true&&pending.method==='publish'&&d.connectivityLeaseId){if(connectionHooks?.verifyReady(payload.providerReady)!==true)return false;row.providerAck=clone(payload.providerReady);}
  clearTimeout(pending.timer);row.pending=null;pending.resolve(payload.result===true);return true;
 }
 function revoke(row){
  const d=row.descriptor;row.published=false;invalidate(row);
  try{row.win.webContents.send('windows:mainHotUpdateRevoked',{ticket:d.ticket,owner:d.owner,checkpointReceipt:d.checkpoint.receipt,publicationId:row.publicationId});}catch{}
 }
 async function runDecision(row,method){
  let ok=await decision(row,method);if(!ok&&!row.invalid)ok=await decision(row,method);return ok;
 }
 async function settle(row){
  const d=row.descriptor,meta=info(row),refuse=reason=>{row.settleFailure=reason;return false;};
  if(!row.ready||row.invalid||!sameOwner(registry.currentOwner(d.owner),d.owner))return refuse('SETTLE_OWNER');
  if(!await runDecision(row,'commit'))return refuse('SETTLE_LOCAL_COMMIT');
  if(!await runDecision(row,'publish'))return refuse('SETTLE_LOCAL_PUBLISH');
  if(d.connectivityLeaseId&&connectionHooks?.acknowledgeProvider(row.providerAck)!==true)return refuse('SETTLE_PROVIDER');
  if(!registry.arm(d.owner,meta))return refuse('SETTLE_NATIVE_ARM');
  if(!await runDecision(row,'affirm'))return refuse('SETTLE_NATIVE_AFFIRM');
  if(await beforeFinalize({phase:d.phase,owner:d.owner,packageDigest:d.pending.packageDigest})!==true)return refuse('SETTLE_BEFORE_FINALIZE');
  if(publicationHooks&&publicationHooks.arm(publicationContext(row,'local-publication-ack'))!==true)return refuse('SETTLE_GLOBAL_ARM');
  try{registry.finalize(d.owner,meta);}catch(error){if(!registry.authorityAllows(d.owner,row.publicationId))throw error;}
  if(!registry.authorityAllows(d.owner,row.publicationId))return refuse('SETTLE_NATIVE_AUTHORITY');
  if(publicationHooks&&publicationHooks.finalize(publicationContext(row,'native-publication'))!==true)throw Error('Signed global selection requires reconciliation.');
  if(await commitSelection({owner:d.owner,previousOwner:d.previousOwner,packageDigest:d.pending.packageDigest,pkg:clone(row.pkg),phase:d.phase})!==true)throw Error('Main durable selection requires installed-package reconciliation.');
  if(d.connectivityLeaseId){
   if(connectionHooks?.publishProvider(row.providerAck,{...d,publicationId:row.publicationId})!==true)throw Error('Native retained TCP scope requires reconciliation.');
   if(!await runDecision(row,'connection-live'))throw Error('Native retained TCP provider final ACK unavailable; reconcile without rollback.');
  }
  row.published=true;row.phase='published';
  // Privileged startup can begin only after durable publication is confirmed.
  // Losing the live acknowledgement is reconciliation, never blind rollback.
  if(!await runDecision(row,'live'))throw Error('Main durable selection published; live startup acknowledgement unavailable.');
  if(publicationHooks&&publicationHooks.acknowledgeLive(publicationContext(row,'live-ack'))!==true)throw Error('Signed global recovery acknowledgement unavailable.');
  return true;
 }
 function canWrite(event){
  const row=record(event);
  if(!exact(event,row)||!row.published||row.phase!=='published'||row.win!==mainWindow)return false;
  if(registry.authorityAllows(row.descriptor.owner,row.publicationId)&&(!publicationHooks||publicationHooks.authorityAllows(publicationContext(row,'native-publication'))===true))return true;
  revoke(row);return false;
 }
 async function loadRow(row){
  const old=records.get(row.win.webContents.id);if(old&&old!==row){revoke(old);old.detach?.();}
  bindWindow(row.win,row);const url=pathToFileURL(entry);url.searchParams.set('dkdsMainHotTicket',row.descriptor.ticket);await row.win.loadURL(url.href);await bootDocument(row.win,row.descriptor.phase);return waitReady(row);
 }
 async function apply(oldOwner,pending,oldPackageDigest){
  if(!sameOwner(ownerTransport.owner(mainWindow),oldOwner)||!sameOwner(registry.currentOwner(oldOwner),oldOwner))return {state:'pending',reason:'old-owner-unavailable'};
  const selected=registry.recover(oldOwner);
  if(selected?.record?.phase!=='published'||selected.record.packageDigest!==oldPackageDigest||!registry.authorityAllows(oldOwner,selected.record.publicationId))return {state:'pending',reason:'old-package-not-exact'};
  const preflightRequired=requiresLocalPreflight||connectionHooks?.requiresPreflight===true;
  let preflightId=null;
  if(preflightRequired){
   if(typeof ownerTransport.localPending!=='function'||typeof ownerTransport.restoreOrdinary!=='function')return {state:'pending',reason:'connected-local-preflight-unavailable'};
   const admission=await ownerTransport.call(mainWindow,'preflight'),status=ownerTransport.status(mainWindow);
   if(admission?.ready!==true||!sameOwner(admission.owner,oldOwner)||typeof admission.preflightId!=='string'||!admission.preflightId){
    // No native socket hold or generic IPC gate was attempted.
    return {state:status.localPending?'reconcile-required':'deferred-active',reason:admission?.reason||status.reason||'local-preflight-refused',...targetRefusal(oldOwner,admission,status),...providerRefusal(admission,status)};
   }
   preflightId=admission.preflightId;
  }
  const releasePreflight=async(leaseId=null)=>{
   const status=ownerTransport.status(mainWindow);
   if(status.requestPending||!status.localPending||!ownerTransport.reserved(mainWindow))return {state:'reconcile-required'};
   // The local target/providers are still inhibited. Restore exact old native
   // TCP authority and ordinary IPC FIRST, then release local gates.
   if(!sameOwner(registry.currentOwner(oldOwner),oldOwner)||!registry.authorityAllows(oldOwner,registry.recover(oldOwner)?.record?.publicationId)||(connectionHooks&&connectionHooks.abortOld(oldOwner)!==true)||ownerTransport.restoreOrdinary(mainWindow,{owner:oldOwner,preflightId,leaseId})!==true)return {state:'reconcile-required'};
   return leaseId?ownerTransport.call(mainWindow,'release',{leaseId}):ownerTransport.call(mainWindow,'cancelPreflight',{preflightId});
  };
  const lease=await ownerTransport.call(mainWindow,'prepare',preflightRequired?{preflightId}:{});
  if(lease?.ready!==true){
   const status=ownerTransport.status?.(mainWindow);
   if(preflightRequired){
    const known=['preflight-native-refused','preflight-prepare-refused'].includes(status.phase)||status.phase==='reconcile-required'&&ownerTransport.leaseFor(mainWindow);
    const released=known&&!status.requestPending?await releasePreflight(ownerTransport.leaseFor(mainWindow)):null,clean=released?.state==='released';
    const after=ownerTransport.status(mainWindow);return {state:clean?'deferred-active':'reconcile-required',reason:lease?.reason||status.reason||'connected-native-admission-refused',...targetRefusal(oldOwner,lease,after),...providerRefusal(lease,after)};
   }
   const abortUnknown=connectionHooks&&!ownerTransport.reserved?.(mainWindow)&&connectionHooks.abortOld(oldOwner)!==true;
   return {state:status?.reserved||abortUnknown?'reconcile-required':'deferred-active',reason:lease?.reason||status?.reason||'owner-lease-unavailable',...targetRefusal(oldOwner,lease,status),...providerRefusal(lease,status),...(lease?.error||status?.error?{error:String(lease?.error||status.error).slice(0,240)}:{})};
  }
  let preview=null,restore=null,checkpoint=null,navigated=false,connectionFields=null,globalAttempted=false,globalPrepared=false;
  const release=async()=>{if(preflightRequired)return releasePreflight(lease.leaseId);const result=await ownerTransport.call(mainWindow,'release',{leaseId:lease.leaseId});if(result?.state==='released'&&connectionHooks&&connectionHooks.abortOld(oldOwner)!==true)return {state:'reconcile-required'};return result;};
  try{
   if(connectionHooks){connectionFields=connectionHooks.bindLease(lease);if(!connectionFields)throw Error('Private target/provider source lease mismatch.');}
   else if(lease.connectionAdoption||lease.connectivityAdoption)throw Error('Native connected receipt host unavailable.');
   const witness=await ownerTransport.call(mainWindow,'checkpoint',{leaseId:lease.leaseId});
   if(!sameOwner(witness?.owner,oldOwner)||!witness.receipt||!snapshotValid(witness.snapshot,oldOwner))throw Error('Main all-tab checkpoint invalid.');
   checkpoint=clone({...witness,digest:workspaceDigest(witness.snapshot),oldPackageDigest});
   const previewDescriptor=descriptor('preview',oldOwner,checkpoint,pending);
   const previewWin=new BrowserWindow({show:false,webPreferences:{preload,contextIsolation:true,nodeIntegration:false,sandbox:false,partition:'dkds-main-preview-'+nonce(),webSecurity:true,allowRunningInsecureContent:false}});
   preview=rowFor(previewWin,previewDescriptor);isolatedSession(previewWin.webContents.session,appRoot);previewWin.webContents.setWindowOpenHandler(()=>({action:'deny'}));previewWin.webContents.on('will-navigate',e=>e.preventDefault());
   if(!await loadRow(preview))throw Error('Main isolated preview not exact.');
   preview.win.destroy();preview=null;
   if(await ownerTransport.call(mainWindow,'verifyCheckpoint',{leaseId:lease.leaseId,receipt:checkpoint.receipt})!==true||!sameOwner(registry.currentOwner(oldOwner),oldOwner))throw Error('Main old checkpoint changed before navigation.');
   restore=rowFor(mainWindow,descriptor('restore',oldOwner,checkpoint,pending,connectionFields||{}));
   if(publicationHooks){globalAttempted=true;globalPrepared=publicationHooks.begin(publicationContext(restore,'source-checkpoint'))===true;if(!globalPrepared)throw Error('Signed global reservation not acknowledged.');}
   if(connectionHooks&&!connectionHooks.reserve(restore.descriptor))throw Error('Native retained socket reservation failed.');
   if(!registry.reserve(oldOwner,restore.descriptor.owner,info(restore)))throw Error('Main durable reservation failed.');
   // The old document is intentionally retired only after exact isolated
   // preview + all-tab recheck + durable reservation. BrowserWindow and
   // Electron process remain the same; no old native rights survive.
   navigated=true;
   if(await loadRow(restore)&&await settle(restore))return {state:'applied',owner:restore.descriptor.owner};
   throw Error('Main candidate restore or publication failed.');
  }catch(error){
   if(preview&&!preview.win.isDestroyed())preview.win.destroy();
   if(!navigated){
    // A lost disk reservation response may already have retired old durable
    // rights. Do not release its inhibition unless selection is still old.
    if(!sameOwner(registry.currentOwner(oldOwner),oldOwner))return {state:'reconcile-required',error:String(error)};
    if(globalAttempted&&(!globalPrepared||publicationHooks.cancelOld(publicationContext(restore,'old-current'))!==true))return {state:'reconcile-required',error:String(error)};
    const released=await release();if(globalPrepared&&released?.state==='released'&&publicationHooks.acknowledgeOld(publicationContext(restore,'old-released'))!==true)return {state:'reconcile-required',error:String(error)};
    return released?.state==='released'?{state:'rollback',error:String(error)}:{state:'reconcile-required',error:String(error)};
   }
   // Durable finalization cannot be undone by a lost post-publication acknowledgement.
   if(restore?.published||registry.authorityAllows(restore?.descriptor?.owner,restore?.publicationId))return {state:'reconcile-required',owner:restore?.descriptor?.owner,error:String(error)};
   // Old document no longer exists. Do not grant its stale authority even
   // momentarily; atomically reserve a fresh rollback document of old version.
   try{
    revoke(restore);
    const rollback=rowFor(mainWindow,descriptor('rollback',oldOwner,checkpoint,{version:oldOwner.version,packageDigest:oldPackageDigest},{rollbackOfTicket:restore.descriptor.ticket,...(connectionFields||{})}));
    if(connectionHooks&&!connectionHooks.reserve(rollback.descriptor))return {state:'reconcile-required',error:'Native retained socket rollback reservation failed.'};
    if(!registry.beginMainRollback(restore.descriptor.owner,rollback.descriptor.owner,info(restore),info(rollback)))return {state:'reconcile-required',error:String(error)};
    if(!await loadRow(rollback)||!await settle(rollback))return {state:'reconcile-required',error:'Main rollback restore not acknowledged.'};
    return {state:'rollback',owner:rollback.descriptor.owner,error:String(error)};
   }catch(recoveryError){return {state:'reconcile-required',error:String(recoveryError)};}
  }
 }
 // Recovery is an exclusive native startup operation, never a renderer IPC.
 // No old document exists after process death; construct fresh private registry
 // scope and initialize only the staged renderer selected by signed journal.
 async function restoreStartup(plan){
  if(!publicationHooks||!plan||records.size)return {state:'reconcile-required',reason:'startup-recovery-unavailable'};
  const {oldOwner,checkpoint,oldPending,candidatePending,selectedOld,transactionTicket}=plan;
  if(!sameOwner(checkpoint?.owner,oldOwner)||!snapshotValid(checkpoint.snapshot,oldOwner)||workspaceDigest(checkpoint.snapshot)!==checkpoint.digest||
     checkpoint.oldPackageDigest!==oldPending?.packageDigest||oldPending.version!==oldOwner.version||candidatePending?.version===oldOwner.version||
     typeof transactionTicket!=='string'||!transactionTicket)return {state:'reconcile-required',reason:'startup-checkpoint-invalid'};
  try{
   if(!sameOwner(registry.currentOwner(oldOwner),oldOwner)||registry.recover(oldOwner)?.record?.packageDigest!==oldPending.packageDigest)throw Error('Startup private baseline unavailable.');
   // Candidate row is never published on the old-selected path: it is the
   // private native reservation needed for a fresh same-version rollback.
   const failedDescriptor=descriptor('restore',oldOwner,checkpoint,candidatePending);
   if(selectedOld)failedDescriptor.ticket=transactionTicket;
   const failed=rowFor(mainWindow,failedDescriptor);
   if(!registry.reserve(oldOwner,failed.descriptor.owner,info(failed)))throw Error('Startup native reservation unavailable.');
   let target=failed;
   if(selectedOld){
    target=rowFor(mainWindow,descriptor('rollback',oldOwner,checkpoint,oldPending,{rollbackOfTicket:transactionTicket}));
    if(!registry.beginMainRollback(failed.descriptor.owner,target.descriptor.owner,info(failed),info(target)))throw Error('Startup rollback reservation unavailable.');
   }
   if(!await loadRow(target))throw Error('Startup candidate Ready not acknowledged: '+(target.readyFailure||'READY_TIMEOUT'));
   if(!await settle(target))throw Error('Startup exact publication not acknowledged: '+(target.settleFailure||'SETTLE_UNKNOWN'));
   return {state:'recovered',owner:target.descriptor.owner};
  }catch(error){return {state:'reconcile-required',error:String(error)};}
 }
 function requestMode(event){
  const row=record(event);
  if(row){if(!exact(event,row))return 'denied';if(canWrite(event))return 'live';return exact(event,row)?'staged':'denied';}
  if(event?.sender===mainWindow?.webContents&&ownerTransport.reserved?.(mainWindow))return 'held';
  return 'ordinary';
 }
 function stagedExternal(event){const row=record(event);if(!exact(event,row)||requestMode(event)!=='staged')return null;return clone({manifest:row.pkg.manifest,files:row.pkg.files,packageGeneration:require('./plugin-hot-runtime').generation(row.pkg)});}
 return Object.freeze({apply,restoreStartup,requestMode,stagedExternal,nativeBootstrap,previewReady:(e,p)=>receiveReady(e,p,true),ready:(e,p)=>receiveReady(e,p,false),decisionReply,canWrite});
}
module.exports=Object.freeze({create,workspaceDigest});
