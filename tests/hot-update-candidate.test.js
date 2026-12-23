'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const ctx=require('../src/core/plugins/kernel/modules/context'),{runtimeFacts}=require('../src/core/plugins/kernel/modules/host-facade');
const {bind,create}=require('../src/core/plugins/kernel/modules/hot-update-candidate');
function fixture(){
 const id='org.dkds.synthetic-candidate',previousOwner={pluginId:id,ownerId:'parent',projectId:'project',tabId:'tab',activityId:'activity',sessionId:'old',documentGeneration:'one',version:'1'};
 const owner={...previousOwner,version:'2',sessionId:'candidate',documentGeneration:'two'},ticket='native-ticket';
 const saved={settings:{voltage:2,artifactId:'run-existing'},legacy:{preserve:true}},artifact={id:'run-existing',rows:[{current:3}]};
 const descriptor={ticket,owner,previousOwner,pending:{version:'2',packageDigest:'b'.repeat(64)},checkpoint:{owner:previousOwner,leaseId:'old-lease',receipt:'checkpoint-receipt',artifactRevision:5,pluginState:saved}};
 const project={id:owner.tabId,projectId:owner.projectId,pluginState:{[id]:JSON.parse(JSON.stringify(saved))}};
 let controller,restored=null,commits=0,publishes=0,rollbacks=0,releases=0,deviceOperations=0,failRelease=false,asyncRestore=false;
 const manifest={id,version:'2',pluginType:'workbench',window:{activity:owner.activityId}};
 const instance={
  hotUpdateReady(args){assert.deepEqual(args,{owner,checkpointReceipt:descriptor.checkpoint.receipt});assert.equal(runtimeFacts().hotUpdateStaged,true);return restored?.voltage===2;},
  commitHotUpdate(args){assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(args.checkpointReceipt,descriptor.checkpoint.receipt);commits++;return true;},
  publishHotUpdate(args){assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(args.checkpointReceipt,descriptor.checkpoint.receipt);publishes++;return true;},
  rollbackHotUpdate(){assert.equal(runtimeFacts().hotUpdateStaged,true);rollbacks++;return true;}
 };
 const definition={manifest,packageSource:'external'};
 const host={isAuxiliaryWindow:true,readHotUpdateCandidate:()=>descriptor,registerHotUpdateCandidate:c=>controller=c,releaseHotUpdateCandidate:()=>{releases++;return !failRelease;},
 hotUpdateStaged:()=>!controller||controller.staged(),getActiveProjectTab:()=>project};
 ctx.state.host=host;assert.equal(bind(host),true);
 ctx.definitions.push(definition);ctx.active.set(id,{manifest,instance});
 ctx.projectSlices.set(id,new Map([['settings',{restore:v=>{restored=JSON.parse(JSON.stringify(v));if(asyncRestore)return Promise.resolve();},serialize:()=>restored}]]));
 const request={ticket,owner,checkpointReceipt:descriptor.checkpoint.receipt};
 return {owner,descriptor,saved,artifact,project,controller,request,get commits(){return commits},get publishes(){return publishes},get rollbacks(){return rollbacks},get releases(){return releases},get deviceOperations(){return deviceOperations},failRelease:()=>failRelease=true,asyncRestore:()=>asyncRestore=true,clean(){ctx.definitions.splice(ctx.definitions.indexOf(definition),1);ctx.active.delete(id);ctx.projectSlices.delete(id);ctx.state.host=null;}};
}
test('ordinary runtime gets no candidate marker without native authentication',()=>{
 ctx.state.host={isAuxiliaryWindow:true};assert.equal(bind(ctx.state.host),false);assert.equal(runtimeFacts().hotUpdateStaged,false);ctx.state.host=null;
});
test('isolated candidate restores exact plugin slice, stays staged through Ready and rejects wrong commit',()=>{
 const f=fixture();try{
 assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(f.controller.commit(f.request),false);
 assert.equal(f.controller.restoreCheckpoint(),true);
 const ready=f.controller.ready();assert.strictEqual(f.controller.ready(),ready);assert.deepEqual(ready,{ticket:f.request.ticket,owner:f.owner,packageDigest:f.descriptor.pending.packageDigest,checkpointReceipt:f.request.checkpointReceipt,artifactRevision:5,restored:true});
 assert.equal(f.controller.commit({...f.request,owner:{...f.owner,documentGeneration:'wrong'}}),false);assert.equal(f.commits,0);
 assert.equal(f.controller.publish(f.request),false);
 assert.equal(f.controller.commit(f.request),true);assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(f.commits,1);assert.equal(f.releases,0);assert.equal(f.controller.commit(f.request),true);assert.equal(f.commits,1);assert.equal(f.controller.commit({...f.request,ticket:'replay-wrong'}),false);
 assert.equal(f.controller.publish({...f.request,ticket:'wrong'}),false);assert.equal(f.controller.publish(f.request),true);assert.equal(runtimeFacts().hotUpdateStaged,false);assert.equal(f.publishes,1);assert.equal(f.releases,1);assert.equal(f.controller.publish(f.request),true);assert.equal(f.publishes,1);
 assert.deepEqual(f.saved,{settings:{voltage:2,artifactId:'run-existing'},legacy:{preserve:true}});assert.deepEqual(f.artifact,{id:'run-existing',rows:[{current:3}]});assert.equal(f.deviceOperations,0);
 }finally{f.clean();}
});
test('mismatched project checkpoint refuses restore and can rollback only exact candidate',()=>{
 const f=fixture();try{
 f.project.pluginState[f.owner.pluginId].settings.voltage=9;
 assert.throws(()=>f.controller.restoreCheckpoint(),/snapshot does not match/);
 assert.equal(f.controller.rollback({...f.request,ticket:'wrong'}),false);
 assert.equal(f.controller.rollback(f.request),true);assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(f.rollbacks,1);assert.equal(f.releases,0);assert.equal(f.commits,0);
 }finally{f.clean();}
});
test('failed post-local commit keeps candidate staged and allows exact rollback only',()=>{
 const f=fixture();try{
  assert.equal(f.controller.restoreCheckpoint(),true);f.controller.ready();f.failRelease();
  assert.equal(f.controller.commit(f.request),true);assert.equal(f.commits,1);assert.equal(runtimeFacts().hotUpdateStaged,true);
  assert.equal(f.controller.publish(f.request),false);assert.equal(f.publishes,1);assert.equal(runtimeFacts().hotUpdateStaged,true);
  assert.equal(f.controller.publish(f.request),false);assert.equal(f.publishes,1);
  assert.equal(f.controller.rollback({...f.request,checkpointReceipt:'wrong'}),false);
  assert.equal(f.controller.rollback(f.request),true);assert.equal(f.rollbacks,1);assert.equal(runtimeFacts().hotUpdateStaged,true);
  assert.equal(f.controller.rollback(f.request),true);assert.equal(f.rollbacks,1);assert.equal(f.deviceOperations,0);
 }finally{f.clean();}
});
test('candidate strict restore rejects asynchronous slice and never emits Ready',()=>{
 const f=fixture();try{
  f.asyncRestore();assert.throws(()=>f.controller.restoreCheckpoint(),/synchronous/);
  assert.throws(()=>f.controller.ready(),/checkpoint changed/);assert.equal(runtimeFacts().hotUpdateStaged,true);assert.equal(f.commits,0);
  assert.equal(f.controller.rollback(f.request),true);
 }finally{f.clean();}
});
test('actual renderer candidate host denies protected operations until exact commit; Ready retains only local sync callback',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(process.cwd(),'src/plugin-window/hot-update-candidate.js'),'utf8'),browser={};
 vm.runInNewContext(source,{window:browser});
 const owner={pluginId:'p',ownerId:'main',version:'2',projectId:'project',tabId:'tab',activityId:'act',sessionId:'new',documentGeneration:'doc2'};
 const previousOwner={...owner,version:'1',sessionId:'old',documentGeneration:'doc1'};
 const bootstrap={pluginWindow:{pluginId:'p',version:'2',artifactHydration:'live'},project:{host:{projectId:'project'}},projectTabId:'tab',activityId:'act',artifactRevision:7,artifactSnapshot:[]};
 const descriptor={ticket:'ready',owner,previousOwner,pending:{version:'2',packageDigest:'a'.repeat(64)},checkpoint:{owner:previousOwner,receipt:'cp',leaseId:'old-lease',artifactRevision:7}},element={inert:false};let controller=null,onNativePublished=null,seenCallback=null,staged=true,native=false,operations=0;
 const bridge={currentHotUpdateCandidate:()=>descriptor,configureHotUpdateCandidate:(c,published)=>{controller=c;onNativePublished=published;},isHotUpdateCandidatePublished:()=>native,reportHotUpdateCandidateReady:(receipt,callback)=>{assert.equal(receipt.ticket,'ready');seenCallback=callback;return true;}};
 assert.equal(browser.DKDSPluginWindowHotUpdateCandidate.create({bridge:{},bootstrap,body:()=>element}),null);
 assert.throws(()=>browser.DKDSPluginWindowHotUpdateCandidate.create({bridge:{...bridge,isHotUpdateCandidatePublished:undefined},bootstrap,body:()=>element}),/transport unavailable/);
 assert.throws(()=>browser.DKDSPluginWindowHotUpdateCandidate.create({bridge,bootstrap:{...bootstrap,artifactRevision:8},body:()=>element}),/authenticated checkpoint/);
 const candidate=browser.DKDSPluginWindowHotUpdateCandidate.create({bridge,bootstrap,body:()=>element});
 const write=()=>{candidate.assertWritable();operations++;};
 assert.equal(element.inert,true);assert.throws(write,/not the active owner/);assert.equal(operations,0);
 candidate.host.registerHotUpdateCandidate({staged:()=>staged,ready:()=>({ticket:'ready'})});
 const callback=()=>{};await candidate.reportReady(callback);assert.equal(seenCallback,callback);assert.equal(controller.staged(),true);
 assert.throws(write,/not the active owner/);assert.equal(operations,0);
 // Forged or prematurely delivered native signal cannot bypass local phase.
 native=true;assert.equal(onNativePublished(),false);assert.throws(write,/not the active owner/);native=false;
 // Local publish ACK is not native publication; UI and writes remain frozen.
 staged=false;assert.equal(candidate.host.releaseHotUpdateCandidate(),true);
 assert.equal(candidate.staged(),true);assert.equal(element.inert,true);assert.equal(onNativePublished(),false);assert.throws(write,/not the active owner/);
 // Even native marker without final local callback is still fail closed.
 native=true;assert.equal(candidate.staged(),true);assert.throws(write,/not the active owner/);
 assert.equal(onNativePublished(),true);assert.equal(onNativePublished(),true);write();assert.equal(operations,1);assert.equal(element.inert,false);
 // Marker loss makes access fail closed, never infer publication from local ACK.
 native=false;assert.equal(candidate.staged(),true);assert.equal(element.inert,true);assert.throws(write,/not the active owner/);assert.equal(operations,1);
});
test('authenticated fresh-main rollback restores exact old version only with old package digest and distinct rollback ticket',()=>{
 const previousOwner={pluginId:'old-main',ownerId:'main',projectId:'p',tabId:'t',activityId:'act',sessionId:'old',documentGeneration:'old-doc',version:'1'};
 const owner={...previousOwner,sessionId:'rollback',documentGeneration:'fresh-doc'},oldDigest='c'.repeat(64),saved={settings:{artifactId:'raw',voltage:-2}};
 const descriptor={kind:'main-rollback',ticket:'rollback-ticket',rollbackOfTicket:'failed-candidate-ticket',owner,previousOwner,pending:{version:'1',packageDigest:oldDigest},checkpoint:{owner:previousOwner,receipt:'old-checkpoint',artifactRevision:7,oldPackageDigest:oldDigest,pluginState:saved}};
 let staged=null,commits=0,publishes=0,releases=0;
 const options={descriptor,inspect:()=>({version:'1',instance:{hotUpdateReady:()=>true,commitHotUpdate:()=>{commits++;return true;},publishHotUpdate:()=>{publishes++;return true;},rollbackHotUpdate:()=>true}}),
 readProject:()=>({id:'t',projectId:'p',pluginState:{'old-main':saved}}),restore:(_owner,value)=>{staged=value;return true;},capture:()=>staged,release:()=>{releases++;return true;}};
 assert.throws(()=>create({...options,descriptor:{...descriptor,kind:'main-workspace'}}),/identity\/checkpoint/);
 assert.throws(()=>create({...options,descriptor:{...descriptor,rollbackOfTicket:descriptor.ticket}}),/identity\/checkpoint/);
 assert.throws(()=>create({...options,descriptor:{...descriptor,checkpoint:{...descriptor.checkpoint,oldPackageDigest:'d'.repeat(64)}}}),/identity\/checkpoint/);
 assert.throws(()=>create({...options,descriptor:{...descriptor,owner:previousOwner}}),/identity\/checkpoint/);
 const controller=create(options);assert.equal(controller.restoreCheckpoint(),true);const ready=controller.ready();
 assert.equal(ready.rollbackOfTicket,'failed-candidate-ticket');assert.equal(ready.packageDigest,oldDigest);assert.deepEqual(ready.owner,owner);
 const request={ticket:descriptor.ticket,owner,checkpointReceipt:descriptor.checkpoint.receipt};
 assert.equal(controller.commit({...request,ticket:descriptor.rollbackOfTicket}),false);assert.equal(controller.commit(request),true);assert.equal(controller.staged(),true);
 assert.equal(controller.publish(request),true);assert.equal(controller.staged(),false);assert.equal(commits,1);assert.equal(publishes,1);assert.equal(releases,1);assert.deepEqual(saved,{settings:{artifactId:'raw',voltage:-2}});assert.notStrictEqual(staged,saved);
});

