'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const base='../src/plugins/connectivity-center/';
const owner={pluginId:'com.dkts.keithley-4200',ownerId:'main',projectId:'p',tabId:'t',activityId:'a',sessionId:'s',documentGeneration:'g',version:'2'};
const provider={pluginId:'builtin.connectivity-center',version:'1.2.12'},request={...owner,...provider};
const counts={tcpSessions:0,tcpOperations:0,smbOperations:0,mcpServers:0,mcpClients:0,mcpRequests:0,aiRequests:0,other:0};
const witness={schema:1,owner,provider,leaseId:'native-idle',resourceEpoch:'epoch-1',counts};
const clone=x=>JSON.parse(JSON.stringify(x));
function node(className=''){const classes=new Set(className.split(' '));return {value:'',checked:false,disabled:false,dataset:{},selectedOptions:[],options:[],innerHTML:'',textContent:'',classList:{add(...args){args.forEach(v=>classes.add(v));},remove(...args){args.forEach(v=>classes.delete(v));},contains:v=>classes.has(v),toggle(v,on){if(on===undefined)on=!classes.has(v);if(on)classes.add(v);else classes.delete(v);return on;}},closest:()=>null,getClientRects:()=>[],replaceChildren(){},setAttribute(){},removeAttribute(){},focus(){},remove(){}};}
async function fixture({staged=false,autoMcp=false,allowConnected=false,candidateReceipt=null,privateProtocol=false,visibilityProtocol=false,deferInitialStatus=false,journal=null}={}){
 const modules=new Map(),nodes=new Map(),registered=new Map(),commands=new Map(),events=new Map(),services=new Map(),handlers=new Map();let activate,manifest,receipt=null,interval,openResolve,openPending=false,session=false,mcpRunning=false,mcpRemote='',statusCalls=0,startCalls=0,stopCalls=0,closeCalls=0,nativeIdle=true,canRelease=true,canRetire=false,candidatePublished=false,candidatePrivateMarker=false,candidateVisibility=false,candidateFinalization=false,candidateRevoked=false,exchangeCalls=0,settleStatus=null;
 const window={crypto:require('node:crypto').webcrypto,DKDSPluginModules:{define(_owner,name,value){modules.set(name,value);}}},scope={window,DKDSPlugins:{define(m,f){manifest=m;activate=f;}},localStorage:{getItem:()=>null,setItem(){}},console,structuredClone};vm.createContext(scope);
 for(const file of ['hot-admission.js','interactive-tcp.js','interactive-tcp-panel.js','agent-message.js','agent-documents.js','agent-settings.js','smb-panel.js','plugin.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,base,file),'utf8'),scope,{filename:file});
 const query=key=>{if(!nodes.has(key))nodes.set(key,node());return nodes.get(key);};
 const dom={query,create:(_tag,opts={})=>node(opts.className),append(){},on(target,event,callback){handlers.set(target,(event==='click'||event==='dkds:project-changed')?callback:handlers.get(target));return()=>{};},frame:fn=>{fn();return 1;},microtask:fn=>{fn();return 1;},timeout:fn=>{fn();return 1;},interval:fn=>{interval=fn;return()=>{};}};
 const tcp={open:()=>{openPending=true;return new Promise(r=>{openResolve=()=>{openPending=false;session=true;r({sessionId:'fixture-session'});};});},close:async()=>{closeCalls++;session=false;return true;},exchange:async()=>{exchangeCalls++;return {bytesRead:1};}};
 const connectivity={tcp,smb:{nativePicker:true},agent:{presets:()=>[{id:'openai',label:'OpenAI'}],loadSettings:()=>({}),hasSecret:async()=>false,captureProjectScope:journal?.capture||(()=>()=>true),chat:journal?.chat},mcp:{nativeCredentials:false,loadSettings:()=>autoMcp?{enabled:true,token:'fixture'}:{},status:async()=>{statusCalls++;if(deferInitialStatus&&statusCalls===1)return new Promise(resolve=>{settleStatus=()=>resolve({running:mcpRunning,remoteUrl:mcpRemote});});return {running:mcpRunning,remoteUrl:mcpRemote};},start:async()=>{startCalls++;mcpRunning=true;},stop:async()=>{stopCalls++;mcpRunning=false;}}};
 const candidateHost=candidateReceipt?{privatePublicationRequired:privateProtocol,visibilityRequired:visibilityProtocol,isVisibilityAuthorized:r=>visibilityProtocol&&candidateVisibility&&staged&&!candidateRevoked&&JSON.stringify(r)===JSON.stringify(candidateReceipt),isFinalizationAuthorized:r=>visibilityProtocol&&candidateFinalization&&staged&&!candidateRevoked&&JSON.stringify(r)===JSON.stringify(candidateReceipt),isPrivatePublicationAuthorized:r=>privateProtocol&&candidatePrivateMarker&&staged&&!candidateRevoked&&JSON.stringify(r)===JSON.stringify(candidateReceipt),readCandidate:()=>candidateRevoked?null:clone(candidateReceipt),verifyCandidate:r=>!candidateRevoked&&JSON.stringify(r)===JSON.stringify(candidateReceipt),isPublished:r=>candidatePublished&&!staged&&!candidateRevoked&&JSON.stringify(r)===JSON.stringify(candidateReceipt)}:null;
 const runtime={isAuxiliaryWindow:false,get hotUpdateStaged(){return staged;},get hotUpdateConnectivityCandidateRequired(){return !!candidateReceipt;},get hotUpdateConnectivityReceipt(){return candidateHost||receipt;}};
 const ctx={runtime,modules:{require:id=>modules.get(id)},ui:{dom,layout:{move:()=>({clamp(){}})},statusBar:{add:()=>({update(){}})},menus:{add(){}}},services:{require:()=>connectivity,register:(id,value)=>services.set(id,value)},capabilities:{register:(id,value)=>registered.set(id,value.methods),invoke:async(id,method,...args)=>journal?.invoke(id,method,...args)??null},commands:{register:(id,fn)=>commands.set(id,fn)},events:{on:(id,fn)=>events.set(id,fn),emit(){}},io:{clipboard:{writeText:async()=>true}},status:{set(){}}};
 const plugin=await activate(ctx);await new Promise(setImmediate);await new Promise(setImmediate);
 const nativeGrant={token:'old-fixture-grant',sessionId:'fixture-session',claimedPluginId:owner.pluginId};
 const native={readIdle:()=>{const w=clone(witness);if(!nativeIdle||session||openPending||mcpRemote)w.counts.tcpSessions=1;if(allowConnected&&session&&!openPending&&!mcpRemote&&nativeIdle)w.allowedSession=clone(nativeGrant);return w;},verifyIdle:w=>nativeIdle&&!openPending&&!mcpRemote&&JSON.stringify(w)===JSON.stringify(native.readIdle())&&(!session||allowConnected&&!!w.allowedSession),canRelease:()=>canRelease,canRetire:()=>canRetire};
 return {plugin,manifest,query,commands,registered,services,handlers,events,native,projectChanged:()=>handlers.get(window)(),setStaged:v=>staged=v,grant:()=>receipt=native,revoke:()=>receipt=null,setNativeIdle:v=>nativeIdle=v,setRelease:v=>canRelease=v,setRetire:v=>canRetire=v,approveCandidate:()=>candidatePublished=true,approvePrivateCandidate:()=>candidatePrivateMarker=true,approveVisibility:()=>candidateVisibility=true,approveFinalization:()=>candidateFinalization=true,revokePrivateCandidate:()=>candidatePrivateMarker=false,revokeCandidate:()=>candidateRevoked=true,get exchangeCalls(){return exchangeCalls;},settleStatus:()=>settleStatus(),resolveOpen:()=>openResolve(),setMcp:(v,remote='')=>{mcpRunning=v;mcpRemote=remote;},refresh:async()=>{await interval();await new Promise(setImmediate);},counts:()=>({statusCalls,startCalls,stopCalls,closeCalls})};
}
test('actual connectivity foundation refuses active transport, MCP, visible SMB/chat and missing native receipt; idle lease blocks new work without closing resources',async()=>{
 const f=await fixture(),p=f.plugin,tcp=f.registered.get('network.tcp.interactive');assert.equal(f.manifest.id,provider.pluginId);
 assert.equal(p.prepareMainHotUpdate(request).reason,'native-receipt-unavailable');f.grant();const lease=p.prepareMainHotUpdate(request);assert.equal(lease.ready,true);assert.equal(lease.verify(),true);assert.equal(lease.connectivityWitness.leaseId,witness.leaseId);
 await assert.rejects(tcp.open({settings:{host:'fixture',port:1234},owner:owner.pluginId}),/paused|staged/);assert.throws(()=>f.services.get('communication.tcp').open({}),/paused/);assert.equal(f.counts().closeCalls,0);
 f.setNativeIdle(false);assert.equal(lease.verify(),false);assert.equal(lease.release(),true);f.setNativeIdle(true);
 const opening=tcp.open({settings:{host:'fixture',port:1234,networkMode:'auto',interfaceName:''},owner:owner.pluginId});await new Promise(setImmediate);assert.equal(p.prepareMainHotUpdate(request).reason,'local-operations-in-flight');f.resolveOpen();await opening;assert.equal(p.prepareMainHotUpdate(request).ready,false);assert.equal(f.counts().closeCalls,0);
 await tcp.close({sessionId:'fixture-session',owner:owner.pluginId});assert.equal(f.counts().closeCalls,1);
 // A private remote address is not saved, so its service must not be replaced.
 f.setMcp(true,'https://node.network.ts.net/mcp');await f.refresh();assert.equal(p.prepareMainHotUpdate(request).reason,'native-idle-witness-invalid');assert.equal(f.counts().stopCalls,0);
 // An idle local service restarts with the new document and does not block.
 f.setMcp(true);await f.refresh();const withMcp=p.prepareMainHotUpdate(request);assert.equal(withMcp.ready,true);assert.equal(withMcp.release(),true);assert.equal(f.counts().stopCalls,0);f.setMcp(false);await f.refresh();
 f.commands.get('connectivity.smb.open')();assert.equal(p.prepareMainHotUpdate(request).reason,'local-smb-task-or-draft');f.handlers.get(f.query('#dksmbClose'))();
 f.commands.get('connectivity.ai.chat')();assert.equal(p.prepareMainHotUpdate(request).reason,'local-operations-in-flight');f.handlers.get(f.query('#dkaiChatClose'))();await new Promise(setImmediate);await new Promise(setImmediate);
 const final=p.prepareMainHotUpdate(request);assert.equal(final.ready,true);assert.equal(final.release(),true);
});
test('actual staged connectivity foundation suppresses automatic status/MCP startup and device access until native publication',async()=>{
 const f=await fixture({staged:true,autoMcp:true});assert.deepEqual(f.counts(),{statusCalls:0,startCalls:0,stopCalls:0,closeCalls:0});
 await assert.rejects(f.registered.get('network.tcp.interactive').open({settings:{},owner:'fixture'}),/paused|staged/);assert.equal(f.plugin.prepareMainHotUpdate(request).ready,false);f.setStaged(false);await f.refresh();assert.equal(f.counts().statusCalls,1);assert.equal(f.counts().startCalls,0,'no automatic restart after local publication');
});

test('actual Core main lease requires native foundation idle witness, repeats exact resource proof, and never checkpoints it',()=>{
 const {state}=require('../src/core/plugins/kernel/modules/context'),{runtimeFacts}=require('../src/core/plugins/kernel/modules/host-facade');
 const {verifyConnectivityIdle}=require('../src/core/plugins/kernel/modules/hot-update-connection'),{create}=require('../src/core/plugins/kernel/modules/main-hot-update-owner');
 const {create:createAdmission}=require('../src/plugins/connectivity-center/hot-admission.js');
 let currentOwner=owner,wire=clone(witness),nativeVerified=true,localIdle=true,canRelease=true,seq=0;const prior=state.host;
 const native={readIdle:()=>wire,verifyIdle:()=>nativeVerified,canRelease:()=>canRelease,canRetire:()=>false};
 const host={readMainHotUpdateOwner:()=>currentOwner,readMainHotUpdateConnectivityReceipt:scope=>scope.owner.pluginId===owner.pluginId?native:null};state.host=host;
 try{
  const runtime=runtimeFacts(provider.pluginId,provider.version);assert.equal(runtimeFacts(owner.pluginId,owner.version).hotUpdateConnectivityReceipt,null);assert.equal(runtimeFacts(provider.pluginId,'wrong').hotUpdateConnectivityReceipt,null);assert.ok(runtime.hotUpdateConnectivityReceipt);
  const gate=createAdmission({native:()=>runtime.hotUpdateConnectivityReceipt,localIdle:()=>localIdle});
  const target={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,prepareHotUpdate:o=>({ready:true,owner:o,release:()=>true})};
  const connectivity={prepareMainHotUpdate:o=>gate.prepare(o)};
  const rows=[{definition:{},id:owner.pluginId,version:owner.version,activityId:owner.activityId,instance:target},{definition:{},id:provider.pluginId,version:provider.version,instance:connectivity}];
  const make=()=>create({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>()=>true,freeze:()=>()=>{},capture:()=>({snapshot:{tabs:[{data:[1,2]}]},verify:()=>true}),nonce:()=>String(++seq),verifyConnectivity:(o,p,w)=>verifyConnectivityIdle(host,o,p,w)});
  let ctl=make(),p=ctl.prepare(owner);assert.equal(p.ready,true);assert.equal(p.connectivityWitness,undefined);
  const cp=ctl.checkpoint({owner,leaseId:p.leaseId});assert.equal(JSON.stringify(cp).includes('native-idle'),false);assert.deepEqual(cp.snapshot,{tabs:[{data:[1,2]}]});const verify={owner,leaseId:p.leaseId,receipt:cp.receipt};
  assert.equal(ctl.verifyCheckpoint(verify),true);wire={...wire,resourceEpoch:'changed'};assert.equal(ctl.verifyCheckpoint(verify),false);assert.equal(ctl.release({owner,leaseId:p.leaseId}).state,'released');
  wire=clone(witness);wire.counts.tcpSessions=1;assert.equal(runtime.hotUpdateConnectivityReceipt,null);assert.equal(make().prepare(owner).ready,false);wire=clone(witness);
  localIdle=false;assert.equal(make().prepare(owner).ready,false);localIdle=true;nativeVerified=false;assert.equal(make().prepare(owner).ready,false);nativeVerified=true;
  rows[1].instance={prepareMainHotUpdate:o=>({ready:true,owner:o,release:()=>true,verify:()=>true})};assert.equal(make().prepare(owner).ready,false,'foundation no-op must not bypass native proof');
  currentOwner=null;assert.equal(runtime.hotUpdateConnectivityReceipt,null);
 }finally{state.host=prior;}
});

test('connected provider leases only exact claimed idle DKTS session; retains native handle on abort or retirement',async()=>{
 const f=await fixture({allowConnected:true}),p=f.plugin,tcp=f.registered.get('network.tcp.interactive');f.grant();
 const opening=tcp.open({settings:{host:'fixture',port:1234,networkMode:'auto',interfaceName:'',preferLinkLocalEthernet:true},owner:owner.pluginId});await new Promise(setImmediate);assert.equal(p.prepareMainHotUpdate(request).ready,false);f.resolveOpen();await opening;
 const lease=p.prepareMainHotUpdate(request);assert.equal(lease.ready,true);assert.equal(lease.connectivityWitness.counts.tcpSessions,1);assert.equal(lease.connectivityAdoption.session.sessionId,'fixture-session');assert.equal(JSON.stringify(lease.connectivityAdoption.session).includes('grant'),false);assert.equal(lease.verify(),true);
 await assert.rejects(tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}),/held|paused/);assert.equal(f.counts().closeCalls,0);f.setRelease(false);assert.equal(lease.release(),false);f.setRelease(true);assert.equal(lease.release(),true);
 assert.equal(tcp.current().sessionId,'fixture-session');await tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId});assert.equal(f.exchangeCalls,1);
 const second=p.prepareMainHotUpdate(request);assert.equal(second.ready,true);f.setRetire(true);assert.equal(second.release(),true);await assert.rejects(tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}),/retired|paused/);assert.equal(f.counts().closeCalls,0);
 const wrong=await fixture({allowConnected:true});wrong.grant();const a=wrong.registered.get('network.tcp.interactive').open({settings:{host:'fixture',port:1234},owner:'some-other-plugin'});await new Promise(setImmediate);wrong.resolveOpen();await a;assert.equal(wrong.plugin.prepareMainHotUpdate(request).ready,false);
});
function connectedCandidate(){
 const successor={...owner,sessionId:'new',documentGeneration:'g2',version:'3'};
 const grant={token:'fresh-fixture-grant',sessionId:'fixture-session',claimedPluginId:owner.pluginId},cp='checkpoint';
 const descriptor={kind:'main-workspace',ticket:'ticket',owner:successor,previousOwner:owner,pending:{version:successor.version,packageDigest:'b'.repeat(64)},connectionLeaseId:'target-lease',connectivityLeaseId:'provider-lease',checkpoint:{owner,receipt:cp,leaseId:'core-lease',artifactRevision:4,pluginState:{}}};
 const targetReceipt={schema:1,ticket:descriptor.ticket,owner:successor,previousOwner:owner,checkpointReceipt:cp,leaseId:descriptor.connectionLeaseId,nativeGrant:grant,state:{phase:'connected',connection:{sessionId:grant.sessionId},identity:{id:'fixture'},settings:{},inventory:{}},runtimeState:{sharedSessionIds:[grant.sessionId],topologyProfile:{},corunReceipt:null}};
 const providerReceipt={schema:1,ticket:descriptor.ticket,owner:successor,previousOwner:owner,provider,checkpointReceipt:cp,leaseId:descriptor.connectivityLeaseId,connectionLeaseId:descriptor.connectionLeaseId,nativeGrant:grant,session:{sessionId:grant.sessionId,owner:owner.pluginId,settings:{host:'fixture',port:1234,networkMode:'auto',interfaceName:'',preferLinkLocalEthernet:true},remoteAddress:'fixture',remotePort:1234}};
 return {successor,descriptor,targetReceipt,providerReceipt};
}
test('candidate actual interactive facade restores same metadata, blocks native I/O until both markers and exact final publication, rollback never closes',async()=>{
 const wire=connectedCandidate(),f=await fixture({staged:true,candidateReceipt:wire.providerReceipt}),p=f.plugin,tcp=f.registered.get('network.tcp.interactive');
 assert.equal(tcp.current().sessionId,'fixture-session');assert.equal(p.verifyMainHotUpdateConnectionCandidate(),true);assert.equal(JSON.stringify(tcp.current()).includes('fresh-fixture-grant'),false);
 await assert.rejects(tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}),/paused|staged/);assert.equal(p.publishMainHotUpdateConnectionCandidate(),false);
 f.setStaged(false);await assert.rejects(tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}),/staged/);f.approveCandidate();assert.equal(p.publishMainHotUpdateConnectionCandidate(),true);
 await tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId});assert.equal(f.exchangeCalls,1);assert.equal(f.counts().closeCalls,0);
 const failed=await fixture({staged:true,candidateReceipt:wire.providerReceipt});failed.revokeCandidate();assert.equal(failed.plugin.verifyMainHotUpdateConnectionCandidate(),false);assert.equal(failed.plugin.rollbackMainHotUpdateConnectionCandidate(),true);assert.equal(failed.registered.get('network.tcp.interactive').current(),null);assert.equal(failed.counts().closeCalls,0);
});

