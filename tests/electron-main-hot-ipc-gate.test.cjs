'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {create}=require('../desktop/main-modules/main-hot-ipc-gate');
test('real host IPC facade denies staged and stale native writes, exact staged selection only, ordinary unaffected',async()=>{
 const raw=new EventEmitter(),handlers=new Map();raw.handle=(c,h)=>handlers.set(c,h);raw.removeHandler=c=>handlers.delete(c);
 let effects=0;const old={mode:'ordinary'},preview={mode:'staged'},live={mode:'live'},stale={mode:'denied'},held={mode:'held'};
 const api=create({ipcMain:raw,mode:e=>e.mode,stagedExternalPackages:e=>({packages:[{version:'2.0.0',scope:e===preview}]})});
 api.handle('plugins:listExternal',()=>({packages:[{version:'1.0.0'}]}));api.handle('system:getRuntimeStatus',()=>({memory:1}));api.handle('tcp:open',()=>++effects);
 const write=()=>effects++;api.on('files:write',write);
 assert.equal(handlers.get('plugins:listExternal')(old).packages[0].version,'1.0.0');
 assert.deepEqual(handlers.get('plugins:listExternal')(preview),{packages:[{version:'2.0.0',scope:true}]});
 assert.equal(handlers.get('system:getRuntimeStatus')(preview).memory,1);
 for(const e of [preview,stale,held]){assert.throws(()=>handlers.get('tcp:open')(e),/no authority/);raw.emit('files:write',e);}
 assert.equal(effects,0);assert.equal(handlers.get('tcp:open')(live),1);raw.emit('files:write',old);assert.equal(effects,2);
 api.removeListener('files:write',write);raw.emit('files:write',old);assert.equal(effects,2);
});

test('native resource operation count and epoch cover async work until settled; staged denial cannot start anything',async()=>{
 const raw=new EventEmitter(),handlers=new Map();raw.handle=(c,h)=>handlers.set(c,h);
 let resolve;const api=create({ipcMain:raw,mode:e=>e.mode,stagedExternalPackages:()=>null});
 api.handle('tcp:exchange',()=>new Promise(r=>{resolve=r;}));
 const pending=handlers.get('tcp:exchange')({mode:'ordinary'});
 assert.deepEqual(api.counts(),{resourceEpoch:1,counts:{tcpOperations:1}});
 assert.throws(()=>handlers.get('tcp:exchange')({mode:'held'}),/no authority/);
 assert.equal(api.counts().resourceEpoch,1);resolve(3);assert.equal(await pending,3);
 assert.deepEqual(api.counts(),{resourceEpoch:1,counts:{tcpOperations:0}});
});

test('private preload connectivity receipt exists only in authenticated exact old-owner dispatch',()=>{
 const {createMainBridge}=require('../desktop/preload-modules/main-hot-update-bridge');
 const ipc=new EventEmitter();ipc.send=()=>{};const bridge=createMainBridge(ipc);
 const owner={pluginId:'org.dkds.synthetic-main',ownerId:'main',projectId:'P',tabId:'T',activityId:'A',sessionId:'S',documentGeneration:'D',version:'1.0.0'},provider={pluginId:'builtin.connectivity-center',version:'1.2.12'},scope={role:'main-connectivity',owner,provider};
 const witness={schema:1,owner,provider,leaseId:'lease',resourceEpoch:3,counts:{tcpSessions:0,tcpOperations:0,smbOperations:0,mcpServers:0,mcpClients:0,mcpRequests:0,aiRequests:0,other:0}};
 let facade;
 assert.equal(bridge.readMainHotUpdateConnectivityReceipt(scope),null);
 assert.equal(bridge.configureMainHotUpdateOwner({
  prepare(){assert.equal(bridge.readMainHotUpdateConnectivityReceipt({...scope,owner:{...owner,projectId:'wrong'}}),null);facade=bridge.readMainHotUpdateConnectivityReceipt(scope);assert.deepEqual(facade.readIdle(),witness);assert.equal(facade.verifyIdle({...witness,resourceEpoch:4}),false);return {ready:true};},
  checkpoint(){assert.equal(facade.verifyIdle(witness),true);assert.equal(facade.canRelease(witness),false);return {};},
  verifyCheckpoint(){return true;},release(){assert.equal(facade.canRelease(witness),true);return {state:'released'};}
 }),true);
 const emit=(method,allowRelease)=>ipc.emit('windows:activityHotOwnerRequest',{}, {requestId:method,method,owner,checkpointIdle:true,witness:{connectivity:witness,allowRelease}});
 emit('prepare',true);assert.equal(facade.readIdle(),null);assert.equal(facade.canRelease(witness),false);emit('checkpoint',false);emit('release',true);assert.equal(facade.verifyIdle(witness),false);
});

