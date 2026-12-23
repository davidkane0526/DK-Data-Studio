'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),{isDeepStrictEqual}=require('node:util');
const base='../src/core/plugins/kernel/modules/';
const ctx=require(base+'context'),{runtimeFacts}=require(base+'host-facade');
const {runtimeFacade,verifySourceConnection,verifyCandidateConnection,verifyConnectivityIdle}=require(base+'hot-update-connection');
const {create:createOwner}=require(base+'hot-update-owner'),{create:createMain}=require(base+'main-hot-update-owner'),{create:createCandidate}=require(base+'hot-update-candidate');
const owner=Object.freeze({pluginId:'com.dkts.keithley-4200',ownerId:'main',projectId:'project',tabId:'tab',activityId:'activity',sessionId:'old',documentGeneration:'doc1',version:'1'});
const successor=Object.freeze({...owner,sessionId:'new',documentGeneration:'doc2',version:'2'});
const state={phase:'connected',connection:{sessionId:'fixture-session'},identity:{id:'instrument-fixture'},settings:{},inventory:{},inventoryError:null,inventoryTrace:[],diagnostic:null};
const witness={schema:1,owner,leaseId:'private-native-lease',nativeGrant:{token:'old-fixture-grant',sessionId:state.connection.sessionId,claimedPluginId:owner.pluginId},state,runtimeState:{sharedSessionIds:[state.connection.sessionId],topologyProfile:{},corunReceipt:null}};
const clone=x=>JSON.parse(JSON.stringify(x));
const projectState={settings:{rawArtifact:'existing'},existingData:{rows:[1,2]}};
function oldFixture(){
 let current=owner,verified=true,local=true,released=false,verifyCalls=0,seq=0;
 const source={readOldOwner:()=>current,canLease:(o,id)=>o===owner||o.pluginId===owner.pluginId?{...witness.nativeGrant}:null,nonce:()=>witness.leaseId,canRelease:()=>released,canRetire:()=>false,verifyOldWitness(w){verifyCalls++;return verified&&isDeepStrictEqual(w,witness);}};
 const host={readMainHotUpdateOwner:()=>current,readSourceHotUpdateConnectionReceipt:()=>source};
 const instance={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,prepareHotUpdate:request=>({ready:true,owner:request,connectionAdoption:clone(witness),verify:()=>local,release:()=>true})};
 return {host,instance,verify:()=>verifySourceConnection(host,owner,witness),next:()=>String(++seq),setLocal:v=>local=v,setNative:v=>verified=v,revoke:()=>current=null,released:()=>released=true,get verifyCalls(){return verifyCalls;}};
}
test('owner private witness is sent only in attested prepare response, never the project checkpoint, and verify rechecks both leases',()=>{
 const f=oldFixture(),scope=[{}],target={instance:f.instance,version:owner.version};
 const ctl=createOwner({readBinding:()=>({owner,scope,artifactRevision:4,pendingArtifacts:false}),inspect:()=>target,lock:()=>()=>true,freeze:()=>()=>{},snapshot:()=>projectState,nonce:f.next,verifyConnection:(o,w)=>verifySourceConnection(f.host,o,w)});
 const prep=ctl.prepare(owner);assert.equal(prep.ready,true);assert.equal(prep.connectionAdoption.nativeGrant.token,'old-fixture-grant');
 const cp=ctl.checkpoint({owner,leaseId:prep.leaseId});assert.deepEqual(cp.pluginState,projectState);assert.equal(JSON.stringify(cp).includes('fixture-grant'),false);assert.equal(JSON.stringify(cp).includes('private-native-lease'),false);
 const check={owner,leaseId:prep.leaseId,receipt:cp.receipt,artifactRevision:4};assert.equal(ctl.verifyCheckpoint(check),true);assert.ok(f.verifyCalls>=5);
 f.setLocal(false);assert.equal(ctl.verifyCheckpoint(check),false);f.setLocal(Promise.resolve(true));assert.equal(ctl.verifyCheckpoint(check),false);
 f.setLocal(true);f.setNative(false);assert.equal(ctl.verifyCheckpoint(check),false);assert.equal(ctl.release({owner,leaseId:prep.leaseId}).state,'released');
 const denied=oldFixture();const bad=createOwner({readBinding:()=>({owner,scope,artifactRevision:4,pendingArtifacts:false}),inspect:()=>({instance:denied.instance,version:owner.version}),lock:()=>()=>true,freeze:()=>()=>{},snapshot:()=>projectState,nonce:denied.next});assert.equal(bad.prepare(owner).ready,false);
});
test('main owner keeps private adoption separate from all-tab checkpoint and rejects unverified source',()=>{
 const f=oldFixture(),definition={},provider={pluginId:'builtin.connectivity-center',version:'1.2.12'},providerOwner={...owner,...provider};
 const connectivityWitness={schema:1,owner,provider,leaseId:'provider-native-lease',resourceEpoch:1,counts:{tcpSessions:1,tcpOperations:0,smbOperations:0,mcpServers:0,mcpClients:0,mcpRequests:0,aiRequests:0,other:0},allowedSession:witness.nativeGrant};
 const connectivityAdoption={providerOwner,targetOwner:owner,leaseId:connectivityWitness.leaseId,session:{sessionId:witness.nativeGrant.sessionId,owner:owner.pluginId,settings:{host:'fixture',port:1234}}};
 f.host.readMainHotUpdateConnectivityReceipt=()=>({readIdle:()=>connectivityWitness,verifyIdle:()=>true});
 const rows=[{id:owner.pluginId,version:owner.version,activityId:owner.activityId,instance:f.instance,definition},{id:provider.pluginId,version:provider.version,instance:{prepareMainHotUpdate:request=>({ready:true,owner:request,connectivityWitness,connectivityAdoption,verify:()=>true,release:()=>true})},definition:{}}];
 const ctl=createMain({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>()=>true,freeze:()=>()=>{},capture:()=>({snapshot:{activeTabId:owner.tabId,tabs:[{pluginState:projectState}]},verify:()=>true}),nonce:f.next,verifyConnection:(o,w)=>verifySourceConnection(f.host,o,w),verifyConnectivity:(o,p,w)=>verifyConnectivityIdle(f.host,o,p,w)});
 const prep=ctl.prepare(owner);assert.equal(prep.ready,true);assert.equal(prep.connectionAdoption.nativeGrant.sessionId,'fixture-session');assert.equal(prep.connectivityAdoption.session.sessionId,'fixture-session');
 const cp=ctl.checkpoint({owner,leaseId:prep.leaseId});assert.equal(JSON.stringify(cp).includes('fixture-grant'),false);assert.equal(ctl.verifyCheckpoint({owner,leaseId:prep.leaseId,receipt:cp.receipt}),true);
 f.setNative(false);assert.equal(ctl.verifyCheckpoint({owner,leaseId:prep.leaseId,receipt:cp.receipt}),false);assert.equal(ctl.release({owner,leaseId:prep.leaseId}).state,'released');
});
test('runtime getter is exact plugin/version and each cached method rejects revoked source dispatch',()=>{
 const f=oldFixture(),previous=ctx.state.host;ctx.state.host=f.host;
 try{
  const facts=runtimeFacts(owner.pluginId,owner.version),privateApi=facts.hotUpdateConnectionReceipt;
  assert.equal(runtimeFacts('other',owner.version).hotUpdateConnectionReceipt,null);assert.equal(runtimeFacts(owner.pluginId,'wrong').hotUpdateConnectionReceipt,null);
  assert.deepEqual(privateApi.readOldOwner(),owner);assert.equal(privateApi.canLease({...owner,tabId:'wrong'},state.connection.sessionId),null);assert.equal(privateApi.canLease(owner,state.connection.sessionId).token,'old-fixture-grant');
  f.released();assert.equal(privateApi.canRelease(witness),true);
  f.revoke();assert.equal(facts.hotUpdateConnectionReceipt,null);assert.equal(privateApi.readOldOwner(),null);assert.equal(privateApi.canRelease(witness),false);assert.equal(privateApi.canLease(owner,state.connection.sessionId),null);
 }finally{ctx.state.host=previous;}
});
function candidateFixture(){
 const descriptor={kind:'main-workspace',ticket:'native-ticket',owner:successor,previousOwner:owner,pending:{version:successor.version,packageDigest:'a'.repeat(64)},connectionLeaseId:witness.leaseId,checkpoint:{owner,leaseId:'core-checkpoint-lease',receipt:'checkpoint-receipt',artifactRevision:4,pluginState:projectState}};
 const original={schema:1,ticket:descriptor.ticket,owner:successor,previousOwner:owner,checkpointReceipt:descriptor.checkpoint.receipt,leaseId:witness.leaseId,nativeGrant:{...witness.nativeGrant,token:'new-fixture-grant'},state,runtimeState:witness.runtimeState};
 let current=descriptor,wire=clone(original),published=false,staged=true,restores=0;
 const native={readCandidate:()=>wire,isPublished:()=>published};
 const host={readHotUpdateCandidate:()=>current,readCandidateHotUpdateConnectionReceipt:()=>native,hotUpdateStaged:()=>staged};
 const tab={id:owner.tabId,projectId:owner.projectId,pluginState:{[owner.pluginId]:projectState}};
 const instance={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true};
 const controller=createCandidate({descriptor,inspect:()=>({instance,version:successor.version}),readProject:()=>tab,restore:()=>{restores++;return true;},capture:()=>projectState,release:()=>true,verifyConnection:()=>verifyCandidateConnection(host,descriptor)});
 const request={ticket:descriptor.ticket,owner:successor,checkpointReceipt:descriptor.checkpoint.receipt};
 return {descriptor,host,original,controller,request,change:v=>wire=v,revoke:()=>current=null,approveNative:()=>published=true,releaseCore:()=>staged=false,get restores(){return restores;}};
}
test('candidate private connection receipt is pinned across getters, cannot publish before both markers, and fails on revoked authority',()=>{
 const f=candidateFixture(),previous=ctx.state.host;ctx.state.host=f.host;
 try{
  const runtime=runtimeFacts(successor.pluginId,successor.version),a=runtime.hotUpdateConnectionReceipt;
  assert.equal(runtimeFacts('other','2').hotUpdateConnectionReceipt,null);assert.equal(a.staged,true);const receipt=a.readCandidate();assert.equal(receipt.nativeGrant.token,'new-fixture-grant');assert.equal(a.isPublished(receipt),false);
  assert.equal(f.controller.restoreCheckpoint(),true);assert.equal(f.controller.ready().restored,true);assert.equal(f.controller.commit(f.request),true);assert.equal(f.controller.publish(f.request),true);
  f.approveNative();assert.equal(a.isPublished(receipt),false,'host local staged barrier still closed');f.releaseCore();assert.equal(a.isPublished(receipt),true);assert.equal(a.isPublished({...receipt,leaseId:'replay'}),false);
  f.change({...clone(f.original),nativeGrant:{...f.original.nativeGrant,token:'misbound'}});assert.equal(runtime.hotUpdateConnectionReceipt,null);assert.equal(a.isPublished(receipt),false);assert.equal(f.controller.publish(f.request),false);
  f.revoke();assert.equal(a.staged,true);assert.equal(a.readCandidate(),null);assert.equal(a.isPublished(receipt),false);
 }finally{ctx.state.host=previous;}
});
test('candidate refuses mismatched lease, predecessor, or null connected grant before restore',()=>{
 for(const change of [r=>({...r,leaseId:'wrong'}),r=>({...r,previousOwner:{...r.previousOwner,documentGeneration:'wrong'}}),r=>({...r,nativeGrant:null})]){
  const f=candidateFixture();f.change(change(clone(f.original)));assert.equal(runtimeFacade(f.host,successor.pluginId,successor.version),null);assert.throws(()=>f.controller.restoreCheckpoint(),/checkpoint/);assert.equal(f.restores,0);
 }
});