test('Core rejects individually attested but mismatched provider and DKTS native grants before checkpoint',()=>{
 const {create}=require('../src/core/plugins/kernel/modules/main-hot-update-owner');
 const targetGrant={token:'target-token',sessionId:'fixture-session',claimedPluginId:owner.pluginId};
 const targetWitness={schema:1,owner,leaseId:'target-lease',nativeGrant:targetGrant,state:{phase:'connected',connection:{sessionId:targetGrant.sessionId},identity:{},settings:{},inventory:{}},runtimeState:{sharedSessionIds:[targetGrant.sessionId],topologyProfile:{},corunReceipt:null}};
 const connected={...clone(witness),counts:{...counts,tcpSessions:1},allowedSession:{...targetGrant,token:'different-provider-token'}};
 const local={providerOwner:request,targetOwner:owner,leaseId:connected.leaseId,session:{sessionId:targetGrant.sessionId,owner:owner.pluginId,settings:{host:'fixture',port:1234}}};
 let releases=0,seq=0;const target={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,prepareHotUpdate:o=>({ready:true,owner:o,connectionAdoption:targetWitness,verify:()=>true,release:()=>{releases++;return true;}})};
 const foundation={prepareMainHotUpdate:o=>({ready:true,owner:o,connectivityWitness:connected,connectivityAdoption:local,verify:()=>true,release:()=>{releases++;return true;}})};
 const rows=[{definition:{},id:provider.pluginId,version:provider.version,activityId:owner.activityId,instance:foundation},{definition:{},id:owner.pluginId,version:owner.version,activityId:owner.activityId,instance:target}];
 const ctl=create({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>()=>true,freeze:()=>()=>{},capture:()=>{throw Error('must not checkpoint');},nonce:()=>String(++seq),verifyConnection:()=>true,verifyConnectivity:()=>true});
 assert.equal(ctl.prepare(owner).ready,false);assert.equal(releases,2);
});
test('actual Core candidate requires both exact provider/target native receipts, emits nonsecret provider Ready and post-local publish ACK, finalizes provider only after native marker',async()=>{
 const kernel='../src/core/plugins/kernel/modules/',ctx=require(kernel+'context'),{bind}=require(kernel+'hot-update-candidate'),{runtimeFacts}=require(kernel+'host-facade');
 for(const mode of ['legacy','private','visibility'])for(const abort of [false,true]){
  const privateProtocol=mode!=='legacy',visibilityProtocol=mode==='visibility';
  const wire=connectedCandidate(),f=await fixture({staged:true,candidateReceipt:wire.providerReceipt,privateProtocol,visibilityProtocol});
  const targetManifest={id:owner.pluginId,version:wire.successor.version,window:{activity:owner.activityId}},providerManifest={id:provider.pluginId,version:provider.version};const targetDef={manifest:targetManifest},providerDef={manifest:providerManifest};
  const targetInstance={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true};
  let localPublished=false,privateMarker=false,visibilityMarker=false,finalizationMarker=false,revoked=false,providerWire=clone(wire.providerReceipt),controller;
  const targetNative={readCandidate:()=>revoked?null:clone(wire.targetReceipt),isPublished:()=>localPublished};
  const providerNative={readCandidate:()=>revoked?null:providerWire,verifyCandidate:()=>!revoked,isPrivatePublicationAuthorized:()=>privateMarker&&!revoked,isVisibilityAuthorized:()=>visibilityMarker&&!revoked,isFinalizationAuthorized:()=>finalizationMarker&&!revoked,isPublished:()=>localPublished&&!revoked};
  const host={isAuxiliaryWindow:false,hotUpdateStaged:()=>!localPublished||revoked,hotUpdatePrivatePublicationRequired:()=>privateProtocol,isHotUpdatePrivateMarker:()=>privateMarker&&!revoked,hotUpdateVisibilityRequired:()=>visibilityProtocol,isHotUpdateVisibilityMarker:()=>visibilityMarker&&!revoked,isHotUpdateVisibilityFinalizationMarker:()=>finalizationMarker&&!revoked,readHotUpdateCandidate:()=>wire.descriptor,readCandidateHotUpdateConnectionReceipt:()=>targetNative,readCandidateMainHotUpdateConnectivityReceipt:()=>providerNative,getActiveProjectTab:()=>({id:owner.tabId,projectId:owner.projectId,pluginState:{[owner.pluginId]:{},[provider.pluginId]:{}}}),registerHotUpdateCandidate:c=>controller=c,releaseHotUpdateCandidate:()=>true,restoreMainCandidateCheckpoint:()=>true,verifyMainCandidateWorkspace:()=>true,canRollbackHotUpdateCandidate:()=>!localPublished};
  const prior=ctx.state.host;ctx.state.host=host;ctx.definitions.push(targetDef,providerDef);ctx.active.set(owner.pluginId,{manifest:targetManifest,instance:targetInstance});ctx.active.set(provider.pluginId,{manifest:providerManifest,instance:f.plugin});
  try{
   assert.ok(bind(host));assert.equal(controller.restoreCheckpoint(),true);const ready=controller.ready();assert.equal(ready.providerReady.sessionId,'fixture-session');assert.equal(ready.providerReady.leaseId,'provider-lease');assert.equal(JSON.stringify(ready).includes('fresh-fixture-grant'),false);
   assert.equal(controller.connectionProviderAcknowledgement(),null);const req={ticket:wire.descriptor.ticket,owner:wire.successor,checkpointReceipt:wire.descriptor.checkpoint.receipt};
   assert.equal(controller.commit(req),true);assert.equal(controller.publish(req),true);assert.deepEqual(controller.connectionProviderAcknowledgement(),ready.providerReady);assert.equal(controller.finalizeConnectionPublication(),false);
   const runtime=runtimeFacts(provider.pluginId,provider.version);assert.ok(runtime.hotUpdateConnectivityReceipt);assert.equal(runtimeFacts(provider.pluginId,'wrong').hotUpdateConnectivityReceipt,null);
   if(privateProtocol){assert.equal(controller.prepareConnectionPublication(),false);privateMarker=true;f.approvePrivateCandidate();assert.equal(controller.prepareConnectionPublication(),true);assert.equal(controller.prepareConnectionPublication(),true);assert.equal(controller.finalizeConnectionPublication(),false);privateMarker=false;f.revokePrivateCandidate();}
   if(visibilityProtocol){assert.equal(controller.prepareVisibilityPublication(),false);visibilityMarker=true;f.approveVisibility();assert.equal(controller.prepareVisibilityPublication(),true);visibilityMarker=false;assert.equal(controller.finalizeConnectionPublication(),false);finalizationMarker=true;f.approveFinalization();assert.equal(controller.prepareVisibilityFinalization(),true);finalizationMarker=false;assert.equal(controller.finalizeConnectionPublication(),false);}
   if(abort){revoked=true;f.revokeCandidate();assert.equal(controller.connectionProviderAcknowledgement(),null);assert.equal(controller.rollback(req),true);assert.equal(f.registered.get('network.tcp.interactive').current(),null);}
   else{localPublished=true;f.setStaged(false);f.approveCandidate();assert.equal(controller.finalizeConnectionPublication(),true);assert.equal(controller.finalizeConnectionPublication(),true);await f.registered.get('network.tcp.interactive').exchange({sessionId:'fixture-session',owner:owner.pluginId});assert.equal(f.exchangeCalls,1);providerWire={...providerWire,nativeGrant:{...providerWire.nativeGrant,token:'replayed'}};assert.equal(runtime.hotUpdateConnectivityReceipt,null);assert.equal(controller.publish(req),false);assert.equal(controller.rollback(req),false);}
   assert.equal(f.counts().closeCalls,0);
  }finally{ctx.state.host=prior;ctx.active.delete(owner.pluginId);ctx.active.delete(provider.pluginId);for(const d of [targetDef,providerDef]){const i=ctx.definitions.indexOf(d);if(i>=0)ctx.definitions.splice(i,1);}}
 }
});
test('Core connected candidate rejects unbound provider lease, wrong grant and secret fields in session presentation',()=>{
 const {connectivityRuntimeFacade}=require('../src/core/plugins/kernel/modules/hot-update-connection');
 const wire=connectedCandidate();
 for(const tamper of [r=>({...r,leaseId:'wrong'}),r=>({...r,nativeGrant:{...r.nativeGrant,token:'wrong'}}),r=>({...r,session:{...r.session,token:'hidden-grant'}}),r=>({...r,session:{...r.session,settings:{...r.session.settings,password:'not-allowed'}}})]){
  const candidate=tamper(clone(wire.providerReceipt)),host={hotUpdateStaged:()=>true,readHotUpdateCandidate:()=>wire.descriptor,readCandidateHotUpdateConnectionReceipt:()=>({readCandidate:()=>wire.targetReceipt}),readCandidateMainHotUpdateConnectivityReceipt:()=>({readCandidate:()=>candidate,verifyCandidate:()=>true})};
  assert.equal(connectivityRuntimeFacade(host,provider.pluginId,provider.version),null);
 }
});