test('connected private receipts never leave bootstrap, only exact native connection-finalization marker enables provider grant',async()=>{
 const {createMainBridge}=require('../desktop/preload-modules/main-hot-update-bridge');
 const ipc=new EventEmitter(),sent=[];ipc.send=(channel,payload)=>sent.push([channel,payload]);
 const owner={pluginId:'org.dkds.synthetic-main',ownerId:'main',projectId:'P',tabId:'T',activityId:'A',sessionId:'new',documentGeneration:'new-doc',version:'2'},previousOwner={...owner,sessionId:'old',documentGeneration:'old-doc',version:'1'},provider={pluginId:'builtin.connectivity-center',version:'1.2.12'};
 const descriptor={kind:'main-workspace',phase:'restore',ticket:'ticket',owner,previousOwner,checkpoint:{receipt:'cp',owner:previousOwner,leaseId:'core-lease'},pending:{version:'2',packageDigest:'a'.repeat(64)},connectionLeaseId:'cx',connectivityLeaseId:'provider-cx'};
 const target={schema:1,owner,previousOwner,ticket:'ticket',checkpointReceipt:'cp',leaseId:'cx',nativeGrant:{sessionId:'S',claimedPluginId:owner.pluginId,token:'private-target'},state:{connection:{sessionId:'S'}},runtimeState:{sharedSessionIds:['S']}};
 const foundation={schema:1,provider,owner,previousOwner,ticket:'ticket',checkpointReceipt:'cp',leaseId:'provider-cx',connectionLeaseId:'cx',nativeGrant:target.nativeGrant,session:{sessionId:'S',owner:owner.pluginId,settings:{}}};
 ipc.invoke=async ch=>ch==='windows:mainHotUpdateBootstrap'?{...descriptor,privateReceipts:{target,foundation}}:true;
 const bridge=createMainBridge(ipc),publicDescriptor=await bridge.getMainHotUpdateBootstrap();
 assert.deepEqual(publicDescriptor,descriptor);assert.equal(JSON.stringify(publicDescriptor).includes('private-target'),false);
 const scope={role:'candidate',owner,previousOwner,ticket:'ticket',checkpointReceipt:'cp',connectionLeaseId:'cx'},providerScope={...scope,role:'main-connectivity-candidate',provider,connectivityLeaseId:'provider-cx'};
 const targetFacade=bridge.readMainHotUpdateConnectionReceipt(scope),providerFacade=bridge.readMainHotUpdateConnectivityReceipt(providerScope);
 assert.deepEqual(targetFacade.readCandidate(),target);assert.deepEqual(providerFacade.readCandidate(),foundation);assert.equal(targetFacade.isPublished(target),false);
 assert.equal(bridge.readMainHotUpdateConnectionReceipt({...scope,connectionLeaseId:'wrong'}),null);
 let finalized=0;assert.equal(bridge.configureMainHotUpdateConnectionLive(()=>{assert.equal(providerFacade.isPublished(foundation),true);finalized++;return true;}),true);
 const providerReady={provider,leaseId:'provider-cx',connectionLeaseId:'cx',sessionId:'S',ticket:'ticket',checkpointReceipt:'cp',owner};
 assert.equal(bridge.configureMainHotUpdateCandidate({commit:()=>true,publish:()=>true,rollback:()=>true,connectionProviderAcknowledgement:()=>providerReady},()=>true),true);
 const base={ticket:'ticket',owner,checkpointReceipt:'cp',publicationId:'publication'};
 ipc.emit('windows:mainHotUpdateDecision',{}, {...base,requestId:'commit',method:'commit'});
 ipc.emit('windows:mainHotUpdateDecision',{}, {...base,requestId:'publish',method:'publish'});
 assert.deepEqual(sent.at(-1)[1].providerReady,providerReady);
 ipc.emit('windows:mainHotUpdatePublication',{}, {...base,requestId:'affirm'});
 assert.equal(bridge.isMainHotUpdatePublished(),true);assert.equal(providerFacade.isPublished(foundation),false);
 ipc.emit('windows:mainHotUpdateConnectionLive',{}, {...base,requestId:'bad',method:'connection-live',publicationId:'wrong'});assert.equal(finalized,0);
 ipc.emit('windows:mainHotUpdateConnectionLive',{}, {...base,requestId:'final',method:'connection-live'});assert.equal(finalized,1);assert.equal(targetFacade.isPublished(target),true);
 ipc.emit('windows:mainHotUpdateConnectionLive',{}, {...base,requestId:'retry',method:'connection-live'});assert.equal(finalized,1);
 ipc.emit('windows:mainHotUpdateRevoked',{},base);assert.equal(targetFacade.isPublished(target),false);
});

test('actual gated override catalog serves exact staged signed package and never legacy ordinary pointer',()=>{
 const raw=new EventEmitter(),handlers=new Map();raw.handle=(c,h)=>handlers.set(c,h);let ordinaryReads=0;
 const api=create({ipcMain:raw,mode:e=>e.mode,stagedExternalPackages:()=>({packages:[]}),stagedOverridePackages:(e,legacy)=>({packages:[{id:'com.dkts.keithley-4200',version:'0.8.265',scope:e.scope}]})});
 api.handle('plugins:listOverrides',()=>{ordinaryReads++;return {packages:[{id:'com.dkts.keithley-4200',version:'0.8.264'}]};});
 assert.equal(handlers.get('plugins:listOverrides')({mode:'ordinary'}).packages[0].version,'0.8.264');
 assert.deepEqual(handlers.get('plugins:listOverrides')({mode:'staged',scope:'candidate'}),{packages:[{id:'com.dkts.keithley-4200',version:'0.8.265',scope:'candidate'}]});
 assert.equal(ordinaryReads,1);assert.throws(()=>handlers.get('plugins:listOverrides')({mode:'held'}),/no authority/);
});