test('actual dedicated host bridge keeps native connection getters scoped to exact owner and revokes marker on document change',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const window={};for(const file of ['hot-update-owner.js','hot-update-candidate.js'])vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/plugin-window',file),'utf8'),{window});
 const old=oldFixture();let scopeOwner=owner,sourceCalls=0;
 const bridge={configureHotUpdateOwner(){},currentHotUpdateOwner:()=>scopeOwner&&({owner:scopeOwner,checkpointIdle:true}),readActivityHotUpdateConnectionReceipt(scope){sourceCalls++;assert.equal(scope.owner.pluginId,owner.pluginId);return {readOldOwner:()=>scopeOwner};}};
 const oldHost=window.DKDSPluginWindowHotUpdateOwner.host({bridge,body:()=>({inert:false}),readScope:()=>({ready:true,pendingArtifacts:false,pluginId:owner.pluginId,version:owner.version,projectId:owner.projectId,tabId:owner.tabId,activityId:owner.activityId,identity:[{}],artifactRevision:4})});
 assert.equal(oldHost.readSourceHotUpdateConnectionReceipt({role:'source',owner:{...owner,tabId:'wrong'}}),null);assert.ok(oldHost.readSourceHotUpdateConnectionReceipt({role:'source',owner}));assert.equal(sourceCalls,1);scopeOwner=null;assert.equal(oldHost.readSourceHotUpdateConnectionReceipt({role:'source',owner}),null);
 const f=candidateFixture(),bootstrap={pluginWindow:{pluginId:owner.pluginId,version:successor.version},project:{host:{projectId:owner.projectId}},projectTabId:owner.tabId,activityId:owner.activityId,artifactRevision:4};
 let descriptor=f.descriptor,callback,published=false;const element={inert:false};
 const b={currentHotUpdateCandidate:()=>descriptor,configureHotUpdateCandidate(_controller,onNative){callback=onNative;},reportHotUpdateCandidateReady(){},isHotUpdateCandidatePublished:()=>published,readActivityHotUpdateConnectionReceipt:scope=>f.host.readCandidateHotUpdateConnectionReceipt(scope)};
 const runtime=window.DKDSPluginWindowHotUpdateCandidate.create({bridge:b,bootstrap,body:()=>element});
 assert.equal(runtime.staged(),true);const scope={role:'candidate',owner:successor,ticket:f.descriptor.ticket,checkpointReceipt:f.descriptor.checkpoint.receipt,connectionLeaseId:witness.leaseId};
 assert.ok(runtime.host.readCandidateHotUpdateConnectionReceipt(scope));assert.equal(runtime.host.readCandidateHotUpdateConnectionReceipt({...scope,connectionLeaseId:'wrong'}),null);
 runtime.host.registerHotUpdateCandidate({staged:()=>false});runtime.host.releaseHotUpdateCandidate();published=true;assert.equal(callback(),true);assert.equal(runtime.staged(),false);assert.equal(element.inert,false);
 descriptor={...descriptor,owner:{...successor,documentGeneration:'revoked'}};assert.equal(runtime.host.readHotUpdateCandidate(),null);assert.equal(runtime.host.readCandidateHotUpdateConnectionReceipt(scope),null);assert.equal(runtime.staged(),true);assert.equal(element.inert,true);
});