test('transient provider operations and queued callbacks expose safe retry reasons, not raw draft or credentials',async()=>{
 const {create}=require('../src/plugins/connectivity-center/hot-admission.js');
 let settle,callback;const native={readIdle:()=>witness,verifyIdle:()=>true,canRelease:()=>true};
 const gate=create({native:()=>native,localIdle:()=>true});
 const work=gate.operation(()=>new Promise(r=>settle=r))();assert.equal(gate.prepare(request).reason,'local-operations-in-flight');settle();await work;
 const dom=gate.guardedDom({frame:fn=>{callback=fn;return 1;}});dom.frame(()=>{});assert.equal(gate.prepare(request).reason,'local-callbacks-pending');callback();const lease=gate.prepare(request);assert.equal(lease.ready,true);assert.equal(lease.release(),true);
 const draft=create({native:()=>native,localIdle:()=>false,localReason:()=> 'secret-credential-text'});assert.equal(draft.prepare(request).reason,'local-state-unavailable');
});

test('Core propagates only the allowed connectivity defer enum for native fresh-reservation retry',()=>{
 const {create}=require('../src/core/plugins/kernel/modules/main-hot-update-owner');let providerReason='local-operations-in-flight';
 const target={hotUpdateReady:()=>true,commitHotUpdate:()=>true,publishHotUpdate:()=>true,rollbackHotUpdate:()=>true,prepareHotUpdate:o=>({ready:true,owner:o,release:()=>true})};
 const foundation={prepareMainHotUpdate:()=>({ready:false,reason:providerReason})};
 const rows=[{id:owner.pluginId,version:owner.version,instance:target,definition:{}},{id:provider.pluginId,version:provider.version,instance:foundation,definition:{}}];
 let nonce=0;const ctl=create({readOwner:()=>owner,inspectActive:()=>rows,lock:()=>()=>true,freeze:()=>()=>{},capture:()=>{throw Error('not idle');},nonce:()=>String(++nonce)});
 const busy=ctl.prepare(owner);assert.equal(busy.reason,'deferred-active');assert.equal(busy.providerReason,'local-operations-in-flight');assert.match(busy.error,/builtin\.connectivity-center \(local-operations-in-flight\)/);
 providerReason='secret-credential-text';const unknown=ctl.prepare(owner);assert.equal(unknown.providerReason,undefined);assert.equal(JSON.stringify(unknown).includes(providerReason),false);
});

