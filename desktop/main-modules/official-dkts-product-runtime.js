'use strict';
// Native packaged official DKTS host. All packages come from signed immutable
// archive selection; the legacy file is preserved, never used to certify hot
// authority. Connected scope requires one exact origin plus target/provider receipts.
const path=require('node:path'),crypto=require('node:crypto'),fs=require('node:fs');
const {pathToFileURL,fileURLToPath}=require('node:url');
const {load:loadSeal}=require('./official-dkts-product-seal');
const {acquire}=require('./official-selector-process-lock');
const {create:makeChannel}=require('./official-dkts-plugin-channel');
const {create:chooseSelection,ID}=require('./official-dkts-startup-selection');
const {create:makePublication,createStartup,verifyCheckpoint}=require('./official-dkts-main-publication');
const {create:makeOwner,sameOwner}=require('./auxiliary-hot-owner-transport');
const {create:makeRegistry}=require('./auxiliary-hot-durable-registry');
const {create:makeMain}=require('./main-hot-update-native');
const {generation,exposed}=require('./plugin-hot-runtime');
const {readValidatedPluginPackageBytes:readPackage}=require('../plugin-package-reader');
const {resolvePluginWindow}=require('../plugin-window-manager');
const {create:makeConnection}=require('./official-dkts-hot-connection');
const ACTIVITY='dkts-keithley-4200';
const counts=['tcpSessions','tcpOperations','smbOperations','mcpServers','mcpClients','mcpRequests','aiRequests','other'];
const idle=row=>row&&Number.isSafeInteger(row.resourceEpoch)&&counts.every(k=>row.counts?.[k]===0);
const targetTransient=new Set(['RECOVERY_LOADING','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','INSTRUMENT_UI_BUSY','RUNTIME_BUSY']);
const passiveTarget=new Set(['RECOVERY_LOADING','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING']);
const targetReasons=new Set([...targetTransient,'OWNER_SCOPE','RECOVERY_UNAVAILABLE','RECOVERY_FAILED','RECOVERY_PENDING_OTHER_PROJECT','UNARCHIVED_RUN','AI_SESSION','EDITOR_TRANSACTION','UNDO_HISTORY','DIRTY_DRAFT','FOCUSED_EDIT']);
const providerReasons=new Map([['builtin.status-monitor',new Set(['STATUS_POLL_INFLIGHT'])],['builtin.connectivity-center',new Set(['local-admission-held-or-staged','local-operations-in-flight','local-callbacks-pending','provider-owner-invalid','native-receipt-unavailable','native-idle-witness-invalid','local-state-unavailable','local-interactive-lease-refused','local-interactive-session-unavailable','local-post-lease-verification-refused','local-auxiliary-context','local-settings-visible','local-chat-visible','local-settings-draft','local-ai-task-active','local-mcp-active','local-ai-completion-pending','local-chat-draft-or-private-turn','local-tcp-session-or-draft','local-smb-task-or-draft','local-document-task-or-draft'])]]);
const generalReasons=new Set(['native-resources-busy','native-resources-busy-or-owner-changed','project-document-changed','native-tcp-owner-unavailable','official-native-owner-unavailable','native-resource-scope-changed','local-preflight-refused','owner-lease-unavailable','connected-native-admission-refused','connected-local-preflight-unavailable','deferred-active','local-preflight-unsupported','old-target-rollback-unsupported','cooperative-lease-unsupported','target-not-active']);
function publicOutcome(result){
 const state=['applied','rollback','deferred-active','reconcile-required'].includes(result?.state)?result.state:'deferred-active';
 const targetReason=targetReasons.has(result?.targetReason)?result.targetReason:null,providerReason=providerReasons.get(result?.providerId)?.has(result?.providerReason)?result.providerReason:null;
 const deferredReason=state==='deferred-active'?(targetReason||providerReason||(generalReasons.has(result?.reason)?result.reason:generalReasons.has(result?.deferredReason)?result.deferredReason:'hot-update-deferred')):state==='reconcile-required'?'reconciliation-required':null;
 return {state,...(deferredReason?{deferredReason}:{}),...(targetReason?{targetReason}:{}),...(providerReason?{providerId:result.providerId,providerReason}:{})};
}
function publicDetails(result){const {state,...details}=publicOutcome(result);return details;}
function retryDelay(job,result,now=Date.now()){
 if(result?.state!=='deferred-active')return null;
 const provider=result.providerRetryable===true&&(result.providerId==='builtin.status-monitor'&&result.providerReason==='STATUS_POLL_INFLIGHT'||result.providerId==='builtin.connectivity-center'&&['local-operations-in-flight','local-callbacks-pending'].includes(result.providerReason));
 const target=result.targetRetryable===true&&targetTransient.has(result.targetReason);
 if(!provider&&!target)return null;
 // Only passive recovery/poll conditions get a longer bounded window. A
 // genuine logical run is never interrupted: each attempt re-enters the
 // authenticated cooperative preflight before native reservation.
 const passive=provider||passiveTarget.has(result.targetReason),limit=passive?40:8;
 if(job.attempts>=limit||now-job.retryStartedAt>=60000)return null;
 job.attempts++;
 return Math.min(2000,300+job.attempts*200);
}