test('strict restore reports bounded workspace field only and never grants Ready on mismatch',()=>{
 const previousOwner={pluginId:'fixture',ownerId:'main',projectId:'p',tabId:'t',activityId:'act',sessionId:'old',documentGeneration:'old-doc',version:'1'};
 const owner={...previousOwner,sessionId:'new',documentGeneration:'fresh-doc',version:'2'},saved={settings:{artifact:'secret-data'}};
 const descriptor={kind:'main-workspace',ticket:'ticket',owner,previousOwner,pending:{version:'2',packageDigest:'c'.repeat(64)},checkpoint:{owner:previousOwner,receipt:'old-checkpoint',artifactRevision:7,pluginState:saved}};
 for(const field of ['activityId','dataModel','secret-path']){
  let captured=null;
  const ctl=create({descriptor,inspect:()=>({version:'2',instance:{hotUpdateReady:()=>true}}),readProject:()=>({id:'t',projectId:'p',pluginState:{fixture:saved}}),
   restore:(_o,v)=>{captured=v;return true;},capture:()=>captured,release:()=>{throw Error('must not release');},verifyWorkspace:()=>false,workspaceFailure:()=>field});
  assert.throws(()=>ctl.restoreCheckpoint(),error=>error.message===('Candidate restore did not preserve exact checkpoint ('+(field==='secret-path'?'workspace':field)+').'));
  assert.throws(()=>ctl.ready(),/checkpoint changed/);assert.equal(ctl.staged(),true);
 }
});