test('main owner only forwards bounded DKTS refusal codes; transient retry requires clean release',()=>{
 function refusal({reason,pluginId=owner.pluginId,release,throws=false,ready=false}={}){
  let count=0;const scope={...owner,pluginId};
  const instance={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,
   prepareHotUpdate:()=>{if(throws)throw Error('secret-device-token');return {ready,reason,details:'secret-device-token',release};}};
  const ctl=createMain({readOwner:()=>scope,inspectActive:()=>[{id:pluginId,version:owner.version,activityId:owner.activityId,instance,definition:{}}],lock:()=>()=>{count++;return true;},freeze:()=>()=>{},capture:()=>{throw Error('unexpected checkpoint');},nonce:()=>String(++count)});
  const result=ctl.prepare(scope);assert.equal(result.ready,false);assert.equal(JSON.stringify(result).includes('secret-device-token'),false);
  return {result,ctl,scope,count};
 }
 for(const reason of ['RECOVERY_LOADING','RECOVERY_WRITE_PENDING','RECOVERY_JOURNAL_PENDING','INSTRUMENT_UI_BUSY','RUNTIME_BUSY']){
  const {result,count}=refusal({reason});assert.equal(result.targetReason,reason);assert.equal(result.targetRetryable,true);assert.equal(count,2);
 }
 for(const reason of ['OWNER_SCOPE','RECOVERY_UNAVAILABLE','RECOVERY_FAILED','RECOVERY_PENDING_OTHER_PROJECT','UNARCHIVED_RUN','AI_SESSION','EDITOR_TRANSACTION','UNDO_HISTORY','DIRTY_DRAFT','FOCUSED_EDIT']){
  const {result}=refusal({reason});assert.equal(result.targetReason,reason);assert.equal(result.targetRetryable,false);
 }
 for(const opts of [{reason:'secret-device-token'},{reason:'RUNTIME_BUSY',pluginId:'unrelated-plugin'},{reason:'RUNTIME_BUSY',ready:true},{throws:true}]){
  const {result}=refusal(opts);assert.equal(result.targetReason,undefined);assert.equal(result.targetRetryable,undefined);
 }
 let permitsRelease=false;
 const {result,ctl,scope,count}=refusal({reason:'RUNTIME_BUSY',release:()=>{if(!permitsRelease)throw Error('secret-device-token');return true;}});
 assert.equal(result.state,'reconcile-required');assert.equal(result.targetReason,'RUNTIME_BUSY');assert.equal(result.targetRetryable,false);assert.equal(count,1);
 assert.equal(ctl.prepare(scope).reason,'main-owner-not-current');
 permitsRelease=true;assert.equal(ctl.release({owner:scope,leaseId:result.leaseId}).state,'released');
});

