'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),net=require('node:net');
const {createTcpRuntime}=require('../desktop/main-modules/tcp-runtime');
const id='org.dkds.synthetic-main';
const old={pluginId:id,ownerId:'native-main',projectId:'P',tabId:'T',activityId:'A',sessionId:'old',documentGeneration:'old-doc',version:'1'};
const next={...old,sessionId:'next',documentGeneration:'next-doc',version:'2'};
const fresh={...old,sessionId:'fresh-old',documentGeneration:'fresh-old-doc'};
function scope(owner,ticket,rollbackOfTicket){return {owner,ticket,checkpointReceipt:'cp',connectionLeaseId:'cx',connectivityLeaseId:'provider',...(rollbackOfTicket?{rollbackOfTicket}:{})};}
async function fixture(t,certify=null){
 let connections=0,requests=[],clients=new Set();const server=net.createServer(socket=>{connections++;clients.add(socket);socket.on('close',()=>clients.delete(socket));socket.on('data',data=>{const value=data.toString();requests.push(value);setTimeout(()=>{if(!socket.destroyed)socket.write('echo:'+value);},value==='delayed'?60:0);});});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const runtime=createTcpRuntime({networkInterfaces:{},certifiedHotOwner:certify||((owner,row)=>owner.pluginId===id&&row.socket.remoteAddress==='127.0.0.1')}),origin={nativeFrame:Symbol('exact')};
 t.after(async()=>{runtime.closeAll();for(const c of clients)c.destroy();await new Promise(resolve=>server.close(resolve));});
 const opened=await runtime.open({host:'127.0.0.1',port:server.address().port,localAddress:'127.0.0.1'},origin),sessionId=opened.sessionId,auth=runtime.hotAuthority;
 const exchange=(value,credential)=>runtime.exchange({sessionId,base64:Buffer.from(value).toString('base64'),idleTimeoutMs:20,readTimeoutMs:600},credential).then(r=>Buffer.from(r.base64,'base64').toString());
 return {runtime,auth,sessionId,origin,opened,exchange,requests,clients,get connections(){return connections;}};
}
test('actual TCP socket stays connected across exact native reserve+publish; both documents denied until native ACK',async t=>{
 const f=await fixture(t),{auth,sessionId,origin}=f;
 assert.equal(await f.exchange('ordinary'),'echo:ordinary');
 assert.equal(auth.claim(sessionId,old,{}),null);
 const grant=auth.claim(sessionId,old,origin),credential={owner:old,grant};assert.ok(grant);assert.equal(f.connections,1);
 await assert.rejects(f.exchange('denied'),/no exact live/);
 assert.equal(await f.exchange('before',credential),'echo:before');
 const delayed=f.exchange('delayed',credential);assert.equal(auth.prepare(old,grant),null);assert.equal(await delayed,'echo:delayed');
 const source=auth.prepare(old,grant);assert.ok(source);assert.equal(auth.verify(source),true);
 const candidate=auth.reserve(source,scope(next,'trial'));assert.ok(candidate);assert.notEqual(candidate.nativeGrant.token,grant.token);
 await assert.rejects(f.exchange('old-held',credential),/no exact live/);
 await assert.rejects(f.exchange('new-staged',{owner:next,grant:candidate.nativeGrant}),/no exact live/);
 await assert.rejects(f.runtime.close({sessionId},credential),/no exact live/);
 assert.equal(auth.arm(source,candidate),true);assert.equal(auth.publish(source,candidate,()=>false),false);
 assert.equal(auth.publish(source,{...candidate,nativeGrant:grant},()=>true),false);
 assert.equal(auth.publish(source,candidate,x=>x.ticket==='trial'),true);
 await assert.rejects(f.exchange('old-retired',credential),/no exact live/);
 assert.equal(await f.exchange('after',{owner:next,grant:candidate.nativeGrant}),'echo:after');
 assert.equal(f.runtime.sessionCount(),1);assert.equal(f.connections,1);assert.deepEqual(f.requests,['ordinary','before','delayed','after']);
});
test('failed candidate gets fresh old-version owner and token on the very same socket, never stale document authority',async t=>{
 const f=await fixture(t),{auth,sessionId}=f,grant=auth.claim(sessionId,old,f.origin),source=auth.prepare(old,grant);
 assert.ok(source);const failed=auth.reserve(source,scope(next,'failed'));assert.ok(failed);assert.equal(auth.arm(source,failed),true);
 const rolled=auth.rollbackFresh(source,failed,scope(fresh,'rollback','failed'));assert.ok(rolled);assert.notEqual(rolled.nativeGrant.token,grant.token);
 assert.notEqual(rolled.nativeGrant.token,failed.nativeGrant.token);assert.equal(auth.arm(source,rolled),true);
 await assert.rejects(f.exchange('stale-old',{owner:old,grant}),/no exact live/);await assert.rejects(f.exchange('stale-failed',{owner:next,grant:failed.nativeGrant}),/no exact live/);
 assert.equal(auth.publish(source,rolled,()=>true),true);
 assert.equal(await f.exchange('rollback-socket',{owner:fresh,grant:rolled.nativeGrant}),'echo:rollback-socket');
 assert.equal(f.connections,1);assert.equal(f.runtime.sessionCount(),1);assert.deepEqual(f.requests,['rollback-socket']);
});
test('unclaimed or wrong principal session cannot acquire private grant; verified pre-navigation abort keeps the old exact token',async t=>{
 const f=await fixture(t),{auth,sessionId}=f;
 assert.equal(auth.claim(sessionId,{...old,pluginId:'other'},f.origin),null);
 const grant=auth.claim(sessionId,old,f.origin),source=auth.prepare(old,grant);assert.ok(source);
 assert.equal(auth.abort(source,()=>false),false);
 assert.equal(auth.abort(source,owner=>owner.documentGeneration===old.documentGeneration),true);
 assert.equal(await f.exchange('old-restored',{owner:old,grant}),'echo:old-restored');assert.equal(f.connections,1);
});