test('product main private marker callback is exact, fails closed and never enables generic writes or UI before final native ACK',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const previousOwner={pluginId:'fixture',ownerId:'main',projectId:'p',tabId:'t',activityId:'act',sessionId:'old',documentGeneration:'g1',version:'1'},owner={...previousOwner,version:'2',sessionId:'new',documentGeneration:'g2'};
 const descriptor={kind:'main-workspace',phase:'restore',publicationProtocol:'private-ack-v1',ticket:'ticket',owner,previousOwner,pending:{version:'2',packageDigest:'a'.repeat(64)},checkpoint:{owner:previousOwner,digest:'b'.repeat(64),receipt:'checkpoint',leaseId:'lease',snapshot:{activeTabId:'t',activityId:'act',tabs:[{id:'t',projectId:'p',artifactRevision:1,pluginState:{fixture:{}}}]}}};
 const app={projectTabs:descriptor.checkpoint.snapshot.tabs,activeProjectTabId:'t'},body={inert:false};
 let current=descriptor,privateMarker=false,finalMarker=false,localStaged=true,prepareOk=false,prepares=0,finalizes=0,ordinary=0,callbacks;
 const bridge={getMainHotUpdateBootstrap:async()=>descriptor,currentMainHotUpdateCandidate:()=>current,isMainHotUpdatePrivateMarker:()=>privateMarker,isMainHotUpdatePublished:()=>finalMarker,
  configureMainHotUpdateCandidate:(...args)=>callbacks=args,reportMainHotUpdateReady:async()=>true};
 const module={exports:{}},window={DKDSTauriMainHotUpdateHost:bridge};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/app/modules/main-hot-update-entry.js'),'utf8'),{module,window,document:{body},require:id=>id==='./context'?{state:app}:{restoreMainHotUpdateTabs:()=>true}});
 const candidate=await module.exports.begin();assert.equal(body.inert,true);assert.equal(candidate.staged(),true);
 const ctl={staged:()=>localStaged,prepareConnectionPublication:()=>{prepares++;assert.equal(candidate.host.isHotUpdatePrivateMarker(),true);assert.equal(candidate.staged(),true);assert.equal(app.mainHotUpdateStaged,true);assert.equal(body.inert,true);assert.throws(()=>candidate.assertWritable(),/not the published owner/);return prepareOk;},finalizeConnectionPublication:()=>{finalizes++;return true;}};
 candidate.host.registerHotUpdateCandidate(ctl);candidate.afterPublished(()=>ordinary++);
 const [,published,privatelyPrepared]=callbacks;assert.equal(callbacks.length,3);assert.equal(typeof privatelyPrepared,'function');
 assert.equal(privatelyPrepared(),false);privateMarker=true;assert.equal(privatelyPrepared(),false);assert.equal(prepares,0);
 localStaged=false;candidate.host.releaseHotUpdateCandidate();
 finalMarker=true;assert.equal(published(),false,'final marker alone cannot skip private phase');assert.equal(body.inert,true);assert.equal(ordinary,0);finalMarker=false;
 current={...descriptor,owner:{...owner,documentGeneration:'stale'}};assert.equal(privatelyPrepared(),false);current=descriptor;
 assert.equal(privatelyPrepared(),false);assert.equal(prepares,1);assert.equal(body.inert,true);assert.equal(finalizes,0);assert.equal(candidate.host.isHotUpdatePrivateMarker(),false);
 prepareOk=true;assert.equal(privatelyPrepared(),true);assert.equal(privatelyPrepared(),true);assert.equal(prepares,3);
 // Crash/restart before the final native acknowledgement must still look
 // staged: the private callback is not itself a publication receipt.
 assert.equal(candidate.staged(),true);assert.equal(candidate.host.canRollbackHotUpdateCandidate(),true);assert.equal(published(),false);assert.equal(ordinary,0);
 privateMarker=false;finalMarker=true;assert.equal(published(),true);assert.equal(finalizes,1);assert.equal(ordinary,1);assert.equal(body.inert,false);assert.equal(candidate.staged(),false);assert.equal(candidate.host.canRollbackHotUpdateCandidate(),false);
 assert.doesNotThrow(()=>candidate.assertWritable());assert.equal(published(),true);assert.equal(ordinary,1);
 finalMarker=false;assert.equal(published(),false);assert.equal(body.inert,true);assert.equal(candidate.staged(),true);assert.throws(()=>candidate.assertWritable(),/not the published owner/);
});
test('product Core private preparation is not final publication; local publish can roll back before native ACK even offline',()=>{
 const previousOwner={pluginId:'fixture',ownerId:'main',projectId:'p',tabId:'t',activityId:'act',sessionId:'old',documentGeneration:'g1',version:'1'},owner={...previousOwner,version:'2',sessionId:'new',documentGeneration:'g2'},saved={settings:{value:1}};
 const descriptor={kind:'main-workspace',ticket:'ticket',owner,previousOwner,pending:{version:'2',packageDigest:'a'.repeat(64)},checkpoint:{owner:previousOwner,receipt:'checkpoint',artifactRevision:1,pluginState:saved}};
 let marker=false,canRollback=true,prepares=0,rolled=0,captured=null,fail=false;
 const controller=create({descriptor,inspect:()=>({version:'2',instance:{hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>{rolled++;return true;}}}),
  readProject:()=>({id:'t',projectId:'p',pluginState:{fixture:saved}}),restore:(_o,v)=>{captured=v;return true;},capture:()=>captured,release:()=>true,privatePublicationRequired:true,privateMarker:()=>marker,
  prepareConnection:()=>{prepares++;return !fail;},canRollbackPublished:()=>canRollback});
 const request={ticket:'ticket',owner,checkpointReceipt:'checkpoint'};
 assert.equal(controller.prepareConnectionPublication(),false);assert.equal(controller.restoreCheckpoint(),true);controller.ready();assert.equal(controller.commit(request),true);assert.equal(controller.publish(request),true);
 assert.equal(controller.finalizeConnectionPublication(),false);assert.equal(controller.prepareConnectionPublication(),false);
 marker=true;fail=true;assert.equal(controller.prepareConnectionPublication(),false);assert.equal(controller.finalizeConnectionPublication(),false);
 fail=false;assert.equal(controller.prepareConnectionPublication(),true);assert.equal(controller.prepareConnectionPublication(),true);assert.equal(prepares,2);
 marker=false;assert.equal(controller.prepareConnectionPublication(),false);assert.equal(controller.rollback({...request,ticket:'wrong'}),false);assert.equal(controller.rollback(request),true);assert.equal(rolled,1);assert.equal(controller.finalizeConnectionPublication(),false);
});