test('actual startup background status read remains tracked after plugin activate returns; a fresh idle lease succeeds only after settlement',async()=>{
 const f=await fixture({deferInitialStatus:true});f.grant();
 assert.equal(f.counts().statusCalls,1);
 const busy=f.plugin.prepareMainHotUpdate(request);assert.equal(busy.ready,false);assert.equal(busy.reason,'local-operations-in-flight');
 f.settleStatus();await new Promise(setImmediate);await new Promise(setImmediate);
 const fresh=f.plugin.prepareMainHotUpdate(request);assert.equal(fresh.ready,true);assert.equal(fresh.release(),true);
});

function journalFixture({modern=true,mode='success',afterAppend=false,lostAppend=false,lostSettle=false}={}){
 let project=0,resolveChat,started=0,settles=0;const entries=[],active=new Map(),calls=[];
 const token=()=> 'project-token-'+project;
 const api={capture:()=>{const current=project;return ()=>current===project;},
   async invoke(id,method,arg){
    if(id!=='studio.workflow')return null;
    calls.push({method,arg});
    if(method==='conversation')return {token:token(),turns:entries.filter(e=>e.token===token()).map(e=>e.row),context:{},...(modern?{journalTurnLifecycle:1}:{})};
    if(method==='appendTurn'){
     entries.push(arg);
     if(arg.row.role==='user'){if(modern)active.set(arg.turnId,arg.token);if(afterAppend)project++;if(lostAppend)throw Error('lost append acknowledgement');}
     else if(modern)active.delete(arg.turnId);
     return true;
    }
    if(method==='settleTurn'){if(active.get(arg.turnId)===arg.token)active.delete(arg.turnId);if(lostSettle&&++settles===1)throw Error('lost settle acknowledgement');return true;}
    return null;
   },
   chat:async()=>{started++;if(mode==='error')throw Error('actual request failure');if(mode==='wait')return new Promise(resolve=>resolveChat=resolve);return {text:'real answer'};},
   next:()=>project++,get started(){return started;},resolve:()=>resolveChat({text:'real answer'}),calls,entries,active};
 return api;
}
test('actual AI provider history-only restore remains passive; posted journal turn uses exact lifecycle and blocks until completion',async()=>{
 const j=journalFixture({mode:'wait'}),f=await fixture({journal:j});f.grant();
 f.projectChanged();await new Promise(setImmediate);await new Promise(setImmediate);
 assert.ok(j.calls.some(x=>x.method==='conversation'));assert.equal(j.active.size,0);assert.equal(j.entries.length,0);
 const idle=f.plugin.prepareMainHotUpdate(request);assert.equal(idle.ready,true);assert.equal(idle.release(),true);
 f.query('#dkaiInput').value='message';const posting=f.handlers.get(f.query('#dkaiSend'))();await new Promise(setImmediate);
 assert.equal(j.started,1);assert.equal(j.active.size,1);assert.equal(f.plugin.prepareMainHotUpdate(request).ready,false);
 const first=j.entries[0];assert.ok(first.turnId);assert.equal(first.row.role,'user');assert.equal(first.token,'project-token-0');
 j.resolve();await posting;
 const answer=j.entries[1];assert.equal(answer.row.role,'assistant');assert.equal(answer.turnId,first.turnId);assert.equal(answer.token,first.token);
 assert.deepEqual(j.calls.filter(x=>x.method==='settleTurn').map(x=>clone(x.arg)),[{token:first.token,turnId:first.turnId}]);
 assert.equal(j.active.size,0);assert.equal(j.entries.length,2);
});
test('actual AI provider settles old exact turn when post-append scope changes or running request is canceled by tab change; no fabricated reply',async()=>{
 for(const postAppend of [true,false]){
  const j=journalFixture({mode:'wait',afterAppend:postAppend}),f=await fixture({journal:j});
  f.query('#dkaiInput').value='message';const posting=f.handlers.get(f.query('#dkaiSend'))();await new Promise(setImmediate);
  if(!postAppend){assert.equal(j.started,1);assert.equal(j.active.size,1);j.next();f.projectChanged();j.resolve();}
  await posting;assert.equal(j.started,postAppend?0:1);
  assert.equal(j.entries.length,1);const first=j.entries[0];assert.equal(first.row.role,'user');
  assert.deepEqual(j.calls.filter(x=>x.method==='settleTurn').map(x=>clone(x.arg)),[{token:first.token,turnId:first.turnId}]);assert.equal(j.active.size,0);
 }
});
test('actual AI provider settles real failed request and preserves legacy append-only capability',async()=>{
 for(const modern of [true,false]){
  const j=journalFixture({modern,mode:'error'}),f=await fixture({journal:j});
  f.query('#dkaiInput').value='message';await f.handlers.get(f.query('#dkaiSend'))();
  assert.equal(j.started,1);assert.equal(j.entries.length,2);assert.equal(j.entries[1].row.error,true);
  if(modern){assert.ok(j.entries[0].turnId);assert.equal(j.entries[1].turnId,j.entries[0].turnId);assert.equal(j.calls.filter(x=>x.method==='settleTurn').length,1);assert.equal(j.active.size,0);}
  else {assert.ok(j.entries.every(x=>!Object.hasOwn(x,'turnId')));assert.equal(j.calls.some(x=>x.method==='settleTurn'),false);}
 }
});