test('unsolicited unread input during native lease invalidates witness without consuming or reconnecting socket',async t=>{
 const f=await fixture(t),grant=f.auth.claim(f.sessionId,old,f.origin),source=f.auth.prepare(old,grant);assert.ok(source);
 const peer=[...f.clients][0];assert.ok(peer);peer.write('unsolicited');
 for(let tries=0;tries<30&&f.auth.verify(source);tries++)await new Promise(r=>setTimeout(r,5));
 assert.equal(f.auth.verify(source),false);assert.equal(f.auth.reserve(source,scope(next,'trial')),null);
 assert.equal(f.auth.abort(source,()=>true),false);assert.equal(f.runtime.sessionCount(),1);assert.equal(f.connections,1);
 await assert.rejects(f.exchange('held-unread',{owner:old,grant}),/no exact live/);
 assert.deepEqual(f.requests,[]);
});

test('private target/provider receipts are pinned to the same native socket, exact Ready and durable final ACK',async t=>{
 const f=await fixture(t),{create}=require('../desktop/main-modules/tcp-hot-private-receipt'),grant=f.auth.claim(f.sessionId,old,f.origin);
 let epoch=8;const broker=create({authority:f.auth,owner:old,nativeGrant:grant,resourceSnapshot:()=>({resourceEpoch:epoch,counts:{tcpSessions:f.runtime.sessionCount(),tcpOperations:0,smbOperations:0,mcpServers:0,mcpClients:0,mcpRequests:0,aiRequests:0,other:0}})});
 const native=broker.sourceDispatch('prepare');assert.ok(native);assert.deepEqual(native.nativeGrant,grant);
 const source={owner:old,nativeGrant:grant,leaseId:native.leaseId,operationEpoch:0},actualSession=f.auth.metadata(source);
 assert.ok(actualSession);
 const target={schema:1,owner:old,leaseId:native.leaseId,state:{phase:'connected',connection:{sessionId:f.sessionId},identity:{device:'synthetic-loopback'},settings:{},inventory:[]},runtimeState:{sharedSessionIds:[f.sessionId]},nativeGrant:grant};
 const provider={providerOwner:{...old,pluginId:'builtin.connectivity-center',version:'1.2.12'},targetOwner:old,leaseId:native.connectivity.leaseId,session:actualSession};
 assert.equal(broker.bindPreparation(target,{...provider,session:{...actualSession,remotePort:999}}),false);
 assert.equal(broker.bindPreparation({...target,nativeGrant:{...grant,token:'forged'}},provider),false);
 assert.equal(broker.bindPreparation(target,provider),true);
 epoch++;assert.equal(broker.verifySource(),false);epoch--;assert.equal(broker.verifySource(),true);
 const descriptor={owner:next,previousOwner:old,ticket:'ticket',checkpoint:{owner:old,receipt:'cp'},connectionLeaseId:native.leaseId,connectivityLeaseId:native.connectivity.leaseId};
 const reserved=broker.reserve(descriptor);assert.ok(reserved);
 const request={...descriptor,checkpointReceipt:'cp'};const receipts=broker.candidateReceipts(request);assert.equal(receipts.foundation.session.sessionId,f.sessionId);assert.deepEqual(receipts.target.nativeGrant,receipts.foundation.nativeGrant);
 assert.notEqual(receipts.target.nativeGrant.token,grant.token);assert.equal(broker.candidateReceipts({...request,ticket:'forged'}),null);
 assert.equal(broker.acknowledgeProvider({...broker.expectedReady(),sessionId:'wrong'}),false);
 const ack=broker.expectedReady();assert.equal(broker.acknowledgeProvider(ack),true);assert.equal(broker.acknowledgeProvider(ack),true);
 assert.equal(broker.publish(ack,()=>false),false);assert.equal(broker.credentialFor(next),null);
 await assert.rejects(f.exchange('early',{owner:next,grant:receipts.target.nativeGrant}),/no exact live/);
 assert.equal(broker.publish(ack,()=>true),true);
 assert.deepEqual(broker.candidateReceipts(request),receipts);
 assert.equal(await f.exchange('private-broker',broker.credentialFor(next)),'echo:private-broker');
 assert.equal(f.connections,1);assert.equal(broker.credentialFor(old),null);
});