test('durable visibility product phases keep body/staged closed until final delivery authorization and reveal only after terminal receipt',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../src/app/modules/main-hot-update-entry.js'),'utf8');
 const previousOwner={pluginId:'fixture',ownerId:'main',projectId:'p',tabId:'t',activityId:'act',sessionId:'old',documentGeneration:'g1',version:'1'},owner={...previousOwner,version:'2',sessionId:'new',documentGeneration:'g2'};
 const descriptor={kind:'main-workspace',phase:'restore',publicationProtocol:'private-ack-v1',visibilityProtocol:'durable-ui-v1',ticket:'ticket',owner,previousOwner,pending:{version:'2',packageDigest:'a'.repeat(64)},checkpoint:{owner:previousOwner,digest:'b'.repeat(64),receipt:'checkpoint',leaseId:'lease',snapshot:{activeTabId:'t',activityId:'act',tabs:[{id:'t',projectId:'p',artifactRevision:1,pluginState:{fixture:{}}}]}}};
 for(const {failStartup,failProjection} of [{failStartup:false,failProjection:false},{failStartup:true,failProjection:false},{failStartup:false,failProjection:true}]){
  const app={projectTabs:descriptor.checkpoint.snapshot.tabs,activeProjectTabId:'t'},body={inert:false};
  let current=descriptor,privateMarker=false,finalMarker=false,visibility=false,finalized=false,reveal=false,delivered=false,localStaged=false,verifyOk=true,visibilityOk=false,finalizationOk=false,callbacks,prepares=0,finishes=0,startups=0,projectionCalls=0;
  const bridge={getMainHotUpdateBootstrap:async()=>descriptor,currentMainHotUpdateCandidate:()=>current,isMainHotUpdatePrivateMarker:()=>privateMarker,isMainHotUpdatePublished:()=>finalMarker,
   isMainHotUpdateVisibilityAuthorized:()=>visibility,isMainHotUpdateUiFinalized:()=>finalized,isMainHotUpdateUiRevealed:()=>reveal,isMainHotUpdateUiDelivered:()=>delivered,
   configureMainHotUpdateCandidate:(...args)=>callbacks=args,reportMainHotUpdateReady:async()=>true};
  const mod={exports:{}},baseUrl='http://tauri.localhost/src/index.html?dkdsNativeOwner=1',location={href:baseUrl+'&dkdsMainHot=exact-ticket'};
  vm.runInNewContext(source,{module:mod,window:{DKDSTauriMainHotUpdateHost:bridge,location},URL,document:{body},require:id=>id==='./context'?{state:app}:{restoreMainHotUpdateTabs:()=>true,enableNativeOwnerProjection:()=>{projectionCalls++;assert.equal(delivered,true);assert.equal(location.href,baseUrl);assert.equal(body.inert,true);return !failProjection;}}});
  const candidate=await mod.exports.begin();const closed=()=>{assert.equal(candidate.staged(),true);assert.equal(app.mainHotUpdateStaged,true);assert.equal(body.inert,true);assert.throws(()=>candidate.assertWritable(),/not the published owner/);};
  const ctl={staged:()=>localStaged,prepareConnectionPublication:()=>{closed();return true;},verifyPrivatePublication:()=>{closed();return verifyOk;},
   prepareVisibilityPublication:()=>{closed();assert.equal(candidate.host.isHotUpdateVisibilityMarker(),true);prepares++;return visibilityOk;},
   prepareVisibilityFinalization:()=>{closed();assert.equal(candidate.host.isHotUpdateVisibilityFinalizationMarker(),true);finishes++;return finalizationOk;},
   finalizeConnectionPublication:()=>{assert.equal(reveal,true);assert.equal(body.inert,true);return true;}};
  candidate.host.registerHotUpdateCandidate(ctl);candidate.host.releaseHotUpdateCandidate();candidate.afterPublished(()=>{startups++;assert.equal(reveal,true);assert.equal(body.inert,true);if(failStartup)throw Error('actual startup failure');});
  const [,published,privatelyPrepared,onVisibility]=callbacks;assert.equal(callbacks.length,4);
  closed();assert.equal(onVisibility(),false);privateMarker=true;assert.equal(privatelyPrepared(),true);privateMarker=false;closed();
  location.href=baseUrl;finalMarker=true;verifyOk=false;assert.equal(published(),false);closed();verifyOk=true;assert.equal(published(),true);closed();assert.equal(onVisibility(),false);
  visibility=true;current={...descriptor,owner:{...owner,documentGeneration:'stale'}};assert.equal(onVisibility(),false);current=descriptor;assert.equal(onVisibility(),false);closed();
  visibilityOk=true;assert.equal(onVisibility(),true);assert.equal(onVisibility(),true);assert.equal(prepares,3);closed();assert.equal(startups,0);
  finalized=true;assert.equal(onVisibility(),false);closed();finalizationOk=true;assert.equal(onVisibility(),true);assert.equal(onVisibility(),true);assert.equal(finishes,3);closed();assert.equal(startups,0);
  // Forged terminal marker cannot skip the actual delivery callback.
  delivered=true;assert.equal(onVisibility(),false);delivered=false;closed();
  reveal=true;assert.equal(onVisibility(),!failStartup);assert.equal(startups,1);assert.equal(body.inert,true);assert.equal(projectionCalls,0);
  if(failStartup){closed();delivered=true;assert.equal(onVisibility(),false);assert.equal(startups,1);}
  else{assert.equal(onVisibility(),true);assert.equal(startups,1);assert.equal(body.inert,true);assert.equal(projectionCalls,0);delivered=true;assert.equal(onVisibility(),!failProjection);
   if(failProjection){closed();assert.equal(projectionCalls,1);assert.equal(onVisibility(),false);}
   else{assert.equal(onVisibility(),true);assert.equal(body.inert,false);assert.equal(startups,1);assert.equal(projectionCalls,1);assert.doesNotThrow(()=>candidate.assertWritable());reveal=false;assert.equal(onVisibility(),false);closed();}}
 }
 // Missing or unrecognized authenticated visibility protocol cannot fall back.
 const mod={exports:{}},body={inert:false},bad={...descriptor,visibilityProtocol:'unknown'};
 vm.runInNewContext(source,{module:mod,window:{DKDSTauriMainHotUpdateHost:{getMainHotUpdateBootstrap:async()=>bad}},document:{body},require:id=>id==='./context'?{state:{}}:{}});
 await assert.rejects(mod.exports.begin(),/publication protocol invalid/);
});
test('durable visibility Core requires both exact nonlive preparation phases before final provider publication',()=>{
 const previousOwner={pluginId:'fixture',ownerId:'main',projectId:'p',tabId:'t',activityId:'act',sessionId:'old',documentGeneration:'g1',version:'1'},owner={...previousOwner,version:'2',sessionId:'new',documentGeneration:'g2'},saved={settings:{value:1}};
 const descriptor={kind:'main-workspace',ticket:'ticket',owner,previousOwner,pending:{version:'2',packageDigest:'a'.repeat(64)},checkpoint:{owner:previousOwner,receipt:'checkpoint',artifactRevision:1,pluginState:saved}};
 let marker=false,visibility=false,finalization=false,prep=0,fin=0,captured=null;
 const controller=create({descriptor,inspect:()=>({version:'2',instance:{hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true}}),readProject:()=>({id:'t',projectId:'p',pluginState:{fixture:saved}}),restore:(_o,v)=>{captured=v;return true;},capture:()=>captured,release:()=>true,privatePublicationRequired:true,privateMarker:()=>marker,visibilityRequired:true,visibilityMarker:()=>visibility,visibilityFinalizationMarker:()=>finalization,prepareVisibilityConnection:()=>{prep++;return true;},prepareVisibilityFinalizationConnection:()=>{fin++;return true;}});
 const req={ticket:'ticket',owner,checkpointReceipt:'checkpoint'};assert.equal(controller.restoreCheckpoint(),true);controller.ready();assert.equal(controller.commit(req),true);assert.equal(controller.publish(req),true);
 marker=true;assert.equal(controller.prepareConnectionPublication(),true);marker=false;assert.equal(controller.verifyPrivatePublication(),true);assert.equal(controller.finalizeConnectionPublication(),false);
 finalization=true;assert.equal(controller.prepareVisibilityFinalization(),false);finalization=false;
 visibility=true;assert.equal(controller.prepareVisibilityPublication(),true);assert.equal(controller.prepareVisibilityPublication(),true);assert.equal(prep,1);visibility=false;
 assert.equal(controller.finalizeConnectionPublication(),false);finalization=true;assert.equal(controller.prepareVisibilityFinalization(),true);assert.equal(controller.prepareVisibilityFinalization(),true);assert.equal(fin,1);finalization=false;assert.equal(controller.finalizeConnectionPublication(),true);
});

