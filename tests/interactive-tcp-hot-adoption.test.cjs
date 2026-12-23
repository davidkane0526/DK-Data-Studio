'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createInteractiveTcp}=require('../src/plugins/connectivity-center/interactive-tcp.js');
const target=(g='a',version='1.0.0')=>({pluginId:'com.dkts.keithley-4200',ownerId:'main-owner',projectId:'project',tabId:'tab',activityId:'4200',sessionId:'session-'+g,documentGeneration:g.repeat(48),version});
const provider=o=>({...o,pluginId:'builtin.connectivity-center',version:'1.2.12'});
const settings={host:'127.0.0.1',port:1};
function fake(){
 const calls=[];let resolveExchange=null;
 return {calls,tcp:{async open(payload){calls.push(['open',payload]);return {sessionId:'socket-1',remoteAddress:'127.0.0.1',remotePort:1};},
   exchange(payload){calls.push(['exchange',payload]);if(resolveExchange)return Promise.resolve({base64:'same'});return new Promise(resolve=>{resolveExchange=resolve;});},
   async close(payload){calls.push(['close',payload]);return true;}},complete(){resolveExchange?.({base64:'same'});}};
}
function oldTransport(o){let release=false,retire=false;return {native:{readOwner:()=>({providerOwner:provider(o),targetOwner:o}),nonce:()=> 'lease-1',canRelease:()=>release,canRetire:()=>retire},allowRelease(){release=true;},allowRetire(){retire=true;}};}
function candidateTransport(desc){let published=false;return {native:{staged:true,readCandidate:()=>desc,isPublished:()=>published},allowPublish(){published=true;},revoke(){published=false;}};}
function descriptor(previousOwner,owner,witness,extra={}){return {ticket:'candidate-ticket',leaseId:witness.leaseId,checkpointReceipt:'receipt',previousOwner,owner,session:witness.session,...extra};}
async function seed(transport,owner,backend){const facade=createInteractiveTcp(backend.tcp,()=>{},transport.native);await facade.open(settings,owner.pluginId);return facade;}
test('ordinary interactive clients remain unchanged, no experimental authority',async()=>{
 const back=fake(),facade=createInteractiveTcp(back.tcp,()=>{});
 assert.equal(facade.prepareHotUpdate,undefined);
 await facade.open(settings);assert.equal(facade.claim({sessionId:'socket-1',owner:'legacy'}).owner,'legacy');
 assert.equal(facade.release({sessionId:'socket-1',owner:'legacy'}),true);
 assert.equal(await facade.dispose(),true);assert.deepEqual(back.calls.map(x=>x[0]),['open','close']);
});
test('active transfer defers, exact idle local lease inhibits every operation and unload never closes socket',async()=>{
 const o=target(),t=oldTransport(o),back=fake(),facade=await seed(t,o,back);
 const pending=facade.exchange({sessionId:'socket-1',owner:o.pluginId});assert.equal(facade.prepareHotUpdate(provider(o)).ready,false);
 back.complete();await pending;
 const lease=facade.prepareHotUpdate(provider(o));assert.equal(lease.ready,true);
 const request={providerOwner:provider(o),leaseId:lease.leaseId};
 const witness=facade.checkpointHotUpdate(request);assert.equal(witness.session.sessionId,'socket-1');
 assert.throws(()=>facade.checkpointHotUpdate({...request,providerOwner:{...provider(o),projectId:'other'}}),/stale/);
 await assert.rejects(facade.open(settings,o.pluginId),/held/);await assert.rejects(facade.exchange({sessionId:'socket-1',owner:o.pluginId}),/held/);
 await assert.rejects(facade.close({sessionId:'socket-1',owner:o.pluginId,force:true}),/held/);
 assert.throws(()=>facade.claim({sessionId:'socket-1',owner:o.pluginId}),/held/);assert.throws(()=>facade.release({sessionId:'socket-1',owner:o.pluginId}),/held/);
 assert.equal(await facade.dispose(),false);assert.equal(lease.release(),false);t.allowRelease();assert.equal(lease.release(),true);
 assert.equal(await facade.dispose(),true);assert.deepEqual(back.calls.map(x=>x[0]),['open','exchange','close']);
});
test('successor facade restores exact same native session metadata; only actual native published ACK enables it',async()=>{
 const old=target(),newOwner=target('b','1.1.0'),t=oldTransport(old),back=fake(),facade=await seed(t,old,back);
 const lease=facade.prepareHotUpdate(provider(old)),request={providerOwner:provider(old),leaseId:lease.leaseId},witness=facade.checkpointHotUpdate(request);
 const desc=descriptor(old,newOwner,witness),next=candidateTransport(desc),staged=createInteractiveTcp(back.tcp,()=>{},next.native);
 assert.equal(staged.restoreHotUpdate({...desc,ticket:'wrong'}),false);assert.equal(staged.restoreHotUpdate(desc),true);
 assert.equal(staged.current().sessionId,witness.session.sessionId);await assert.rejects(staged.exchange({sessionId:'socket-1',owner:old.pluginId}),/staged/);
 assert.equal(await staged.dispose(),false);assert.equal(staged.acknowledgeHotUpdate(desc),true);
 assert.equal(staged.publishHotUpdate(desc),false);next.allowPublish();assert.equal(staged.publishHotUpdate(desc),true);
 assert.equal(staged.publishHotUpdate(desc),true);t.allowRetire();assert.equal(facade.retireHotUpdate(request),true);
 assert.equal(await facade.dispose(),false);
 const exchange=staged.exchange({sessionId:'socket-1',owner:old.pluginId});back.complete();await exchange;
 next.revoke();await assert.rejects(staged.exchange({sessionId:'socket-1',owner:old.pluginId}),/retired/);
 assert.equal(await staged.dispose(),false);assert.deepEqual(back.calls.map(x=>x[0]),['open','exchange']);
});
test('failed staged candidate abandons local facade only; fresh rollback old-version facade receives same socket after ACK',async()=>{
 const old=target(),failed=target('b','1.1.0'),restored=target('c','1.0.0'),t=oldTransport(old),back=fake(),facade=await seed(t,old,back);
 const lease=facade.prepareHotUpdate(provider(old)),witness=facade.checkpointHotUpdate({providerOwner:provider(old),leaseId:lease.leaseId});
 const desc=descriptor(old,failed,witness),c=candidateTransport(desc),staged=createInteractiveTcp(back.tcp,()=>{},c.native);
 assert.equal(staged.restoreHotUpdate(desc),true);assert.equal(staged.acknowledgeHotUpdate(desc),true);
 assert.equal(staged.rollbackHotUpdate({...desc,ticket:'wrong'}),false);assert.equal(staged.rollbackHotUpdate(desc),true);assert.equal(staged.current(),null);assert.equal(await staged.dispose(),false);
 const rollback=descriptor(old,restored,witness,{ticket:'rollback-ticket',rollbackOfTicket:desc.ticket}),r=candidateTransport(rollback),oldVersion=createInteractiveTcp(back.tcp,()=>{},r.native);
 assert.equal(oldVersion.restoreHotUpdate(rollback),true);assert.equal(oldVersion.acknowledgeHotUpdate(rollback),true);assert.equal(oldVersion.publishHotUpdate(rollback),false);
 r.allowPublish();assert.equal(oldVersion.publishHotUpdate(rollback),true);assert.equal(oldVersion.current().sessionId,'socket-1');
 assert.equal(await oldVersion.close({sessionId:'socket-1',owner:old.pluginId}),true);assert.deepEqual(back.calls.map(x=>x[0]),['open','close']);
});