test('private receipt broker failure rollback pins original provider metadata and fresh old grant, never candidate grant',async t=>{
 const f=await fixture(t),{create}=require('../desktop/main-modules/tcp-hot-private-receipt'),grant=f.auth.claim(f.sessionId,old,f.origin);
 const broker=create({authority:f.auth,owner:old,nativeGrant:grant,resourceSnapshot:()=>({resourceEpoch:1,counts:{tcpSessions:1,tcpOperations:0,smbOperations:0,mcpServers:0,mcpClients:0,mcpRequests:0,aiRequests:0,other:0}})});
 const native=broker.sourceDispatch('prepare'),actual=f.auth.metadata({owner:old,nativeGrant:grant,leaseId:native.leaseId,operationEpoch:0});
 const target={schema:1,owner:old,leaseId:native.leaseId,state:{phase:'connected',connection:{sessionId:f.sessionId}},runtimeState:{sharedSessionIds:[f.sessionId]},nativeGrant:grant},provider={providerOwner:{...old,pluginId:'builtin.connectivity-center',version:'1.2.12'},targetOwner:old,leaseId:native.connectivity.leaseId,session:actual};
 assert.equal(broker.bindPreparation(target,provider),true);
 const descriptor={owner:next,previousOwner:old,ticket:'candidate',checkpoint:{owner:old,receipt:'cp'},connectionLeaseId:native.leaseId,connectivityLeaseId:native.connectivity.leaseId};
 assert.ok(broker.reserve(descriptor));const failed=broker.candidateReceipts({...descriptor,checkpointReceipt:'cp'});assert.ok(failed);
 assert.equal(broker.acknowledgeProvider(broker.expectedReady()),true);
 const rollback={...descriptor,owner:fresh,ticket:'rollback',rollbackOfTicket:'candidate'};
 assert.ok(broker.reserve(rollback));const receipt=broker.candidateReceipts({...rollback,checkpointReceipt:'cp'});
 assert.equal(receipt.foundation.rollbackOfTicket,'candidate');assert.deepEqual(receipt.foundation.session,actual);
 assert.notEqual(receipt.foundation.nativeGrant.token,failed.foundation.nativeGrant.token);
 assert.equal(broker.candidateReceipts({...descriptor,checkpointReceipt:'cp'}),null);
 const ack=broker.expectedReady();assert.equal(broker.acknowledgeProvider(ack),true);assert.equal(broker.publish(ack,()=>true),true);
 await assert.rejects(f.exchange('failed',{owner:next,grant:failed.target.nativeGrant}),/no exact live/);
 assert.equal(await f.exchange('fresh-old-receipt',broker.credentialFor(fresh)),'echo:fresh-old-receipt');assert.equal(f.connections,1);
});