test('isolated preview diagnostics report fixed stages only and never acknowledge a mismatched checkpoint',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../src/app/modules/main-hot-update-entry.js'),'utf8');
 const previousOwner={pluginId:'fixture',ownerId:'main',projectId:'p',tabId:'t',activityId:'act',sessionId:'old',documentGeneration:'g1',version:'1'},owner={...previousOwner,version:'2',sessionId:'new',documentGeneration:'g2'};
 const descriptor={kind:'main-workspace',phase:'preview',publicationProtocol:'private-ack-v1',visibilityProtocol:'durable-ui-v1',ticket:'ticket',owner,previousOwner,pending:{version:'2',packageDigest:'a'.repeat(64)},checkpoint:{owner:previousOwner,digest:'b'.repeat(64),receipt:'checkpoint',leaseId:'lease',snapshot:{activeTabId:'t',activityId:'act',tabs:[{id:'t',projectId:'p',artifactRevision:1,pluginState:{fixture:{privateValue:'never log'}}}]}}};
 for(const mode of ['success','missing','invalid','tabs','mismatch','untrusted-field','ready']){
  const marks=[],module={exports:{}},state={},body={inert:false};let acknowledged=0;
  const actual=mode==='invalid'?{...descriptor,visibilityProtocol:'bad'}:descriptor;
  const bridge={getMainHotUpdateBootstrap:async()=>mode==='missing'?null:actual,currentMainHotUpdateCandidate:()=>actual,
   reportMainHotUpdateDiagnostic:(stage,field)=>{marks.push([stage,field]);return Promise.reject(Error('diagnostic IPC failure'));},
   reportMainHotUpdatePreviewReady:async()=>{acknowledged++;return mode!=='ready';}};
  vm.runInNewContext(source,{module,window:{DKDSTauriMainHotUpdateHost:bridge},document:{body},require:id=>id==='./context'?{state}:{
   restoreMainHotUpdateTabs:()=>mode!=='tabs',readRestoredMainHotUpdateSnapshot:()=>['mismatch','untrusted-field'].includes(mode)?null:descriptor.checkpoint.snapshot,
   readRestoredMainHotUpdateFailure:()=>mode==='mismatch'?'dataModel':'secret/private/path'}});
  const result=module.exports.begin();
  if(mode==='success'){assert.equal((await result).preview,true);assert.equal(body.inert,true);assert.equal(state.mainHotUpdateStaged,true);assert.equal(acknowledged,1);assert.equal(marks.at(-1)[0],'preview-ready-ack');}
  else if(mode==='missing'){assert.equal(await result,null);assert.equal(marks.at(-1)[0],'preview-bootstrap-missing');}
  else{await assert.rejects(result);assert.equal(acknowledged,mode==='ready'?1:0);const expected={invalid:'preview-bootstrap-invalid',tabs:'preview-tabs-refused',mismatch:'preview-snapshot-mismatch','untrusted-field':'preview-snapshot-mismatch',ready:'preview-ready-refused'};assert.equal(marks.at(-1)[0],expected[mode]);}
  assert.equal(marks[0][0],'preview-entry');
  assert.equal(marks.at(-1)[1],mode==='mismatch'?'dataModel':undefined);
  assert.equal(JSON.stringify(marks).includes('secret'),false);assert.equal(JSON.stringify(marks).includes('never log'),false);
 }
});