test('known transient blocker survives native-held release failure but new admission needs exact abort and release',()=>{
 const provider={pluginId:'builtin.connectivity-center',version:'1.2.12'},status={pluginId:'builtin.status-monitor',version:'1'},w={schema:1,owner,provider,leaseId:'native-zero',resourceEpoch:1,counts:{tcpSessions:0,tcpOperations:0,smbOperations:0,mcpServers:0,mcpClients:0,mcpRequests:0,aiRequests:0,other:0}};
 for(const [blocked,code,retryable] of [[owner,'RECOVERY_LOADING',true],[owner,'DIRTY_DRAFT',false],[status,'STATUS_POLL_INFLIGHT',true],[status,'secret-credential-text',false]]){
  let nativeAborted=false,block=true,seq=0,unlocks=0;
  const foundation={prepareMainHotUpdate:request=>({ready:true,owner:request,connectivityWitness:w,verify:()=>true,release:()=>nativeAborted})};
  const target={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,prepareHotUpdate:req=>block&&blocked===owner?{ready:false,reason:code,details:'secret-credential-text'}:{ready:true,owner:req,release:()=>true}};
  const monitor={prepareMainHotUpdate:req=>block&&blocked===status?{ready:false,reason:code,details:'secret-credential-text'}:{ready:true,owner:req,release:()=>true}};
  const rows=[{id:provider.pluginId,version:provider.version,definition:{},instance:foundation},{id:status.pluginId,version:status.version,definition:{},instance:monitor},{id:owner.pluginId,version:owner.version,definition:{},instance:target}];
  const ctl=createMain({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>()=>{unlocks++;return true;},freeze:()=>()=>{},capture:()=>{throw Error('not idle');},nonce:()=>String(++seq),verifyConnectivity:()=>true});
  const deferred=ctl.prepare(owner);assert.equal(deferred.state,'reconcile-required');assert.equal(deferred.blockedPluginId,blocked.pluginId);assert.equal(deferred.retryAfterNativeAbort,retryable?true:undefined);assert.equal(deferred.targetRetryable||deferred.providerRetryable||false,false);
  assert.equal(JSON.stringify(deferred).includes('secret-credential-text'),false);
  assert.equal(ctl.prepare(owner).reason,'main-owner-not-current');assert.equal(unlocks,0);
  assert.equal(ctl.release({owner,leaseId:'wrong'}).state,'stale');assert.equal(ctl.release({owner,leaseId:deferred.leaseId}).state,'reconcile-required');assert.equal(unlocks,0);
  nativeAborted=true;assert.equal(ctl.release({owner,leaseId:deferred.leaseId}).state,'released');assert.equal(unlocks,1);
  // Fresh native admission: same owner, new exact lease after state changed.
  block=false;const fresh=ctl.prepare(owner);assert.equal(fresh.ready,true);assert.notEqual(fresh.leaseId,deferred.leaseId);assert.equal(ctl.release({owner,leaseId:fresh.leaseId}).state,'released');
 }
});
test('status monitor poll reason is retryable only for exact finite provider and clean release',()=>{
 let code='STATUS_POLL_INFLIGHT',seq=0;
 const target={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,prepareHotUpdate:req=>({ready:true,owner:req,release:()=>true})};
 const status={id:'builtin.status-monitor',version:'1',definition:{},instance:{prepareMainHotUpdate:()=>({ready:false,reason:code})}};
 const rows=[{id:owner.pluginId,version:owner.version,definition:{},instance:target},status];
 const ctl=createMain({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>()=>true,freeze:()=>()=>{},capture:()=>{},nonce:()=>String(++seq)});
 const poll=ctl.prepare(owner);assert.equal(poll.reason,'deferred-active');assert.equal(poll.providerId,status.id);assert.equal(poll.providerReason,code);assert.equal(poll.providerRetryable,true);assert.equal(poll.retryAfterNativeAbort,undefined);
 code='secret';const unknown=ctl.prepare(owner);assert.equal(unknown.blockedPluginId,status.id);assert.equal(unknown.providerReason,undefined);assert.equal(unknown.providerRetryable,undefined);assert.equal(JSON.stringify(unknown).includes('secret'),false);
});