test('production connected admission uses one exact native origin, real retained socket and fresh published owner for a second update',async t=>{
 const {create}=require('../desktop/main-modules/official-dkts-hot-connection');
 let connection;const f=await fixture(t,(owner,row)=>connection?.certify(owner,row)===true);
 const frame1={},frame2={},frame3={},wc={id:17,mainFrame:frame1,isDestroyed:()=>false},win={webContents:wc,isDestroyed:()=>false};
 let counts={tcpSessions:1,tcpOperations:0,smbOperations:0,mcpServers:0,mcpClients:0,mcpRequests:0,aiRequests:0,other:0};
 const native={nativeOrigin:w=>w===wc?f.origin:null,soleSessionId:o=>f.runtime.soleSessionId(o),hotAuthority:f.auth};
 connection=create({primary:()=>win,tcpRuntime:()=>native,resourceSnapshot:()=>({resourceEpoch:1,counts})});
 const owner={pluginId:'com.dkts.keithley-4200',ownerId:'17',projectId:'p',tabId:'t',activityId:'dkts-keithley-4200',sessionId:'s1',documentGeneration:'d1',version:'0.8.264'};
 const next={...owner,sessionId:'s2',documentGeneration:'d2',version:'0.8.265'},third={...next,sessionId:'s3',documentGeneration:'d3',version:'0.8.266'};
 let current=owner;const registry={currentOwner:()=>current,recover:()=>({record:{publicationId:'pub'}}),authorityAllows:(o,p)=>o.documentGeneration===current.documentGeneration&&p==='pub'};
 assert.equal(f.runtime.soleSessionId({}),null);assert.equal(f.runtime.soleSessionId(f.origin),f.sessionId);
 assert.equal(f.auth.claim(f.sessionId,owner,f.origin),null,'no standalone production native claim');
 counts={...counts,aiRequests:1};assert.equal(connection.preparePlan(win,owner),null);counts={...counts,aiRequests:0};
 const plan=connection.preparePlan(win,owner);assert.equal(plan.sessionId,f.sessionId);assert.equal(connection.bind(plan,owner,registry),true);
 const original=connection.credentialFor({sender:wc,senderFrame:frame1});assert.ok(original);assert.equal(connection.credentialFor({sender:wc,senderFrame:{}}),null);
 async function transfer(from,to,newFrame,ticket){
  const witness=connection.sourceDispatch('prepare'),hooks=connection.hooks(registry);assert.ok(witness);
  const target={schema:1,owner:from,leaseId:witness.leaseId,nativeGrant:witness.nativeGrant,state:{connection:{sessionId:f.sessionId}},runtimeState:{sharedSessionIds:[f.sessionId]}};
  const foundation={targetOwner:from,providerOwner:{...from,pluginId:'builtin.connectivity-center',version:'1.2.12',activityId:'connectivity'},leaseId:witness.connectivity.leaseId,session:{...f.opened,settings:{host:'127.0.0.1',port:f.opened.remotePort,localAddress:'127.0.0.1'},owner:from.pluginId}};
  assert.equal(hooks.bindLease({...{connectionAdoption:target,connectivityAdoption:foundation},connectionAdoption:{...target,nativeGrant:{...target.nativeGrant,token:'wrong'}}}),null);
  const leases=hooks.bindLease({connectionAdoption:target,connectivityAdoption:foundation});assert.ok(leases);
  const descriptor={owner:to,previousOwner:from,checkpoint:{owner:from,receipt:'receipt-'+ticket},ticket,...leases};
  const reserved=hooks.reserve(descriptor);assert.ok(reserved);
  const ready={provider:{pluginId:'builtin.connectivity-center',version:'1.2.12'},leaseId:leases.connectivityLeaseId,connectionLeaseId:leases.connectionLeaseId,sessionId:f.sessionId,ticket,checkpointReceipt:descriptor.checkpoint.receipt,owner:to};
  assert.equal(hooks.verifyReady(ready),true);assert.equal(hooks.acknowledgeProvider(ready),true);
  assert.equal(connection.credentialFor({sender:wc,senderFrame:wc.mainFrame}),null);
  wc.mainFrame=newFrame;current=to;
  assert.equal(hooks.publishProvider(ready,{...descriptor,publicationId:'pub'}),true);
 }
 await transfer(owner,next,frame2,'one');assert.equal(connection.credentialFor({sender:wc,senderFrame:frame1}),null);
 const live=connection.credentialFor({sender:wc,senderFrame:frame2});assert.ok(live);assert.notEqual(live.grant.token,original.grant.token);
 assert.equal(connection.preparePlan(win,{...next,tabId:'other'}),null);assert.equal(connection.preparePlan(win,{...next,projectId:'other'}),null);
 const second=connection.preparePlan(win,next);assert.deepEqual(second.seed,next);assert.equal(connection.bind(second,{...next,documentGeneration:'invented'},registry),false);
 assert.equal(connection.bind(second,next,registry),true);await transfer(next,third,frame3,'two');
 const latest=connection.credentialFor({sender:wc,senderFrame:frame3});assert.ok(latest);assert.notEqual(latest.grant.token,live.grant.token);
 assert.equal(f.connections,1);assert.equal(f.runtime.sessionCount(),1);assert.deepEqual(f.requests,[],'hot path must not emit TCP payloads');
 const thirdPlan=connection.preparePlan(win,third);assert.equal(connection.bind(thirdPlan,third,registry),true);
 assert.equal(connection.hooks(registry).abortOld(third),true,'unprepared native abort leaves exact live credential');
 assert.deepEqual(connection.credentialFor({sender:wc,senderFrame:frame3}),latest);
});

