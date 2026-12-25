'use strict';
// Real Electron main-host integration, presently admitted only by an unpackaged,
// native offline proof harness with exact package digests. No renderer endpoint
// can enable this adapter. Normal installed application remains unchanged.
const path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {create:makeOwner,sameOwner}=require('./auxiliary-hot-owner-transport');
const {create:makeRegistry}=require('./auxiliary-hot-durable-registry');
const {create:makeMain}=require('./main-hot-update-native');
const {isolatedSession}=require('./auxiliary-hot-candidate-runtime');
const {generation,exposed}=require('./plugin-hot-runtime');
const SYNTHETIC='org.dkds.synthetic-main';
function create({app,appRoot,BrowserWindow,ipcMain,primary,lookupExternal,listExternal,planFor,commit,hasOtherWindows,certifiedDigests,resourceSnapshot,targetId=SYNTHETIC,failCandidatePublication=false,connectedRemotePort=0,tcpRuntime=()=>null,officialFixture=null}){
 const runner=process.env.RUNNER_TEMP,profile=app.getPath('userData');
 if(![SYNTHETIC,'com.dkts.keithley-4200','com.example.cooperative-algorithm-provider'].includes(targetId)||app.isPackaged||process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!runner||!fs.existsSync(profile)||!(certifiedDigests instanceof Set)||!certifiedDigests.size)throw Error('Offline synthetic hosted product proof only.');
 const relative=path.relative(fs.realpathSync(runner),fs.realpathSync(profile));
 if(!/^dkds-electron-main-product-[A-Za-z0-9]+$/.test(relative)||fs.lstatSync(profile).isSymbolicLink())throw Error('Disposable synthetic profile required.');
 if(connectedRemotePort&&(typeof connectedRemotePort!=='function'||targetId!=='com.dkts.keithley-4200'))throw Error('Certified disposable DKTS-identity loopback proof required.');
 if(officialFixture&&(targetId!=='com.dkts.keithley-4200'||connectedRemotePort||typeof officialFixture.channel!=='function'||typeof officialFixture.staged!=='function'||typeof officialFixture.recovering!=='boolean'))throw Error('Disposable signed startup proof scope invalid.');
 const registry=makeRegistry({directory:path.join(app.getPath('userData'),officialFixture?.recovering?'main-hot-recovery-proof-'+require('node:crypto').randomUUID():'main-hot-proof-private')});
 const entry=path.join(appRoot,'src','index.html'),preload=path.join(appRoot,'desktop','preload.js');
 let active=null,transport=null,bootstrap=null,connectivityWitness=null,retry=null,broker=null,sourceGrant=null,sourceOwner=null,publishedOwner=null,startupResult=null;
 const connected=connectedRemotePort!==0;
 const certifyHotSocket=(owner,row)=>connected&&owner.pluginId===targetId&&row.socket.remoteAddress==='127.0.0.1'&&row.socket.remotePort===connectedRemotePort();
 const makeBroker=()=>require('./tcp-hot-private-receipt').create({authority:tcpRuntime().hotAuthority,owner:sourceOwner,nativeGrant:sourceGrant,resourceSnapshot});
 const credentialFor=event=>{const win=primary();if(!broker||event?.sender!==win?.webContents||event.senderFrame!==win.webContents.mainFrame)return null;return broker.credentialFor(publishedOwner||sourceOwner);};
 const zeroCounts=s=>s&&Number.isSafeInteger(s.resourceEpoch)&&['tcpSessions','tcpOperations','smbOperations','mcpServers','mcpClients','mcpRequests','aiRequests','other'].every(k=>s.counts?.[k]===0);
 const certified=pkg=>pkg?.manifest?.id===targetId&&certifiedDigests.has(generation(pkg));
 function mode(event){return active?.requestMode(event)||(officialFixture?.recovering&&event?.sender===primary()?.webContents?'denied':'ordinary');}
 function external(event){const candidate=active?.stagedExternal(event);if(!candidate||!certified(candidate))throw Error('Exact staged package unavailable.');
  const listed=listExternal();return {...listed,packages:[...(listed.packages||[]).filter(p=>p.manifest?.id!==targetId).map(exposed),candidate]};
 }
 async function apply(scope,raw){
  if(active&&retry){if(hasOtherWindows()||scope?.projectId!==retry.scope.projectId||scope?.tabId!==retry.scope.tabId||scope?.sessionId!==retry.scope.sessionId||generation(raw)!==retry.pending.packageDigest)return {state:'deferred-active',reason:'retry-scope-changed'};if(connected)broker=makeBroker();const result=await active.apply(retry.owner,{version:retry.pending.package.manifest.version,packageDigest:retry.pending.packageDigest},retry.oldPkg.packageDigest);if(result.state!=='deferred-active'||transport.reserved(primary()))retry=null;return result;}
  if(active||hasOtherWindows())return {state:'deferred-active',reason:'existing-window-or-transaction'};
  const win=primary(),old=lookupExternal(targetId);
  if(!win||win.isDestroyed()||!certified(old)||scope?.pluginId!==targetId||scope.activityId!==old.manifest.workspace?.activity||typeof scope.projectId!=='string'||typeof scope.tabId!=='string')return {state:'pending',reason:'unverified-offline-owner'};
  const plan=planFor(raw);
  if(plan.installationKind!=='external'||!certified(plan.pkg)||generation(plan.previousPackage)!==generation(old)||plan.pkg.manifest.version===old.manifest.version)return {state:'pending',reason:'unverified-offline-package'};
  const oldPkg=registry.stagePackage(old),pending=registry.stagePackage(plan.pkg);
  if(!certified(oldPkg.package)||!certified(pending.package))throw Error('Canonical package digest is not certified.');
  bootstrap={ownerWebContentsId:win.webContents.id,projectTabId:scope.tabId,project:{host:{projectId:scope.projectId}},activityId:scope.activityId,pluginWindow:{pluginId:targetId,version:old.manifest.version}};
  transport=makeOwner({bootstrapFor:w=>w===win?bootstrap:null,isReady:w=>w===win,expectedUrl:pathToFileURL(entry).href,timeoutMs:10000,dispatchWitness:(_win,method,scope)=>{
   const current=resourceSnapshot();if(connected)return broker?.sourceDispatch(method)||null;if(!zeroCounts(current))return null;
   if(method==='prepare')connectivityWitness={schema:1,owner:scope,provider:{pluginId:'builtin.connectivity-center',version:'1.2.12'},leaseId:require('node:crypto').randomUUID(),resourceEpoch:current.resourceEpoch,counts:current.counts};
   if(!connectivityWitness||connectivityWitness.resourceEpoch!==current.resourceEpoch)return null;
   return {connectivity:connectivityWitness,allowRelease:['prepare','release'].includes(method)};
  }});
  const owner=transport.owner(win);if(!owner||!registry.initialize(owner,oldPkg.packageDigest))return {state:'pending',reason:'native-owner-unavailable'};
  if(connected){const tcp=tcpRuntime(),nativeOrigin=tcp?.nativeOrigin(win.webContents);sourceOwner=owner;sourceGrant=tcp?.hotAuthority.claim(scope.sessionId,owner,nativeOrigin);if(!sourceGrant)return {state:'deferred-active',reason:'unclaimed-or-nonexclusive-native-session'};broker=makeBroker();}
  let publicationHooks=null;
  if(officialFixture){
   const channel=await officialFixture.channel(),stage=await officialFixture.staged();
   if(!stage||generation(stage.pkg)!==pending.packageDigest||stage.oldDigest!==channel.selected()?.revision?.digest)throw Error('Exact signed fixture staging unavailable.');
   const publication=require('./official-dkts-main-publication').create({channel,staged:stage,oldPackage:oldPkg.package,verifyNative:(phase,context)=>context?.authorization===phase});
   const crash=phase=>{if(officialFixture.crashPhase===phase){fs.writeSync(process.stdout.fd,'WINDOWS ELECTRON SIGNED GLOBAL CRASH '+phase.toUpperCase()+'\n');process.kill(process.pid,'SIGKILL');}};
   publicationHooks={...publication,begin:c=>{const ok=publication.begin(c);if(ok)crash('reserved');return ok;},finalize:c=>{const ok=publication.finalize(c);if(ok)crash('published');return ok;}};
  }
  active=makeMain({BrowserWindow,mainWindow:win,entry,preload,appRoot,ownerTransport:transport,registry,allowSynthetic:m=>m.id===targetId,timeoutMs:15000,publicationHooks,
    ...(connected?{connectionHooks:{bindLease:lease=>broker.bindPreparation(lease.connectionAdoption,lease.connectivityAdoption)?{connectionLeaseId:lease.connectionAdoption.leaseId,connectivityLeaseId:lease.connectivityAdoption.leaseId}:null,
      reserve:d=>broker.reserve(d),privateReceipts:d=>broker.candidateReceipts({...d,checkpointReceipt:d.checkpoint.receipt}),verifyReady:r=>broker.verifyProviderReady(r),
      acknowledgeProvider:r=>broker.acknowledgeProvider(r),publishProvider:(r,d)=>{const ok=broker.publish(r,x=>registry.authorityAllows(x.owner,d.publicationId));if(ok)publishedOwner=d.owner;return ok;},abortOld:o=>broker.abort(exact=>sameOwner(exact,o)&&sameOwner(registry.currentOwner(exact),o)&&registry.authorityAllows(o,registry.recover(o)?.record?.publicationId))}}:{}),
    bootDocument:async(candidate,phase)=>{
      // Hosted proof only: certify actual public native IPC sees a staged
      // document, not just the renderer-side SDK wrapper. Empty TCP payload
      // cannot create a socket; exact native authority denial is required.
      const result=await candidate.webContents.executeJavaScript(`(async()=>{let denial='';try{await electronAPI.tcpOpen({});}catch(error){denial=String(error);}const catalog=await electronAPI.pluginExternalList();return {denial,version:catalog.packages.find(p=>p.manifest.id==='${targetId}')?.manifest.version};})()`);
      const expected=phase==='rollback'?old.manifest.version:pending.package.manifest.version;
      if(!result.denial.includes('Main hot-update document has no authority for tcp:open')||result.version!==expected)throw Error('Actual staged native IPC authority/catalog proof failed.');
    },
    beforeFinalize:({phase})=>!(failCandidatePublication&&phase==='restore'),
    commitSelection:({pkg,phase,packageDigest})=>{
      if(!certified(pkg)||packageDigest!==generation(pkg)||generation(lookupExternal(targetId))!==oldPkg.packageDigest)return false;
      if(phase==='rollback')return packageDigest===oldPkg.packageDigest;
      const fresh=planFor(pkg);if(generation(fresh.previousPackage)!==oldPkg.packageDigest||generation(fresh.pkg)!==generation(pkg))return false;
      commit(fresh,{confirmedPlan:plan});
      return generation(lookupExternal(targetId))===packageDigest;
    }
  });
  // Old renderer stays alive if preview or admission fails. Native gate still
  // denies any stale trial document; this instance is one transaction per app.
  const result=await active.apply(owner,{version:pending.package.manifest.version,packageDigest:pending.packageDigest},oldPkg.packageDigest);
  // No unknown preparation may be forgotten. A definitive idle denial can be retried.
  if(result.state==='deferred-active'&&!transport.reserved(win))retry={scope,owner,pending,oldPkg};
  return result;
 }
 async function loadWindow(win){
  if(!officialFixture?.recovering)return win.loadURL(pathToFileURL(entry).href);
  const channel=await officialFixture.channel(),readPackage=require('../plugin-package-reader').readValidatedPluginPackageBytes;
  const recovery=require('./official-dkts-main-publication').createStartup({channel,readPackage,verifyNative:(phase,context)=>context?.authorization===phase});
  if(!recovery||!certified(recovery.oldPackage)||!certified(recovery.candidatePackage))throw Error('Exact signed startup fixture recovery unavailable.');
  const old=registry.stagePackage(recovery.oldPackage),candidate=registry.stagePackage(recovery.candidatePackage);
  if(old.packageDigest!==recovery.plan.oldPending.packageDigest||candidate.packageDigest!==recovery.plan.candidatePending.packageDigest||!registry.initialize(recovery.plan.oldOwner,old.packageDigest))throw Error('Fresh private native startup registry unavailable.');
  active=makeMain({BrowserWindow,mainWindow:win,entry,preload,appRoot,ownerTransport:{owner:()=>null,reserved:()=>false},registry,allowSynthetic:m=>m.id===targetId,timeoutMs:20000,publicationHooks:recovery.hooks,
   bootDocument:async(candidateWindow,phase)=>{
    const result=await candidateWindow.webContents.executeJavaScript(`(async()=>{let denial='';try{await electronAPI.tcpOpen({});}catch(error){denial=String(error);}return {denial,version:(await electronAPI.pluginExternalList()).packages.find(p=>p.manifest.id==='${targetId}')?.manifest.version};})()`);
    const expected=recovery.plan.selectedOld?recovery.oldPackage.manifest.version:recovery.candidatePackage.manifest.version;
    if(!result.denial.includes('Main hot-update document has no authority for tcp:open')||result.version!==expected)throw Error('Actual startup staged authority/catalog proof failed.');
   },
   commitSelection:({pkg,packageDigest})=>{
    if(!certified(pkg)||generation(pkg)!==packageDigest)return false;
    const selected=channel.selected();if(generation(readPackage(selected.bytes))!==packageDigest)return false;
    if(generation(lookupExternal(targetId))===packageDigest)return true;
    const plan=planFor(pkg);if(plan.installationKind!=='external'||generation(plan.pkg)!==packageDigest)return false;
    commit(plan,{confirmedPlan:plan});return generation(lookupExternal(targetId))===packageDigest;
   }
  });
  const result=await active.restoreStartup(recovery.plan);
  if(result.state!=='recovered')throw Error('Actual signed startup restore failed: '+JSON.stringify(result));
  startupResult=result;return result;
 }
 return Object.freeze({mode,external,apply,certifyHotSocket,recoveryResult:()=>startupResult,credentialFor,loadWindow,protectWindow:win=>{if(officialFixture)win.webContents.on('console-message',(_event,details,message)=>{const value=typeof details?.message==='string'?details.message:typeof message==='string'?message:'';if(/\[DKDS startup\]|hot.update|restore|recovery|invalid/i.test(value))console.log('SIGNED SYNTHETIC RENDERER:',value.slice(0,300));});isolatedSession(win.webContents.session,appRoot);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',event=>event.preventDefault());},ownerReply:(e,p)=>transport?.reply(e,p),bootstrap:e=>active?.nativeBootstrap(e)||null,previewReady:(e,p)=>active?.previewReady(e,p)||false,ready:(e,p)=>active?.ready(e,p)||false,decisionReply:(e,p)=>active?.decisionReply(e,p)||false});
}
function offlineEntry(env){
 const {app,BrowserWindow,ipcMain,primary,get,set,planFor,commit}=env;
 function enableOfflineMainHotProof(certifiedDigests,proofOptions={}){
  if(get()||app.isReady()||app.isPackaged)throw Error('Offline main hot proof must be configured before app ready.');
  const adapter=create({...env,ipcMain:env.rawIpcMain,certifiedDigests,targetId:proofOptions.targetId,failCandidatePublication:proofOptions.failCandidatePublication===true,connectedRemotePort:proofOptions.connectedRemotePort||0,tcpRuntime:env.tcp,officialFixture:proofOptions.officialFixture||null,hasOtherWindows:()=>BrowserWindow.getAllWindows().some(w=>w!==primary()&&!w.isDestroyed()),resourceSnapshot:()=>{
   const s=ipcMain.counts(),c=s.counts;
   // No standalone native MCP client implementation exists in this host:
   // inbound clients require the counted MCP server and pending dispatch.
   return {resourceEpoch:s.resourceEpoch,counts:{tcpSessions:env.tcp()?.sessionCount()??-1,tcpOperations:c.tcpOperations||0,smbOperations:c.smbOperations||0,mcpServers:env.mcp()?.status?.().running?1:0,mcpClients:0,mcpRequests:(c.mcpRequests||0)+env.pendingMcpRequests.size,aiRequests:c.aiRequests||0,other:(c.other||0)+env.pendingCapabilityInvocations.size}};
  }});
  set(adapter);return Object.freeze({apply:(scope,pkg)=>adapter.apply(scope,pkg),primary,recoveryResult:()=>adapter.recoveryResult(),install:pkg=>commit(planFor(pkg))});
 }
 return Object.freeze({enableOfflineMainHotProof});
}
function bindRaw(rawIpcMain,get){
  rawIpcMain.handle('windows:mainHotUpdateBootstrap',event=>get()?.bootstrap(event)||null);
  rawIpcMain.handle('windows:mainHotUpdatePreviewReady',(event,payload)=>get()?.previewReady(event,payload)||false);
  rawIpcMain.handle('windows:mainHotUpdateReady',(event,payload)=>get()?.ready(event,payload)||false);
  for(const name of ['Decision','Publication','ConnectionLive','Live'])rawIpcMain.on('windows:mainHotUpdate'+name+'Reply',(event,payload)=>get()?.decisionReply(event,payload));
}
function tcpOptions(get){return {certifiedHotOwner:(owner,row)=>get()?.certifyHotSocket(owner,row)===true,credentialFor:event=>get()?.credentialFor(event)||null};}
module.exports=Object.freeze({create,offlineEntry,bindRaw,tcpOptions,SYNTHETIC});