test('connected main preflight checks logical acquisition first, never freezes project or provider while measuring between exchanges',()=>{
 let active=true,heldTarget=false,heldProvider=false,locked=false,frozen=false,nativeReads=0,logicalStarts=0,seq=0,providerCalls=0;
 const provider={pluginId:'builtin.connectivity-center',version:'1.2.12'},target={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,
  prepareMainHotUpdatePreflight:o=>{if(active)return {ready:false,reason:'RUNTIME_BUSY'};heldTarget=true;return {ready:true,owner:o,preflightId:'target',verify:()=>heldTarget&&!active,release:()=>{heldTarget=false;return true;}};},
  prepareHotUpdate:(o,id)=>{nativeReads++;assert.equal(id,'target');return {ready:false,reason:'RUNTIME_BUSY'};}};
 const foundation={prepareMainHotUpdatePreflight:(o,{targetOwner})=>{providerCalls++;assert.equal(heldTarget,true);assert.equal(targetOwner.pluginId,owner.pluginId);heldProvider=true;return {ready:true,owner:o,preflightId:'provider',verify:()=>heldProvider,release:()=>{heldProvider=false;return true;}};},
  prepareMainHotUpdate:()=>{nativeReads++;throw Error('not reserved');}};
 const rows=[{id:provider.pluginId,version:provider.version,definition:{},instance:foundation},{id:owner.pluginId,version:owner.version,definition:{},instance:target}];
 const ctl=createMain({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>{locked=true;return()=>{locked=false;return true;}},freeze:()=>{frozen=true;return()=>{frozen=false;}},capture:()=>{throw Error('unexpected checkpoint');},nonce:()=>String(++seq)});
 const busy=ctl.preflight(owner);assert.equal(busy.ready,false);assert.equal(busy.targetReason,'RUNTIME_BUSY');assert.equal(providerCalls,0);assert.equal(locked,false);assert.equal(frozen,false);assert.equal(nativeReads,0);
 // Existing measurement is free to continue between actual TCP exchanges.
 assert.equal(heldProvider,false);assert.equal(heldTarget,false);logicalStarts++;
 active=false;const pre=ctl.preflight(owner);assert.equal(pre.ready,true);assert.equal(heldTarget&&heldProvider&&locked&&frozen,true);assert.equal(nativeReads,0);
 assert.equal(ctl.prepare(owner).ready,false);assert.equal(ctl.prepare(owner,{preflightId:'wrong'}).reason,'main-preflight-not-current');assert.equal(ctl.cancelPreflight({owner,preflightId:'wrong'}).state,'stale');assert.equal(locked,true);
 assert.throws(()=>ctl.checkpoint({owner,leaseId:pre.preflightId}),/stale/);
 assert.equal(ctl.cancelPreflight(pre).state,'released');assert.equal(heldTarget||heldProvider||locked||frozen,false);assert.equal(ctl.cancelPreflight(pre).state,'released');assert.equal(logicalStarts,1);
});
test('connected main local preflight verifies all cooperative runtimes before global freeze and releases prior local gate on refusal',()=>{
 let targetHeld=false,providerCalls=0,global=0,seq=0;
 const target={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,prepareMainHotUpdatePreflight:o=>{targetHeld=true;return {ready:true,owner:o,preflightId:'t',verify:()=>targetHeld,release:()=>{targetHeld=false;return true;}};}};
 const foundation={prepareMainHotUpdatePreflight:()=>{providerCalls++;return {ready:false,reason:'local-operations-in-flight'};}};
 const rows=[{id:'builtin.connectivity-center',version:'1.2.12',definition:{},instance:foundation},{id:owner.pluginId,version:owner.version,definition:{},instance:target}];
 const ctl=createMain({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>{global++;return()=>true;},freeze:()=>()=>{},capture:()=>null,nonce:()=>String(++seq)});
 const denied=ctl.preflight(owner);assert.equal(denied.providerReason,'local-operations-in-flight');assert.equal(providerCalls,1);assert.equal(targetHeld,false);assert.equal(global,0);
});
test('connected main exact preflight upgrade preserves native reservation through failed prepare until abort and release',()=>{
 const f=oldFixture(),provider={pluginId:'builtin.connectivity-center',version:'1.2.12'},providerOwner={...owner,...provider},grant=witness.nativeGrant;
 const connectivityWitness={schema:1,owner,provider,leaseId:'provider-lease',resourceEpoch:1,counts:{tcpSessions:1,tcpOperations:0,smbOperations:0,mcpServers:0,mcpClients:0,mcpRequests:0,aiRequests:0,other:0},allowedSession:grant};
 const adoption={providerOwner,targetOwner:owner,leaseId:connectivityWitness.leaseId,session:{sessionId:grant.sessionId,owner:owner.pluginId,settings:{host:'fixture',port:1234}}};
 let targetHeld=false,providerHeld=false,nativeReserved=false,nativeAborted=false,upgradeFails=true,locked=false,seq=0,targetUpgrade=0;
 f.instance.prepareMainHotUpdatePreflight=o=>{targetHeld=true;return {ready:true,owner:o,preflightId:'target-local',verify:()=>targetHeld,release:()=>{assert.equal(nativeReserved&&!nativeAborted,false);targetHeld=false;return true;}};};
 f.instance.prepareHotUpdate=(o,id)=>{assert.equal(id,'target-local');assert.equal(nativeReserved,true);targetUpgrade++;if(upgradeFails)return {ready:false,reason:'RUNTIME_BUSY'};return {ready:true,owner:o,preflightId:id,connectionAdoption:clone(witness),verify:()=>targetHeld,release:()=>{assert.equal(nativeAborted,true);targetHeld=false;return true;}};};
 const foundation={prepareMainHotUpdatePreflight:o=>{providerHeld=true;return {ready:true,owner:o,preflightId:'provider-local',verify:()=>providerHeld,release:()=>{assert.equal(nativeReserved&&!nativeAborted,false);providerHeld=false;return true;}};},
 prepareMainHotUpdate:(o,id)=>{assert.equal(id,'provider-local');assert.equal(nativeReserved,true);return {ready:true,owner:o,preflightId:id,connectivityWitness,connectivityAdoption:adoption,verify:()=>providerHeld,release:()=>{if(!nativeAborted)return false;providerHeld=false;return true;}};}};
 const rows=[{id:provider.pluginId,version:provider.version,definition:{},instance:foundation},{id:owner.pluginId,version:owner.version,definition:{},instance:f.instance}];
 const ctl=createMain({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>{locked=true;return()=>{locked=false;return true;}},freeze:()=>()=>{},capture:()=>({snapshot:{tabs:[{pluginState:projectState}]},verify:()=>true}),nonce:()=>String(++seq),verifyConnection:()=>true,verifyConnectivity:()=>true});
 const local=ctl.preflight(owner);assert.equal(local.ready,true);nativeReserved=true;
 const failed=ctl.prepare(owner,{preflightId:local.preflightId});assert.equal(failed.state,'reconcile-required');assert.equal(failed.targetReason,'RUNTIME_BUSY');assert.equal(failed.targetRetryable,false);assert.equal(failed.retryAfterNativeAbort,undefined);assert.equal(targetHeld&&providerHeld&&locked,true);
 assert.equal(ctl.cancelPreflight(local).state,'stale');assert.equal(ctl.prepare(owner,{preflightId:local.preflightId}).reason,'main-preflight-not-current');assert.equal(targetUpgrade,1);assert.throws(()=>ctl.checkpoint(failed),/stale/);
 nativeAborted=true;assert.equal(ctl.release({owner,leaseId:failed.leaseId}).state,'released');assert.equal(targetHeld||providerHeld||locked,false);
 nativeReserved=false;nativeAborted=false;upgradeFails=false;
 const next=ctl.preflight(owner);assert.equal(next.ready,true);nativeReserved=true;
 const prep=ctl.prepare(owner,{preflightId:next.preflightId});assert.equal(prep.ready,true);assert.equal(prep.connectionAdoption.nativeGrant.sessionId,grant.sessionId);assert.equal(ctl.verifyCheckpoint(ctl.checkpoint(prep)),true);
 nativeAborted=true;assert.equal(ctl.release(prep).state,'released');assert.equal(targetHeld||providerHeld||locked,false);
});