test('logical active source preflight never pauses native TCP or denies its next exchange; abort restores ordinary rights before local release',async t=>{
 const {EventEmitter}=require('node:events'),{create:makeTransport}=require('../desktop/main-modules/auxiliary-hot-owner-transport'),{create}=require('../desktop/main-modules/official-dkts-hot-connection');
 let connection;const f=await fixture(t,(owner,row)=>connection?.certify(owner,row)===true);
 const messages=[],wc=new EventEmitter(),win=new EventEmitter();wc.id=31;wc.mainFrame={url:'file:///test/src/index.html'};wc.isDestroyed=()=>false;wc.send=(_c,p)=>messages.push(p);win.webContents=wc;win.isDestroyed=()=>false;
 const counts={tcpSessions:1,tcpOperations:0,smbOperations:0,mcpServers:0,mcpClients:0,mcpRequests:0,aiRequests:0,other:0},native={nativeOrigin:()=>f.origin,soleSessionId:o=>f.runtime.soleSessionId(o),hotAuthority:f.auth};
 connection=create({primary:()=>win,tcpRuntime:()=>native,resourceSnapshot:()=>({resourceEpoch:1,counts})});
 const bootstrap={ownerWebContentsId:31,projectTabId:'t',project:{host:{projectId:'p'}},activityId:'dkts-keithley-4200',pluginWindow:{pluginId:'com.dkts.keithley-4200',version:'0.8.264'}};
 let holds=0;const transport=makeTransport({bootstrapFor:()=>bootstrap,isReady:()=>true,expectedUrl:wc.mainFrame.url,dispatchWitness:(_w,method)=>{holds++;return connection.sourceDispatch(method);}});
 const owner=transport.owner(win),registry={currentOwner:()=>owner,recover:()=>({record:{publicationId:'pub'}}),authorityAllows:(o,p)=>o.documentGeneration===owner.documentGeneration&&p==='pub'};
 const plan=connection.preparePlan(win,owner);assert.ok(plan);assert.equal(connection.bind(plan,owner,registry),true);
 const event={sender:wc,senderFrame:wc.mainFrame},reply=result=>{const q=messages.at(-1);return transport.reply(event,{requestId:q.requestId,method:q.method,owner:q.owner,result});};
 const pre=transport.call(win,'preflight');assert.equal(transport.reserved(win),false);assert.equal(transport.localPending(win),true);assert.equal(messages.at(-1).witness,null);assert.equal(holds,0);
 // Emulates the next exchange of a logically active acquisition between
 // native requests; no production instrument or output command exists here.
 const activeExchange=f.exchange('delayed',connection.credentialFor(event));
 assert.equal(reply({ready:false,reason:'RUNTIME_BUSY'}),true);assert.equal((await pre).ready,false);
 assert.equal(await activeExchange,'echo:delayed');assert.equal(holds,0);assert.equal(transport.reserved(win),false);assert.equal(transport.localPending(win),false);
 const pre2=transport.call(win,'preflight');assert.equal(reply({ready:true,owner,preflightId:'pre-2'}),true);assert.equal((await pre2).preflightId,'pre-2');assert.equal(holds,0);
 assert.equal(await transport.call(win,'prepare',{preflightId:'wrong'}),null);assert.equal(transport.reserved(win),false);
 const prep=transport.call(win,'prepare',{preflightId:'pre-2'});assert.equal(transport.reserved(win),true);assert.equal(holds,1);
 const firstWitness=messages.at(-1).witness;assert.equal(firstWitness.allowRelease,false);
 assert.equal(reply({ready:true,owner,leaseId:'full-lease'}),true);assert.equal((await prep).ready,true);
 assert.equal(await transport.call(win,'release',{leaseId:'full-lease'}),null,'local release while native held forbidden');
 const hooks=connection.hooks(registry);assert.equal(hooks.abortOld(owner),true);
 assert.equal(transport.restoreOrdinary(win,{owner,preflightId:'pre-2',leaseId:'full-lease'}),true);assert.equal(transport.reserved(win),false);
 assert.ok(connection.credentialFor(event),'native credential restored before local release');
 const release=transport.call(win,'release',{leaseId:'full-lease'});assert.equal(holds,2);assert.equal(messages.at(-1).witness.allowRelease,true);
 assert.deepEqual(messages.at(-1).witness.nativeGrant,firstWitness.nativeGrant);
 assert.equal(reply({state:'released'}),true);assert.equal((await release).state,'released');assert.equal(transport.localPending(win),false);
 assert.equal(await f.exchange('after',connection.credentialFor(event)),'echo:after');assert.equal(f.connections,1);assert.deepEqual(f.requests,['delayed','after']);
});
