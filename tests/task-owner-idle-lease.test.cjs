'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.resolve(__dirname,'../src/core/execution/task-runtime.js'),'utf8');
function runtime(){
 class FakeWorker{
   static instances=[];
   constructor(){FakeWorker.instances.push(this);}
   postMessage(msg){this.message=msg;}
   terminate(){this.terminated=true;}
   finish(result){this.onmessage?.({data:{type:'result',result}});}
 }
 const context={console,document:{documentElement:{dataset:{dkdsHost:'mobile'}}},navigator:{hardwareConcurrency:8,deviceMemory:8},Worker:FakeWorker,URL,Blob,setTimeout,clearTimeout,Promise};
 context.globalThis=context;vm.createContext(context);vm.runInContext(source,context);
 return {tasks:context.DKDSTasks,workers:FakeWorker.instances};
}
const definitions=[{id:'work',entry:'work.js',source:'self.DKDSTaskDefinition={run:async input=>input};'}];
test('idle admission is exact-owner, refuses both running and queued work',async()=>{
 const {tasks,workers}=runtime();
 const a=tasks.createScope('plugin.a',definitions),b=tasks.createScope('plugin.b',definitions);
 const first=a.submit('work',1,{key:'first'}),second=a.submit('work',2,{key:'second'});
 assert.equal(first.state,'running');assert.equal(second.state,'queued');
 assert.equal(a.holdIdleForUpdate(),null);
 const bLease=b.holdIdleForUpdate();assert.equal(bLease.verify(),true);
 assert.throws(()=>b.submit('work',3),/admission is held/);
 assert.equal(a.cancelAll('test-cancel'),2);
 await Promise.allSettled([first.promise,second.promise]);
 assert.equal(bLease.verify(),true);
 assert.equal(bLease.release(),true);
 const lease=a.holdIdleForUpdate();assert.equal(lease.verify(),true);
 assert.equal(a.holdIdleForUpdate(),null);
 assert.equal(lease.release(),true);
 a.dispose();b.dispose();
});
test('the publishing turn is not idle even after the worker row has been removed',async()=>{
 const {tasks,workers}=runtime();
 const scope=tasks.createScope('plugin.a',definitions);
 let published=0;
 const job=scope.submit('work',1,{publish(result){
   assert.equal(scope.snapshot().queued,0);assert.equal(scope.snapshot().running,0);
   assert.equal(scope.holdIdleForUpdate(),null);published=result;
 }});
 workers[0].finish(5);
 assert.equal(await job.promise,5);assert.equal(published,5);
 const lease=scope.holdIdleForUpdate();assert.equal(lease.verify(),true);lease.release();scope.dispose();
});
test('a lease blocks submission and replacement without cancelling; release restores the same generation',async()=>{
 const {tasks,workers}=runtime(),scope=tasks.createScope('plugin.a',definitions);
 const lease=scope.holdIdleForUpdate();
 assert.equal(typeof tasks.holdIdleForUpdate,'undefined');
 assert.throws(()=>scope.submit('work',1),/admission is held/);
 assert.throws(()=>tasks.submit('plugin.a','work',1),/admission is held/);
 assert.throws(()=>tasks.createScope('plugin.a',definitions),/admission is held/);
 assert.equal(workers.length,0);assert.equal(lease.verify(),true);
 assert.equal(lease.release(),true);assert.equal(lease.release(),false);assert.equal(lease.verify(),false);
 const job=scope.submit('work',1);workers[0].finish(2);assert.equal(await job.promise,2);scope.dispose();
});
test('retired scope, disposer and old lease cannot affect replacement generation',async()=>{
 const {tasks,workers}=runtime();
 const old=tasks.createScope('plugin.a',definitions),lease=old.holdIdleForUpdate();
 assert.equal(old.dispose(),true);assert.equal(lease.verify(),false);assert.equal(lease.release(),false);
 const next=tasks.createScope('plugin.a',definitions);
 const job=next.submit('work',3);
 assert.throws(()=>old.submit('work',0),/scope is retired/);assert.throws(()=>old.snapshot(),/scope is retired/);
 assert.equal(old.cancelAll(),0);assert.equal(old.dispose(),false);assert.equal(old.holdIdleForUpdate(),null);
 assert.equal(job.state,'running');assert.equal(workers[0].terminated,undefined);
 workers[0].finish(4);assert.equal(await job.promise,4);
 const nextLease=next.holdIdleForUpdate();assert.equal(nextLease.verify(),true);assert.equal(lease.release(),false);assert.equal(nextLease.verify(),true);next.dispose();
});