test('private main support query checks exact current structural capability only (never reserves or probes idle)',()=>{
 let current=owner,mode='offline',running=false,called=0,reads=0;
 const forbidden=()=>{called++;throw Error('capability query must not execute a runtime hook or reserve a resource');};
 const target={hotUpdateReady:forbidden,commitHotUpdate:forbidden,publishHotUpdate:forbidden,rollbackHotUpdate:forbidden,prepareMainHotUpdatePreflight:forbidden,prepareHotUpdate:forbidden};
 const provider={prepareMainHotUpdatePreflight:forbidden,prepareMainHotUpdate:forbidden};
 const other={prepareMainHotUpdate:forbidden};
 const targetRow={id:owner.pluginId,version:owner.version,activityId:owner.activityId,instance:target,definition:{}},providerRow={id:'builtin.connectivity-center',version:'1.2.12',instance:provider,definition:{}},otherRow={id:'builtin.other',version:'1',instance:other,definition:{}};
 let rows=[providerRow,targetRow,otherRow];
 const make=()=>createMain({readOwner(){reads++;return current;},readScope:()=>owner,inspectActive:()=>rows,lock:forbidden,freeze:forbidden,capture:forbidden,nonce:forbidden,verifyConnection:forbidden,verifyConnectivity:forbidden});
 const ctl=make();
 for(const simulated of ['offline','connected','active-between-exchanges']){
  mode=simulated;running=mode==='active-between-exchanges';
  assert.deepEqual(ctl.supports(owner),{supported:true},'structural support is not an idle claim in '+mode);
 }
 assert.equal(running,true);assert.equal(called,0);assert.ok(reads>=6);
 for(const field of ['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version']){
  assert.deepEqual(ctl.supports({...owner,[field]:'stale'}),{supported:false,reason:'main-owner-not-current'});
 }
 current=null;assert.equal(ctl.supports(owner).reason,'main-owner-not-current');current=owner;
 targetRow.activityId='wrong';assert.equal(ctl.supports(owner).reason,'target-not-active');targetRow.activityId=owner.activityId;
 targetRow.version='wrong';assert.equal(ctl.supports(owner).reason,'target-not-active');targetRow.version=owner.version;
 delete target.rollbackHotUpdate;assert.equal(ctl.supports(owner).reason,'old-target-rollback-unsupported');target.rollbackHotUpdate=forbidden;
 delete target.prepareMainHotUpdatePreflight;assert.equal(ctl.supports(owner).reason,'local-preflight-unsupported');target.prepareMainHotUpdatePreflight=forbidden;
 delete provider.prepareMainHotUpdatePreflight;assert.equal(ctl.supports(owner).reason,'local-preflight-unsupported');provider.prepareMainHotUpdatePreflight=forbidden;
 rows=[targetRow,otherRow];assert.equal(ctl.supports(owner).reason,'local-preflight-unsupported');rows=[providerRow,targetRow,otherRow];
 delete other.prepareMainHotUpdate;assert.equal(ctl.supports(owner).reason,'cooperative-lease-unsupported');other.prepareMainHotUpdate=forbidden;
 delete target.prepareHotUpdate;assert.equal(ctl.supports(owner).reason,'cooperative-lease-unsupported');target.prepareHotUpdate=forbidden;
 delete provider.prepareMainHotUpdate;assert.equal(ctl.supports(owner).reason,'cooperative-lease-unsupported');provider.prepareMainHotUpdate=forbidden;
 rows.push({id:'unknown-live-plugin',version:'9',instance:{},definition:{}});assert.equal(ctl.supports(owner).reason,'cooperative-lease-unsupported');rows.pop();
 assert.deepEqual(ctl.supports(owner),{supported:true});assert.equal(called,0);
 const stale=createMain({readOwner:()=>current,readScope:()=>owner,inspectActive:()=>{current={...owner,documentGeneration:'revoked'};return rows;},lock:forbidden,freeze:forbidden,capture:forbidden,nonce:forbidden});
 assert.deepEqual(stale.supports(owner),{supported:false,reason:'main-owner-not-current'});
 const failed=createMain({readOwner:()=>{throw Error('private-token');},inspectActive:forbidden,lock:forbidden,freeze:forbidden,capture:forbidden,nonce:forbidden});
 assert.deepEqual(failed.supports(owner),{supported:false,reason:'main-support-unavailable'});assert.equal(called,0);
});