test('actual AI provider settles an ambiguous append reply by exact grant; retries only same id on lost settle acknowledgement',async()=>{
 const j=journalFixture({lostAppend:true,lostSettle:true}),f=await fixture({journal:j});
 f.query('#dkaiInput').value='message';await f.handlers.get(f.query('#dkaiSend'))();
 assert.equal(j.started,0);assert.equal(j.entries.length,1);assert.equal(j.active.size,0);
 const first=j.entries[0],grant={token:first.token,turnId:first.turnId};
 assert.deepEqual(j.calls.filter(x=>x.method==='settleTurn').map(x=>clone(x.arg)),[grant,grant]);
});

test('actual connected provider local preflight freezes only idle exact owner without native receipt or socket pause, upgrades same lease',async()=>{
 const f=await fixture({allowConnected:true}),p=f.plugin,tcp=f.registered.get('network.tcp.interactive');
 const opening=tcp.open({settings:{host:'fixture',port:1234,networkMode:'auto',interfaceName:''},owner:owner.pluginId});await new Promise(setImmediate);
 assert.equal(p.prepareMainHotUpdatePreflight(request,{targetOwner:owner}).ready,false);
 f.resolveOpen();await opening;assert.equal(await tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}).then(()=>true),true);
 const local=p.prepareMainHotUpdatePreflight(request,{targetOwner:owner});assert.equal(local.ready,true);assert.equal(local.verify(),true);assert.ok(local.preflightId);assert.equal(local.connectivityWitness,undefined);
 assert.equal(f.counts().closeCalls,0);await assert.rejects(tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}),/paused|held/);
 assert.equal(p.prepareMainHotUpdate(request,'wrong-preflight').ready,false);assert.equal(p.prepareMainHotUpdate(request,local.preflightId).reason,'native-receipt-unavailable');assert.equal(local.verify(),true);
 // Native reserve refused; local cancellation restores the same socket, no open/close.
 assert.equal(local.release(),true);assert.equal(await tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}).then(()=>true),true);
 const second=p.prepareMainHotUpdatePreflight(request,{targetOwner:owner});assert.equal(second.ready,true);assert.notEqual(second.preflightId,local.preflightId);f.grant();
 const nativeLease=p.prepareMainHotUpdate(request,second.preflightId);assert.equal(nativeLease.ready,true);assert.equal(nativeLease.preflightId,second.preflightId);assert.equal(nativeLease.verify(),true);assert.equal(second.release(),false);
 f.setRelease(false);assert.equal(nativeLease.release(),false);await assert.rejects(tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}),/paused|held/);
 f.setRelease(true);assert.equal(nativeLease.release(),true);assert.equal(tcp.current().sessionId,'fixture-session');await tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId});assert.equal(f.counts().closeCalls,0);
});

