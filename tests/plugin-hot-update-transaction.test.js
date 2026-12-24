'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {create}=require('../src/core/plugins/kernel/modules/hot-update-transaction');
function fixture(){
 const old={manifest:{id:'x',version:'1'},scriptBase:'old'},next={manifest:{id:'x',version:'2'},scriptBase:'candidate'};
 let current=old,published=old,active=false,locked=false,fail=false,lost=false,unknown=false,trace=[];
 const coordinator=create({inspect:id=>current&&({id,package:current,manifest:current.manifest,active}),eligible:row=>!row.active,
 lock:()=>{if(locked)return null;locked=true;return()=>locked=false;},
 begin:async args=>{trace.push(['begin',args]);return {ticket:'t',package:next}},
 finish:async args=>{trace.push(['finish',args]);published=args.keep?next:old;if(lost&&args.keep)throw Error('lost native response');return true},
 published:async()=>{if(unknown)throw Error('native unavailable');return published},
 remove:()=>{trace.push(['remove']);current=null},load:async pkg=>{trace.push(['load',pkg]);if(fail&&pkg===next)throw Error('candidate error');current=pkg},changed:()=>{}});
 coordinator.stage('x','2');
 return {coordinator,old,next,trace,get current(){return current},get locked(){return locked},setActive:v=>active=v,setFail:v=>fail=v,setLost:v=>lost=v,setUnknown:v=>unknown=v};
}
test('unsupported ownership never begins a native trial or stops acquisition',async()=>{
 const f=fixture();f.setActive(true);
 assert.equal((await f.coordinator.apply('x')).hotUpdateState,'deferred-unsupported');
 assert.deepEqual(f.trace,[]);assert.equal(f.current,f.old);
});
test('candidate registration failure aborts native selection before restoring prior definition',async()=>{
 const f=fixture();f.setFail(true);
 assert.equal((await f.coordinator.apply('x')).hotUpdateState,'rollback');
 assert.equal(f.current,f.old);assert.equal(f.locked,false);
 assert.ok(f.trace.findIndex(x=>x[0]==='finish'&&x[1].keep===false)<f.trace.findIndex(x=>x[0]==='load'&&x[1]===f.old));
});
test('candidate registration precedes native compare and swap',async()=>{
 const f=fixture();
 assert.equal((await f.coordinator.apply('x')).hotUpdateState,'applied');
 assert.equal(f.current,f.next);assert.equal(f.locked,false);
 assert.deepEqual(f.trace[0][1],{id:'x',version:'2',expectedScriptBase:'old'});
 assert.ok(f.trace.findIndex(x=>x[0]==='load'&&x[1]===f.next)<f.trace.findIndex(x=>x[0]==='finish'&&x[1].keep===true));
 assert.deepEqual(f.coordinator.state('x'),{});
});
test('lost successful native commit response does not restore stale runtime',async()=>{
 const f=fixture();f.setLost(true);
 assert.equal((await f.coordinator.apply('x')).hotUpdateState,'applied');
 assert.equal(f.current,f.next);assert.equal(f.locked,false);
 assert.ok(!f.trace.some(x=>x[0]==='finish'&&x[1].keep===false));
});
test('unknown native ownership keeps runtime inhibited instead of guessing',async()=>{
 const f=fixture();f.setLost(true);f.setUnknown(true);
 await assert.rejects(f.coordinator.apply('x'),/回滚失败/);
 assert.equal(f.locked,true);assert.equal(f.coordinator.state('x').hotUpdateState,'rollback-failed');
 assert.ok(!f.trace.some(x=>x[0]==='finish'&&x[1].keep===false));
});