test('private currentScope derives independently from actual app mount and kernel SUPER registry; stale or forged native scope cannot prepare',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const store={rows:[1,2]},otherStore={rows:[3]},tab={id:owner.tabId,projectId:owner.projectId,artifactStore:store,privateTitle:'never-return'},other={id:'tab2',projectId:'project2',artifactStore:otherStore};
 const app={projectTabs:[tab,other],activeProjectTabId:tab.id,artifactStore:store};
 const mod={exports:{}},window={};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/app/modules/project-tabs-history.js'),'utf8'),{module:mod,window,require:id=>id==='./context'?{state:app}:{}});
 const readTabScope=mod.exports.readMainHotUpdateScope;
 const previousHost=ctx.state.host,previousSuper=ctx.state.superPluginId,previousActivity=ctx.state.activeActivityId;
 const targetManifest={id:owner.pluginId,version:owner.version,workspace:{role:'top',activity:owner.activityId},window:{activity:owner.activityId}},providerManifest={id:'builtin.connectivity-center',version:'1.2.12'};
 let nativeOwner=null,staged=false,controller,reads=0,called=0;
 const forbidden=()=>{called++;throw Error('scope query must not invoke mutation or lease');};
 const target={hotUpdateReady:forbidden,commitHotUpdate:forbidden,publishHotUpdate:forbidden,rollbackHotUpdate:forbidden,prepareMainHotUpdatePreflight:forbidden,prepareHotUpdate:forbidden};
 const provider={prepareMainHotUpdatePreflight:forbidden,prepareMainHotUpdate:forbidden};
 const definition={manifest:targetManifest},providerDefinition={manifest:providerManifest};
 const savedRegistries=new Map();for(const key of ['ui.topWorkspaces','ui.activities'])savedRegistries.set(key,ctx.registries.get(key));
 const contract={pluginId:owner.pluginId,id:owner.activityId,value:{activity:owner.activityId}},activity={pluginId:owner.pluginId,id:owner.activityId,value:{id:owner.activityId}};
 const host={isAuxiliaryWindow:false,hotUpdateStaged:()=>staged,readMainHotUpdateScope:readTabScope,readMainHotUpdateOwner:()=>{reads++;return nativeOwner;},registerMainHotUpdateOwner:value=>controller=value,freezeMainHotUpdate:forbidden,captureMainHotUpdateTabs:forbidden};
 ctx.definitions.push(definition,providerDefinition);ctx.active.set(owner.pluginId,{manifest:targetManifest,instance:target});ctx.active.set(providerManifest.id,{manifest:providerManifest,instance:provider});
 ctx.state.host=host;ctx.state.superPluginId=owner.pluginId;ctx.state.activeActivityId=owner.activityId;
 ctx.registries.set('ui.topWorkspaces',new Map([['target',contract]]));ctx.registries.set('ui.activities',new Map([['target',activity]]));
 try{
  const {bind}=require(base+'main-hot-update-owner');assert.equal(bind(host),true);
  const expected={pluginId:owner.pluginId,version:owner.version,projectId:owner.projectId,tabId:owner.tabId,activityId:owner.activityId};
  assert.deepEqual(controller.currentScope(),expected);assert.equal(reads,0,'scope discovery must not require a native owner nonce yet');assert.equal(Object.keys(controller.currentScope()).length,5);
  assert.equal(controller.supports(owner).supported,false);nativeOwner=owner;assert.deepEqual(controller.supports(owner),{supported:true});
  nativeOwner={...owner,projectId:'forged'};assert.equal(controller.supports(nativeOwner).supported,false);assert.equal(controller.prepare(nativeOwner).ready,false);assert.equal(controller.preflight(nativeOwner).ready,false);nativeOwner=owner;
  app.activeProjectTabId=other.id;app.artifactStore=otherStore;assert.deepEqual(controller.currentScope(),{...expected,projectId:other.projectId,tabId:other.id});assert.equal(controller.supports(owner).supported,false);assert.equal(controller.preflight(owner).ready,false);
  app.activeProjectTabId=tab.id;app.artifactStore=otherStore;assert.equal(controller.currentScope(),null);app.artifactStore=store;
  app.projectTabs.push({...tab});assert.equal(controller.currentScope(),null);app.projectTabs.pop();
  app.projectTabs.push({...other,id:'tab3',projectId:tab.projectId});assert.equal(controller.currentScope(),null);app.projectTabs.pop();
  ctx.state.activeActivityId='different';assert.equal(controller.currentScope(),null);ctx.state.activeActivityId=owner.activityId;
  ctx.registries.get('ui.activities').set('duplicate',{...activity,pluginId:'other'});assert.equal(controller.currentScope(),null);ctx.registries.get('ui.activities').delete('duplicate');
  ctx.definitions.push({manifest:{...targetManifest}});assert.equal(controller.currentScope(),null);ctx.definitions.pop();
  ctx.active.get(owner.pluginId).manifest={...targetManifest};assert.equal(controller.currentScope(),null);ctx.active.get(owner.pluginId).manifest=targetManifest;
  ctx.registries.delete('ui.topWorkspaces');assert.equal(controller.currentScope(),null);assert.equal(ctx.registries.has('ui.topWorkspaces'),false,'pure query must not create registry');
  ctx.registries.set('ui.topWorkspaces',new Map([['target',contract]]));staged=true;assert.equal(controller.currentScope(),null);staged=false;
  assert.deepEqual(controller.currentScope(),expected);assert.deepEqual(controller.supports(owner),{supported:true});assert.equal(called,0);assert.deepEqual(store.rows,[1,2]);assert.deepEqual(otherStore.rows,[3]);
 }finally{
  ctx.state.host=previousHost;ctx.state.superPluginId=previousSuper;ctx.state.activeActivityId=previousActivity;ctx.active.delete(owner.pluginId);ctx.active.delete(providerManifest.id);
  for(const def of [definition,providerDefinition]){const i=ctx.definitions.indexOf(def);if(i>=0)ctx.definitions.splice(i,1);}
  for(const [kind,value]of savedRegistries){if(value)ctx.registries.set(kind,value);else ctx.registries.delete(kind);}
 }
});