test('actual connected provider private prepare cannot enable TCP until final native publication, and remains rollback-capable',async()=>{
 const wire=connectedCandidate();
 for(const rollback of [true,false]){
  const f=await fixture({staged:true,candidateReceipt:wire.providerReceipt,privateProtocol:true}),p=f.plugin,tcp=f.registered.get('network.tcp.interactive');
  assert.equal(p.prepareMainHotUpdateConnectionPublication(),false);f.approvePrivateCandidate();assert.equal(p.prepareMainHotUpdateConnectionPublication(),true);assert.equal(p.prepareMainHotUpdateConnectionPublication(),true);
  assert.equal(p.verifyMainHotUpdateConnectionCandidate(),true);assert.equal(p.publishMainHotUpdateConnectionCandidate(),false);
  await assert.rejects(tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}),/paused|staged/);assert.equal(f.exchangeCalls,0);assert.equal(f.counts().closeCalls,0);
  f.revokePrivateCandidate();assert.equal(p.prepareMainHotUpdateConnectionPublication(),false);
  if(rollback){assert.equal(p.rollbackMainHotUpdateConnectionCandidate(),true);assert.equal(tcp.current(),null);assert.equal(f.counts().closeCalls,0);}
  else{
   // Native final marker, not the private acknowledgement, makes the local
   // provider eligible for publication. Native itself still controls I/O.
   f.setStaged(false);assert.equal(p.publishMainHotUpdateConnectionCandidate(),false);await assert.rejects(tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}),/staged/);
   f.approveCandidate();assert.equal(p.publishMainHotUpdateConnectionCandidate(),true);await tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId});assert.equal(f.exchangeCalls,1);assert.equal(p.rollbackMainHotUpdateConnectionCandidate(),false);
  }
 }
 const forged=await fixture({staged:true,candidateReceipt:wire.providerReceipt,privateProtocol:true});
 forged.setStaged(false);forged.approveCandidate();assert.equal(forged.plugin.publishMainHotUpdateConnectionCandidate(),false,'final marker alone must not skip private preparation');
 await assert.rejects(forged.registered.get('network.tcp.interactive').exchange({sessionId:'fixture-session',owner:owner.pluginId}),/staged/);
});
test('Core private provider facade requires scoped native marker and exact receipt while generic runtime remains staged',()=>{
 const {connectivityRuntimeFacade}=require('../src/core/plugins/kernel/modules/hot-update-connection');
 const wire=connectedCandidate();let privateMarker=false,nativePrivate=false,visibilityMarker=false,nativeVisibility=false,finalizationMarker=false,nativeFinalization=false,staged=true,final=false,current=wire.descriptor,receipt=wire.providerReceipt;
 const equal=require('node:util').isDeepStrictEqual,bridge={readCandidate:()=>receipt,verifyCandidate:r=>equal(r,receipt),isPrivatePublicationAuthorized:r=>nativePrivate&&equal(r,receipt),isVisibilityAuthorized:r=>nativeVisibility&&equal(r,receipt),isFinalizationAuthorized:r=>nativeFinalization&&equal(r,receipt),isPublished:r=>final&&equal(r,receipt)};
 const host={hotUpdateStaged:()=>staged,hotUpdatePrivatePublicationRequired:()=>true,isHotUpdatePrivateMarker:()=>privateMarker,hotUpdateVisibilityRequired:()=>true,isHotUpdateVisibilityMarker:()=>visibilityMarker,isHotUpdateVisibilityFinalizationMarker:()=>finalizationMarker,readHotUpdateCandidate:()=>current,readCandidateHotUpdateConnectionReceipt:()=>({readCandidate:()=>wire.targetReceipt}),readCandidateMainHotUpdateConnectivityReceipt:()=>bridge};
 const facade=connectivityRuntimeFacade(host,provider.pluginId,provider.version);assert.ok(facade);assert.equal(facade.privatePublicationRequired,true);
 assert.equal(facade.isPrivatePublicationAuthorized(receipt),false);privateMarker=true;assert.equal(facade.isPrivatePublicationAuthorized(receipt),false);nativePrivate=true;
 assert.equal(facade.isPrivatePublicationAuthorized(receipt),true);assert.equal(facade.isPublished(receipt),false);assert.equal(facade.staged,true);
 assert.equal(facade.isPrivatePublicationAuthorized({...receipt,ticket:'wrong'}),false);
 current={...wire.descriptor,owner:{...wire.successor,documentGeneration:'stale'}};assert.equal(facade.isPrivatePublicationAuthorized(receipt),false);current=wire.descriptor;
 privateMarker=false;assert.equal(facade.isPrivatePublicationAuthorized(receipt),false);
 assert.equal(facade.visibilityRequired,true);assert.equal(facade.isVisibilityAuthorized(receipt),false);visibilityMarker=true;assert.equal(facade.isVisibilityAuthorized(receipt),false);nativeVisibility=true;assert.equal(facade.isVisibilityAuthorized(receipt),true);assert.equal(facade.isVisibilityAuthorized({...receipt,ticket:'wrong'}),false);visibilityMarker=false;
 assert.equal(facade.isFinalizationAuthorized(receipt),false);finalizationMarker=true;assert.equal(facade.isFinalizationAuthorized(receipt),false);nativeFinalization=true;assert.equal(facade.isFinalizationAuthorized(receipt),true);assert.equal(facade.isPublished(receipt),false);finalizationMarker=false;staged=false;final=true;assert.equal(facade.isPublished(receipt),true);assert.equal(facade.isPrivatePublicationAuthorized(receipt),false);
});

