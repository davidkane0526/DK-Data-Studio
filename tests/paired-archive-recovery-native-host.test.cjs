'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const moduleHost=require('../src/app/modules/paired-routine-native-host');
const paired=require('../src/app/modules/paired-routine-control');
const ID='com.dkts.keithley-4200',version='0.8.290';
const identity={pluginId:ID,version,digest:'11'.repeat(32),documentToken:'22'.repeat(32),ownerToken:'33'.repeat(32)};
const runId='dkts-routine-paired-'+'44'.repeat(16),challenge='55'.repeat(16);
const event=(extra={})=>({kind:'verify-original-archive',identity,runId,challenge,...extra});
const proof={schema:1,runId,projectId:'original-project',rows:3,state:'completed',shutdown:'commands-sent',artifactCount:1,proofDigest:'66'.repeat(32)};
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
async function until(f){for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,1))}assert.fail('expected bounded local callback')}
function platform({feature=true,label='main',href='http://tauri.localhost/src/index.html',begin=true}={}){
 const calls=[],listeners=new Map(),cleanup=[];let current=true,allow=begin;
 const win={location:{href},__DKDSPairedRoutineMountEnabled:feature,__TAURI__:{window:{getCurrentWindow:()=>({label})},core:{
  invoke:async(name,data)=>{calls.push({name,data:JSON.parse(JSON.stringify(data))});return data.request.action==='begin'?allow:true;}
 }},addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn)},
 removeEventListener(name,fn){listeners.get(name)?.delete(fn)}};
 const host=moduleHost.create(win),bindings=paired.bindings(host,{isMain:()=>true,appWritable:()=>current});
 const definition={manifest:{id:ID,version}};
 const sdk=bindings.pairedArchiveRecoveryFor?.(definition,()=>current,fn=>cleanup.push(fn),'actual-signed-source-fixture');
 return {win,host,bindings,sdk,calls,cleanup,setCurrent:x=>{current=x},setBegin:x=>{allow=x},change(){for(const f of listeners.get('dkds:project-changed')||[])f()},emit:e=>win.__DKDSPairedRoutineScopeAccept?.(e)};
}
test('local-only archive binding starts no IPC, read, or live run bridge on mount',async()=>{
 for(const opts of [{feature:false},{label:'child'},{href:'https://example.invalid/src/index.html'}]){
  const f=platform(opts);assert.equal(f.sdk,undefined);assert.equal(f.calls.length,0);
 }
 const f=platform();let called=0;
 const mount=await f.sdk.bind(()=>{called++;return proof;});
 assert.ok(mount);assert.equal(called,0);assert.deepEqual(f.calls,[]);
 assert.equal(await f.sdk.bind(()=>proof),null,'one private binding only');
 const invalid=[event({extra:'bad'}),event({runId:'arbitrary'}),event({runId:'dkts-routine-paired-'+'0'.repeat(32)}),event({challenge:'0'.repeat(32)}),event({identity:{...identity,version:'0.8.289'}})];
 for(const e of invalid)f.emit(e);
 assert.equal(called,0);assert.equal(f.calls.length,0);
 await mount.dispose();assert.equal(f.emit(event()),false);assert.equal(called,0);
});
test('actual sealed event verifies once using only fixed begin and complete, no routine mailbox',async()=>{
 const f=platform();let invoked=0,started=0;
 const live=f.bindings.pairedRoutineControlFor({manifest:{id:ID,version}},()=>true,()=>{},'live-source');
 const liveMount=await live.bind(()=>{started++;throw Error('archive may not open execution bridge')});
 const archive=await f.sdk.bind(request=>{
  assert(Object.isFrozen(request));assert.deepEqual(Object.keys(request).sort(),['runId','signal']);
  assert.equal(request.runId,runId);assert(request.signal instanceof AbortSignal);assert(!request.signal.aborted);
  invoked++;return proof;
 });
 assert.equal(f.emit(event()),true);
 await until(()=>f.calls.length===2);
 assert.equal(invoked,1);assert.equal(started,0);
 assert.deepEqual(f.calls.map(x=>x.name),['paired_archive_recovery_mailbox','paired_archive_recovery_mailbox']);
 assert.deepEqual(f.calls.map(x=>x.data.request.action),['begin','complete']);
 assert.deepEqual(f.calls[1].data.request,{identity,challenge,action:'complete',proof});
 f.emit(event());await new Promise(r=>setTimeout(r,10));assert.equal(invoked,1);assert.equal(f.calls.length,2);
 await archive.dispose();await liveMount.dispose();
});
test('native begin refusal cannot start actual local raw verification',async()=>{
 const f=platform({begin:false});let count=0;const mount=await f.sdk.bind(()=>{count++;return proof;});
 f.emit(event());await until(()=>f.calls.length===1);
 await new Promise(r=>setTimeout(r,10));assert.equal(count,0);assert.equal(f.calls.length,1);
 await mount.dispose();
});
test('explicit exact cancel and owner ABA abort pending read, late success cannot become proof',async()=>{
 for(const reason of ['cancel','owner']){
  const f=platform(),hold=deferred();let signal;
  const mount=await f.sdk.bind(request=>{signal=request.signal;return hold.promise});
  f.emit(event());await until(()=>!!signal);
  f.emit(event({kind:'cancel-original-archive',challenge:'77'.repeat(16)}));assert.equal(signal.aborted,false);
  if(reason==='owner')f.change();else f.emit(event({kind:'cancel-original-archive'}));
  await until(()=>f.calls.length===2);assert.equal(signal.aborted,true);assert.equal(f.calls[1].data.request.proof,null);
  hold.resolve(proof);await new Promise(r=>setTimeout(r,10));assert.equal(f.calls.length,2,'late proof must not be submitted after abort');
  await mount.dispose();
 }
});
test('signed verifier explicit refusal or exception carries no private error',async()=>{
 for(const verify of [()=>null,()=>{throw Error('DO NOT LEAK PRIVATE FILES')} ]){
  const f=platform(),mount=await f.sdk.bind(verify);
  f.emit(event());await until(()=>f.calls.length===2);
  assert.equal(f.calls[1].data.request.proof,null);
  assert(!JSON.stringify(f.calls).includes('DO NOT LEAK'));await mount.dispose();
 }
});
test('staged/unmounted source cannot verify and disposal aborts running read-only callback',async()=>{
 const f=platform();let count=0;
 f.setCurrent(false);assert.equal(await f.sdk.bind(()=>{count++;return proof}),null);
 assert.equal(f.calls.length,0);assert.equal(count,0);
 const g=platform(),hold=deferred();let signal;
 const mount=await g.sdk.bind(req=>{signal=req.signal;return hold.promise});
 g.emit(event());await until(()=>!!signal);
 await mount.dispose();assert(signal.aborted);assert.equal(g.calls[1].data.request.proof,null);
 hold.resolve(proof);assert.equal(g.emit(event({challenge:'88'.repeat(16)})),false);
});