test('actual restored native owner LAN projection waits for exact normalized base and final delivery, then reuses one key',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const read=p=>fs.readFileSync(path.join(__dirname,'../'+p),'utf8');
 const load=(p,globals={})=>{const module={exports:{}};vm.runInNewContext(read(p),{module,...globals});return module.exports;};
 const projection=load('src/app/modules/lan-owner-projection.js',{TextEncoder}),workspace=load('src/app/modules/main-hot-update-workspace.js');
 let consumed=0,reads=0;const key='a'.repeat(48);
 const source={schema:2,artifacts:[{id:'raw',rows:[1,2]}]},before=JSON.stringify(source);
 const store={revision:()=>1,readOnlyTableIndexPage:()=>{reads++;return {revision:1,total:0,offset:0,nextOffset:null,entries:[]};}};
 const app={projectTabs:[],projectTabSeq:0,activeProjectTabId:null,artifactStore:null,mainHotUpdateStaged:true};
 const baseUrl='http://tauri.localhost/src/index.html?dkdsNativeOwner=1',dual=baseUrl+'&dkdsMainHot=exact-ticket';
 const location={href:dual,protocol:'http:',hostname:'tauri.localhost',pathname:'/src/index.html'};
 const window={location,DKDSData:{createStore:()=>store,restoreStore:data=>{assert.equal(JSON.stringify(data),before);return store;}},__DKDSConsumeNativeIntake:()=>++consumed===1?key:null};window.top=window;
 const mod={exports:{}};vm.runInNewContext(read('src/app/modules/project-tabs-history.js'),{module:mod,window,require:id=>id==='./context'?{state:app}:id==='./lan-owner-projection'?projection:id==='./main-hot-update-workspace'?workspace:{},console});
 const api=mod.exports;
 assert.equal(typeof window.__DKDSNativeProjectScope,'undefined');assert.equal(consumed,0);assert.equal(api.enableNativeOwnerProjection(),false);
 const tab={id:'t1',projectId:'p1',title:'one',mainView:{xDomain:null,yDomain:null,mode:'select'},pluginState:{},host:{projectId:'p1'},artifactRevision:1,dataModel:source};
 assert.equal(api.restoreMainHotUpdateTabs({schema:1,activeTabId:'t1',activityId:'fixture',tabs:[tab]},()=>true),true);
 assert.equal(consumed,0);assert.equal(api.enableNativeOwnerProjection(),false);
 location.href=baseUrl;assert.equal(api.enableNativeOwnerProjection(),false,'normalization alone is not delivery');assert.equal(consumed,0);
 app.mainHotUpdateStaged=false;
 assert.equal(api.enableNativeOwnerProjection(),true);assert.equal(api.enableNativeOwnerProjection(),true);assert.equal(consumed,1);
 const mounted=window.__DKDSNativeProjectScope();assert.equal(JSON.stringify(mounted),JSON.stringify({projectId:'p1',tabId:'t1',mount:1}));
 const request={kind:'project-index',scope:mounted,cursor:{}};
 assert.equal(window.__DKDSNativeIntakeRead('wrong',request),null);assert.equal(window.__DKDSNativeIntakeRead(key,{...request,scope:{...mounted,mount:0}}),null);
 const page=window.__DKDSNativeIntakeRead(key,request);assert.equal(page.projectId,'p1');assert.equal(page.total,0);assert.equal(reads,1);assert.equal(JSON.stringify(source),before);
 location.href=dual;assert.equal(window.__DKDSNativeProjectScope(),null);assert.equal(window.__DKDSNativeIntakeRead(key,request),null);assert.equal(api.enableNativeOwnerProjection(),false);
 location.href=baseUrl;assert.equal(api.enableNativeOwnerProjection(),true);assert.equal(consumed,1);
 app.mainHotUpdateStaged=true;assert.equal(window.__DKDSNativeIntakeRead(key,request),null);assert.equal(window.__DKDSNativeProjectScope(),null);
 app.mainHotUpdateStaged=false;app.activeProjectTabId='not-mounted';assert.equal(window.__DKDSNativeIntakeRead(key,request),null);assert.equal(reads,1);
});

test('preflight diagnostics identify finite audited owner or global freeze phase without expanding retries or holding old state',()=>{
 for(const mode of ['data-center','unknown-plugin','global-freeze','global-lock','local-recheck']){
  let locked=false,frozen=false,targetHeld=false,providerHeld=false,otherHeld=false,seq=0,verifies=0;
  const target={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,prepareMainHotUpdatePreflight:o=>{targetHeld=true;return {ready:true,owner:o,preflightId:'target',verify:()=>targetHeld,release:()=>{targetHeld=false;return true;}};},prepareHotUpdate(){throw Error('must not reserve native');}};
  const foundation={prepareMainHotUpdatePreflight:o=>{providerHeld=true;return {ready:true,owner:o,preflightId:'provider',verify:()=>providerHeld,release:()=>{providerHeld=false;return true;}};},prepareMainHotUpdate(){throw Error('must not reserve native');}};
  const other={prepareMainHotUpdate:o=>{
   if(mode==='data-center'||mode==='unknown-plugin')return {ready:false,reason:'private-draft-token'};
   otherHeld=true;return {ready:true,owner:o,verify:()=>mode!=='local-recheck'||++verifies<2,release:()=>{otherHeld=false;return true;}};
  }};
  const rows=[{id:owner.pluginId,version:owner.version,definition:{},instance:target},{id:'builtin.connectivity-center',version:'1.2.12',definition:{},instance:foundation},{id:mode==='unknown-plugin'?'external.private-id':'builtin.data-center',version:'1',definition:{},instance:other}];
  const ctl=createMain({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>{if(mode==='global-lock')return null;locked=true;return()=>{locked=false;return true;};},freeze:()=>{if(mode==='global-freeze')return null;frozen=true;return()=>{frozen=false;};},capture:()=>{throw Error('no capture');},nonce:()=>String(++seq)});
  const result=ctl.preflight(owner);assert.equal(result.ready,false);assert.equal(result.reason,'deferred-active');
  const expected=mode==='data-center'||mode==='unknown-plugin'?'plugin-preflight':mode==='local-recheck'?'local-lease-recheck':mode;
  assert.equal(result.deferPhase,expected);
  assert.equal(result.blockedPluginId,mode==='data-center'||mode==='local-recheck'?'builtin.data-center':undefined);
  assert.equal(result.targetRetryable,undefined);assert.equal(result.providerRetryable,undefined);assert.equal(result.retryAfterNativeAbort,undefined);
  assert.equal(targetHeld||providerHeld||otherHeld||locked||frozen,false);
 }
});