function pendingJob(staged,scope,frame,now=Date.now()){
 return {staged,scope,frame,attempts:0,retryStartedAt:now,result:null};
}
function approvedCheck(staged,installedVersion){
 const revision=staged?.revision,version=revision?.version,sha256=revision?.digest,bytes=staged?.bytes;
 if(revision?.id!==ID||!/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(version||'')||!/^[a-f0-9]{64}$/.test(sha256||'')||!Number.isSafeInteger(bytes)||bytes<=0||bytes>10*1024*1024||!staged.pkg||staged.pkg.manifest?.id!==ID||staged.pkg.manifest?.version!==version||!/^[a-f0-9]{64}$/.test(staged.oldDigest||''))throw Error('Durable exact signed approval unavailable.');
 return {version,sha256,bytes,installedVersion,available:true};
}
const selectorPointer=directory=>path.join(directory,'selection-'+crypto.createHash('sha256').update(ID).digest('hex')+'.json');
function hasSelectorPointer(directory){try{const dir=fs.lstatSync(directory);if(!dir.isDirectory()||dir.isSymbolicLink())return false;const file=fs.lstatSync(selectorPointer(directory));return file.isFile()&&!file.isSymbolicLink();}catch{return false;}}
function hasExistingSelector(directory){
 try{const st=fs.lstatSync(directory);if(!st.isDirectory()||st.isSymbolicLink())return true;
  return hasSelectorPointer(directory)||fs.readdirSync(directory).some(name=>/^((recovery|journal)-[a-f0-9]{64}\.checkpoint|selection-[a-f0-9]{64}\.json)$/.test(name));
 }catch(error){return error?.code!=='ENOENT';}
}
function blockedRecovery(app,reason){
 const message='已保留已签名插件和原工程恢复记录，未打开空白工程。请使用兼容的 DKTS 版本完成恢复。';
 return Object.freeze({production:true,deferNativeStartup:true,recoveryBlocked:true,availability:()=>false,mode:()=> 'denied',protectWindow:()=>{},loadWindow:()=>Promise.reject(Error(message+' '+String(reason||'').slice(0,160))),exitBlocked:()=>app.exit(1),certifyHotSocket:()=>false,credentialFor:()=>null,ownerReply:()=>false,bootstrap:()=>null,previewReady:()=>false,ready:()=>false,decisionReply:()=>false,canWrite:()=>false});
}
async function create({app,appRoot,productAppId,BrowserWindow,primary,packageRuntime,resourceSnapshot,hasOtherWindows,defaultSession,loadOrdinary,tcpRuntime}){
 const directory=path.join(app.getPath('userData'),'official-dkts-verified-selector-v1'),existing=app?.isPackaged===true&&productAppId==='studio.dk.test'&&hasExistingSelector(directory);
 if(existing&&!hasSelectorPointer(directory))return blockedRecovery(app,'原恢复记录的签名选择指针缺失。');
 let seal;try{seal=loadSeal({app,appRoot,productAppId,readPackage,readBuiltinPlugin:packageRuntime.readBuiltinPluginPackage});}catch(error){return existing?blockedRecovery(app,'原签名基线校验失败。'):{unavailable:true,reason:String(error.message||error)};}
 if(!seal)return existing?blockedRecovery(app,'原签名基线不可用。'):null;
 const baselineWindow=resolvePluginWindow(appRoot,ACTIVITY,[],[]);
 const compatibleTop=pkg=>{const w=resolvePluginWindow(appRoot,ACTIVITY,[],[pkg]);return !!baselineWindow&&!!w&&w.pluginId===ID&&w.activity===ACTIVITY&&w.version===pkg.manifest.version&&['mode','persistence','artifactHydration','prewarm','reuse'].every(k=>w[k]===baselineWindow[k]);};
 const lease=await acquire(app.getPath('userData'));
 let channel,selection;
 try{
  channel=makeChannel({...seal,directory,readPackage,compatibleTop,verifyCheckpoint,readOnly:!lease?.held(),proveExclusiveNativeProcess:()=>lease?.held()===true});
  selection=chooseSelection({baselineVersion:seal.baselineVersion,signedSelection:channel.selected(),legacy:packageRuntime.readOfficialLegacyOverride(),readPackage,writer:channel.writer===true});
 }catch(error){await lease?.close().catch(()=>{});return existing?blockedRecovery(app,'原签名选择记录需要核对。'):{unavailable:true,reason:String(error.message||error)};}
 packageRuntime.configureOfficialSelection(selection);
 const startup=selection.writer&&channel.recover().state==='recovery-required'?createStartup({channel,readPackage,verifyNative}):null;
 // If a newer legacy runtime is active, never overwrite it or replay an
 // incompatible signed checkpoint into its ordinary workspace.
 const secondaryRecoveryPending=selection.writer!==true&&channel.selected().recoveryRequired===true;
 let active=null,transport=null,ownerRegistry=null,pending=null,retry=null,scheduled=null,inProgress=false,startupResult=null,lastOutcome=null,bootstrap=null,connectivityWitness=null,connectedSource=false,supportQuery=null;
 const connection=makeConnection({primary,tcpRuntime,resourceSnapshot});
 const entry=path.join(appRoot,'src','index.html'),preload=path.join(appRoot,'desktop','preload.js'),expected=pathToFileURL(entry);
 function verifyNative(phase,c){return c?.authorization===phase&&lease?.held()===true;}
 function exactMain(event){
  const win=primary(),wc=win?.webContents;try{const u=new URL(event?.senderFrame?.url);return !!wc&&!win.isDestroyed()&&event.sender===wc&&event.senderFrame===wc.mainFrame&&u.protocol===expected.protocol&&u.host===expected.host&&u.pathname===expected.pathname;}catch{return false;}
 }
 function currentScope(event,scope){return exactMain(event)&&scope?.pluginId===ID&&scope.activityId===ACTIVITY&&scope.version===selection.current().manifest.version&&typeof scope.tabId==='string'&&typeof scope.projectId==='string'&&scope.tabId&&scope.projectId&&['ordinary','live'].includes(mode(event));}
 function mode(event){return active?.requestMode(event)||(startup&&event?.sender===primary()?.webContents?'denied':'ordinary');}
 async function hotSupported(event,scope,still){
  if(!still())return null;
  const win=primary(),frame=event.senderFrame;
  if(supportQuery){const q=supportQuery;return q.frame===frame&&['pluginId','version','activityId','tabId','projectId'].every(k=>q.scope[k]===scope[k])?q.promise:null;}
  const bootstrap={ownerWebContentsId:win.webContents.id,projectTabId:scope.tabId,project:{host:{projectId:scope.projectId}},activityId:scope.activityId,pluginWindow:{pluginId:ID,version:scope.version}};
  const query=makeOwner({bootstrapFor:w=>w===win?bootstrap:null,isReady:w=>w===win&&w.webContents.mainFrame===frame&&still(),expectedUrl:expected.href,timeoutMs:4000});
  const row={transport:query,scope,frame,promise:null};supportQuery=row;
  row.promise=Promise.resolve().then(async()=>{const observed=await query.call(win,'currentScope');if(!observed||!still())return null;return query.call(win,'supports');}).then(result=>still()&&result?.supported===true?result:result?.supported===false?result:null).finally(()=>{query.dispose(win);if(supportQuery===row)supportQuery=null;});
  return row.promise;
 }
 function rawCandidate(event){const next=active?.stagedExternal(event);if(!next||next.manifest.id!==ID)throw Error('Exact staged official archive unavailable.');return next;}
 function overrides(event){const next=rawCandidate(event),rows=packageRuntime.readInstalledPluginOverrides();return {...rows,packages:[...rows.packages.filter(p=>p.manifest?.id!==ID),next]};}
 function external(){return packageRuntime.readInstalledExternalPlugins();}
 const supported=()=>selection.writer&&lease?.held()===true&&!secondaryRecoveryPending;
 const scopeCopy=s=>({pluginId:ID,version:s.version,activityId:ACTIVITY,tabId:s.tabId,projectId:s.projectId});
 const registry=()=>makeRegistry({directory:path.join(app.getPath('userData'),'official-dkts-native-owner-v1',crypto.randomUUID())});
 function dispatchWitness(win,method,owner){
  if(connectedSource)return connection.sourceDispatch(method);
  if(method==='release'&&!transport.reserved(win)&&sameOwner(connectivityWitness?.owner,owner))return {connectivity:connectivityWitness,allowRelease:true};
  const state=resourceSnapshot();if(!idle(state))return null;
  if(method==='prepare')connectivityWitness={schema:1,owner,provider:{pluginId:'builtin.connectivity-center',version:'1.2.12'},leaseId:crypto.randomUUID(),resourceEpoch:state.resourceEpoch,counts:state.counts};
  if(!connectivityWitness||state.resourceEpoch!==connectivityWitness.resourceEpoch)return null;
  return {connectivity:connectivityWitness,allowRelease:false};
 }
 function nativeMain(win,publicationHooks,connected=false){
  return makeMain({BrowserWindow,mainWindow:win,entry,preload,appRoot,ownerTransport:transport,registry:ownerRegistry,admitPackage:m=>m.id===ID,timeoutMs:20000,publicationHooks,requiresLocalPreflight:true,...(connected?{connectionHooks:connection.hooks(ownerRegistry)}:{}),
   commitSelection:({pkg,packageDigest})=>generation(pkg)===packageDigest&&selection.publish(pkg,channel.selected())===true});
 }
 async function applyPending(){
  if(inProgress||!pending||!supported()||startup&&startupResult?.state!=='recovered')return {state:'pending',reason:'official-native-owner-unavailable'};
  if(hasOtherWindows())return {state:'deferred-active',reason:'native-resources-busy'};
  const win=primary();if(!win||win.isDestroyed()||win.webContents.mainFrame!==pending.frame||selection.current().manifest.version!==pending.scope.version)return {state:'deferred-active',reason:'project-document-changed'};
  const job=pending,approved=channel.approved();
  if(!approved||approved.revision?.id!==ID||approved.revision.version!==job.staged.revision.version||approved.revision.digest!==job.staged.revision.digest||approved.oldDigest!==job.staged.oldDigest)return {state:'reconcile-required',reason:'durable-approval-changed'};
  const plan=connection.preparePlan(win,job.scope);if(!plan)return {state:'deferred-active',reason:'native-resources-busy-or-owner-changed'};
  if(retry&&retry.connected!==(plan.kind==='connected')){if(transport?.reserved(win))return {state:'reconcile-required',reason:'native-resource-scope-changed'};retry=null;}
  inProgress=true;
  try{
   if(!retry){
    ownerRegistry=registry();const old=ownerRegistry.stagePackage(selection.current()),next=ownerRegistry.stagePackage(job.staged.pkg);
    if(old.packageDigest!==generation(selection.current())||next.packageDigest!==generation(job.staged.pkg))throw Error('Native signed package generation mismatch.');
    bootstrap={ownerWebContentsId:win.webContents.id,projectTabId:job.scope.tabId,project:{host:{projectId:job.scope.projectId}},activityId:ACTIVITY,pluginWindow:{pluginId:ID,version:job.scope.version}};
    connectedSource=plan.kind==='connected';
    transport=makeOwner({bootstrapFor:w=>w===win?bootstrap:null,isReady:w=>w===win,expectedUrl:expected.href,timeoutMs:12000,dispatchWitness,initialDocumentIdentity:w=>w===win&&w.webContents.mainFrame===plan.frame?plan.seed:null});
    const owner=transport.owner(win);if(!owner||!ownerRegistry.initialize(owner,old.packageDigest))throw Error('Exact native source owner unavailable.');
    if(connectedSource&&!connection.bind(plan,owner,ownerRegistry))return {state:'deferred-active',reason:'native-tcp-owner-unavailable'};
    const publication=makePublication({channel,staged:job.staged,oldPackage:old.package,verifyNative});active=nativeMain(win,publication,connectedSource);
    retry={owner,oldDigest:old.packageDigest,next:{version:job.staged.revision.version,packageDigest:next.packageDigest},connected:connectedSource};
   }else if(retry.connected&&!connection.bind(plan,retry.owner,ownerRegistry))return {state:'deferred-active',reason:'native-tcp-owner-unavailable'};
   const result=await active.apply(retry.owner,retry.next,retry.oldDigest);
   if(result.state==='applied'||result.state==='rollback'){pending=null;retry=null;}
   else if(result.state==='reconcile-required'||transport.reserved(win))retry=null;
   return result;
  }finally{inProgress=false;}
 }
 function schedule(event,job,delay=300){
  if(scheduled)return;
  scheduled=setTimeout(async()=>{scheduled=null;if(pending!==job)return;
   let result;try{result=await applyPending();}catch(error){result={state:'reconcile-required',reason:String(error.message||error)};}
   // The old source keeps an active measurement or unsupported resource live.
   // Retry only exact bounded transient read/recovery reasons; no busy loop.
   const outcome=publicOutcome(result),state=outcome.state;
   if(pending===job)job.result={...result,...outcome};
   const nextDelay=retryDelay(job,result);
   if(nextDelay!==null){schedule(event,job,nextDelay);return;}
   lastOutcome={version:job.staged.revision.version,...outcome};
   if(state!=='applied'){const finite=v=>typeof v==='string'&&/^[A-Za-z0-9_.-]{1,80}$/.test(v)?v:null;console.warn('[DKTS signed hot outcome]',JSON.stringify({version:job.staged.revision.version,state,reason:finite(result.reason),targetReason:finite(result.targetReason),providerId:finite(result.providerId),providerReason:finite(result.providerReason),localPending:transport?.localPending?.(primary())===true,nativeHeld:transport?.reserved?.(primary())===true,connection:connection.diagnostics(job.scope)}));}
   const target=primary()?.webContents;if(target&&!target.isDestroyed())try{target.send('plugins:officialDktsHotStatus',{version:job.staged.revision.version,...outcome});}catch{}
  },delay);
 }
 async function request(event,input){
  const scope=input?.scope;if(selection.mode()!=='signed'||!currentScope(event,scope))throw Error('Official DKTS update owner unavailable.');
  if(!supported()){
   if(input.operation==='check')return {version:selection.current().manifest.version,installedVersion:selection.current().manifest.version,pendingVersion:'',available:false,hotUpdate:true,deferredReason:'official-writer-unavailable'};
   throw Error('另一 DKTS 进程正在持有官方更新权限。');
  }
  const nativeScope=scopeCopy(scope),frame=event.senderFrame,still=()=>lease?.held()===true&&currentScope(event,nativeScope)&&event.senderFrame===frame&&primary()?.webContents.mainFrame===frame;
  if(input.operation==='check'){
   const eligibility=await hotSupported(event,nativeScope,still);if(eligibility?.supported!==true)throw Error('当前工作区不支持已签名的协作热更新，请先更新 DKTS 主程序。');
   if(!still())throw Error('Official update source project changed.');
   // Exact native approval survives a normal process exit. Startup's existing
   // automatic check binds it to the freshly authenticated actual project and
   // schedules the ordinary cooperative handoff, without network or a second
   // user approval. No old renderer, hardware or checkpoint is assumed idle.
   let row;
   const approved=channel.approved();
   if(approved&&!inProgress){
    row=approvedCheck(approved,selection.current().manifest.version);
    if(!pending){pending=pendingJob(approved,nativeScope,frame);retry=null;schedule(event,pending);}
    else if(pending.staged.revision.digest!==approved.revision.digest)throw Error('Durable approved stage differs from current pending transaction.');
   }else if(pending){
    // An active signed transaction already owns the immutable archive.
    const version=pending.staged.revision.version,sha256=pending.staged.revision.digest;
    row={version,sha256,installedVersion:selection.current().manifest.version,available:true};
   }else{
    try{row=await channel.check(still);}catch(error){
     if(!lastOutcome||!['applied','rollback'].includes(lastOutcome.state))throw error;
     row={version:lastOutcome.version,installedVersion:selection.current().manifest.version,available:false};
    }
    if(!still()||(await hotSupported(event,nativeScope,still))?.supported!==true||!still())throw Error('Official update source project changed.');
   }
   return {...row,pendingVersion:pending?.staged.revision.version||'',hotUpdate:true,...(pending?{hotState:inProgress||scheduled?'applying':pending.result?.state||'staged',hotStateVersion:pending.staged.revision.version,...(pending.result?publicDetails(pending.result):{})}:lastOutcome?{hotState:lastOutcome.state,hotStateVersion:lastOutcome.version,...publicDetails(lastOutcome)}:{})};
  }
  if(input.operation==='install'){
   if(typeof input.version!=='string'||!/^[a-f0-9]{64}$/.test(input.sha256||'')||inProgress)throw Error('Exact official update request unavailable.');
   const eligibility=await hotSupported(event,nativeScope,still);if(eligibility?.supported!==true||!still())throw Error('当前工作区尚不支持已签名的协作热更新。');
   if(pending?.result?.state==='reconcile-required')throw Error('上次插件更新需要恢复确认，现有工程已保留。');
   if(retry&&pending?.staged.revision.version!==input.version)throw Error('Previous native update awaits reconciliation.');
   if(!pending||pending.staged.revision.version!==input.version||pending.staged.revision.digest!==input.sha256){
    const approved=channel.approved(),sameApproved=approved?.revision?.version===input.version&&approved.revision.digest===input.sha256;
    const staged=sameApproved?approved:await channel.stage({version:input.version,sha256:input.sha256},still);
    if(!still()||(await hotSupported(event,nativeScope,still))?.supported!==true||!still())throw Error('Official update source document or project changed.');
    // Never report staging or schedule a candidate until the native selector
    // atomically persists this exact approved signed revision and old digest.
    if(channel.approve(staged)!==true)throw Error('Durable signed approval not acknowledged.');
    if(scheduled){clearTimeout(scheduled);scheduled=null;}
    pending=pendingJob(staged,nativeScope,frame);retry=null;
   }else{
    const approved=channel.approved();
    if(!approved||approved.revision.version!==input.version||approved.revision.digest!==input.sha256||approved.oldDigest!==pending.staged.oldDigest)throw Error('Durable signed approval changed.');
    const changed=pending.frame!==frame||pending.scope.tabId!==nativeScope.tabId||pending.scope.projectId!==nativeScope.projectId;
    if(changed&&retry){if(transport?.reserved?.(primary())||channel.recover().state!=='ready'||pending.result?.state!=='deferred-active')throw Error('前次更新仍在恢复确认。');retry=null;}
    if(!retry){pending.scope=nativeScope;pending.frame=frame;}
    if(!scheduled){pending.attempts=0;pending.retryStartedAt=Date.now();}
   }
   schedule(event,pending);return {ok:true,version:pending.staged.revision.version,pendingVersion:pending.staged.revision.version,requiresRestart:false,hotPending:true,installationKind:'official-signed'};
  }
  throw Error('Unknown official plugin update operation.');
 }
 async function loadWindow(win){
  if(!startup)return typeof loadOrdinary==='function'?loadOrdinary(win):win.loadFile(entry);
  ownerRegistry=registry();const old=ownerRegistry.stagePackage(startup.oldPackage),next=ownerRegistry.stagePackage(startup.candidatePackage);
  if(old.packageDigest!==startup.plan.oldPending.packageDigest||next.packageDigest!==startup.plan.candidatePending.packageDigest||!ownerRegistry.initialize(startup.plan.oldOwner,old.packageDigest))throw Error('Fresh official startup baseline registry unavailable.');
  transport={owner:()=>null,reserved:()=>false};active=nativeMain(win,startup.hooks);
  startupResult=await active.restoreStartup(startup.plan);if(startupResult.state!=='recovered')throw Error('Official exact workspace recovery not acknowledged.');return startupResult;
 }
 // Scope staged network/file requests to immutable application assets. Ordinary
 // sessions remain untouched; this host installs the one defaultSession rule.
 if(defaultSession?.webRequest)defaultSession.webRequest.onBeforeRequest((details,done)=>{
  let deny=false;try{
   const win=primary(),wc=win?.webContents;
   const restricted=!!wc&&!win.isDestroyed()&&['held','staged','denied'].includes(mode({sender:wc,senderFrame:wc.mainFrame}));
   if(restricted){const u=new URL(details.url);if(u.protocol==='file:'){const file=path.resolve(fileURLToPath(u)),base=path.resolve(appRoot);deny=file!==base&&!file.toLowerCase().startsWith(base.toLowerCase()+path.sep);}else deny=!['data:','blob:','about:'].includes(u.protocol);}
  }catch{deny=true;}done({cancel:deny});
 });
 const protectWindow=win=>{win.webContents.on('will-navigate',event=>{if(!['ordinary','live'].includes(mode({sender:win.webContents,senderFrame:win.webContents.mainFrame})))event.preventDefault();});win.webContents.setWindowOpenHandler(()=>({action:['ordinary','live'].includes(mode({sender:win.webContents,senderFrame:win.webContents.mainFrame}))?'allow':'deny'}));};
 return Object.freeze({production:true,deferNativeStartup:!!startup,supported,availability:event=>selection.mode()==='signed'&&exactMain(event)&&['ordinary','live'].includes(mode(event)),request,mode,external,overrides,loadWindow,protectWindow,certifyHotSocket:(owner,row)=>supported()&&owner?.version===selection.current().manifest.version&&connection.certify(owner,row),credentialFor:e=>exactMain(e)&&['ordinary','live'].includes(mode(e))?connection.credentialFor(e):null,
  ownerReply:(e,p)=>transport?.reply?.(e,p)===true||supportQuery?.transport.reply(e,p)===true,bootstrap:e=>active?.nativeBootstrap(e)||null,previewReady:(e,p)=>active?.previewReady(e,p)||false,ready:(e,p)=>active?.ready(e,p)||false,decisionReply:(e,p)=>active?.decisionReply(e,p)||false,
  legacyMode:selection.mode(),recoveryPending:secondaryRecoveryPending});
}
module.exports=Object.freeze({create,hasExistingSelector,blockedRecovery,publicOutcome,retryDelay,pendingJob,approvedCheck});