test('actual provider durable visibility readiness/finalization remain nonlive and rollback-capable through both intermediate ACKs',async()=>{
 const wire=connectedCandidate();
 for(const rollback of [true,false]){
  const f=await fixture({staged:true,candidateReceipt:wire.providerReceipt,privateProtocol:true,visibilityProtocol:true}),p=f.plugin,tcp=f.registered.get('network.tcp.interactive');
  f.approvePrivateCandidate();assert.equal(p.prepareMainHotUpdateConnectionPublication(),true);f.revokePrivateCandidate();
  assert.equal(p.prepareMainHotUpdateConnectionVisibility(),false);f.approveFinalization();assert.equal(p.prepareMainHotUpdateConnectionVisibilityFinalization(),false);
  f.approveVisibility();assert.equal(p.prepareMainHotUpdateConnectionVisibility(),true);assert.equal(p.prepareMainHotUpdateConnectionVisibility(),true);
  assert.equal(p.prepareMainHotUpdateConnectionVisibilityFinalization(),true);assert.equal(p.prepareMainHotUpdateConnectionVisibilityFinalization(),true);
  assert.equal(p.verifyMainHotUpdateConnectionCandidate(),true);assert.equal(p.publishMainHotUpdateConnectionCandidate(),false);
  await assert.rejects(tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId}),/paused|staged/);assert.equal(f.exchangeCalls,0);assert.equal(f.counts().closeCalls,0);
  if(rollback){assert.equal(p.rollbackMainHotUpdateConnectionCandidate(),true);assert.equal(tcp.current(),null);}
  else{f.setStaged(false);assert.equal(p.publishMainHotUpdateConnectionCandidate(),false);f.approveCandidate();assert.equal(p.publishMainHotUpdateConnectionCandidate(),true);await tcp.exchange({sessionId:'fixture-session',owner:owner.pluginId});assert.equal(f.exchangeCalls,1);}
  assert.equal(f.counts().closeCalls,0);
 }
 const forged=await fixture({staged:true,candidateReceipt:wire.providerReceipt,privateProtocol:true,visibilityProtocol:true});
 forged.approvePrivateCandidate();assert.equal(forged.plugin.prepareMainHotUpdateConnectionPublication(),true);forged.setStaged(false);forged.approveCandidate();
 assert.equal(forged.plugin.publishMainHotUpdateConnectionCandidate(),false);await assert.rejects(forged.registered.get('network.tcp.interactive').exchange({sessionId:'fixture-session',owner:owner.pluginId}),/staged/);
});
