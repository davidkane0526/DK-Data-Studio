'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../desktop/main-modules/native-helper-update-drain');
const {createShutdownRuntime}=require('../desktop/main-modules/shutdown-runtime');
function helper(token,drained=true){const calls=[];return {calls,beginUpdateDrain:async()=>{calls.push('begin');return {token,drained};},failedUpdate:async v=>{calls.push(['failed',v]);return v===token;}};}
test('both fixed child drains must succeed and only exact combined token reopens both',async()=>{
 const paired=helper(11),smb=helper(22),c=create({paired:()=>paired,smb:()=>smb});
 const first=c.begin();assert.deepEqual(await c.begin(),{drained:false,token:0});
 const result=await first;assert.equal(result.drained,true);
 assert.equal(await c.failed(result.token+1),false);assert.equal(await c.failed(result.token),true);assert.equal(await c.failed(result.token),false);
 assert.deepEqual(paired.calls,['begin',['failed',11]]);assert.deepEqual(smb.calls,['begin',['failed',22]]);
});
test('partial drain releases only successful sibling and never grants installer admission',async()=>{
 const paired=helper(11),smb=helper(22,false),c=create({paired:()=>paired,smb:()=>smb});
 const result=await c.begin();assert.equal(result.drained,false);assert.equal(await c.failed(result.token),false);
 assert.deepEqual(paired.calls,['begin',['failed',11]]);assert.deepEqual(smb.calls,['begin']);
});
test('replacement reservation persists while exact failure callbacks settle',async()=>{
 const paired=helper(1),smb=helper(2);let finish;
 smb.failedUpdate=()=>new Promise(resolve=>{finish=resolve;});
 const c=create({paired:()=>paired,smb:()=>smb}),drain=await c.begin(),done=c.failed(drain.token);
 await new Promise(resolve=>setImmediate(resolve));assert.equal(typeof finish,'function');assert.deepEqual(await c.begin(),{drained:false,token:0});
 assert.equal(await c.failed(drain.token),false);finish(true);assert.equal(await done,true);
 assert.equal((await c.begin()).drained,true);
});
test('shutdown starts separate owned SMB native, paired, and legacy session drains without replacing any of them',async()=>{
 const calls=[];let finish;
 const runtime=createShutdownRuntime({app:{exit:()=>calls.push('exit')},prepareToQuit:()=>true,stopPairedNative:()=>calls.push('paired'),
   stopSmbNative:()=>{calls.push('native-smb');return new Promise(resolve=>{finish=resolve;});},shutdownSmbSessions:()=>calls.push('legacy-smb')});
 const pending=runtime.requestQuit('synthetic');
 for(let i=0;i<30&&!finish;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.ok(calls.includes('paired')&&calls.includes('native-smb')&&calls.includes('legacy-smb'));assert.ok(!calls.includes('exit'));finish();
 await pending;await new Promise(resolve=>setImmediate(resolve));assert.ok(calls.includes('exit'));
});
