'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once,EventEmitter}=require('node:events');
const {create}=require('../desktop/main-modules/paired-helper-lifecycle');
async function fixture(source){
 const child=spawn(process.execPath,['-e',source],{stdio:['pipe','pipe','ignore'],windowsHide:true});
 await once(child.stdout,'data');
 return child;
}
test('actual direct child retires on EOF, drain token prevents relaunch until failed update releases',async()=>{
 const owner=create({graceMs:700,killMs:700});
 const child=await fixture("process.stdout.write('ready'); process.stdin.resume(); process.stdin.on('end',()=>process.exit(0));");
 let retired=0;assert.equal(owner.attach(child,()=>retired++),true);
 const [a,b]=await Promise.all([owner.beginDrain(),owner.beginDrain()]);
 assert.deepEqual(a,b);assert.equal(a.drained,true);assert.equal(child.exitCode,0);assert.equal(retired,1);
 assert.equal(owner.canLaunch(),false);assert.equal(owner.finishFailedUpdate(a.token+1),false);
 assert.equal(owner.finishFailedUpdate(a.token),true);assert.equal(owner.canLaunch(),true);
});
test('actual direct child ignoring EOF is terminated and actual exit precedes drain result',async()=>{
 const owner=create({graceMs:40,killMs:1600});
 const child=await fixture("process.stdout.write('ready'); process.stdin.resume(); setInterval(()=>{},1000);");
 assert.equal(owner.attach(child,()=>{}),true);
 const result=await owner.beginDrain();
 assert.equal(result.drained,true);assert.ok(child.exitCode!==null||child.signalCode!==null);
 assert.equal(owner.canLaunch(),false);
});
test('error or kill acknowledgment without actual child exit cannot release installer/relaunch',async()=>{
 const child=new EventEmitter();child.pid=123;child.exitCode=null;child.signalCode=null;child.stdin={end(){},on(){}};
 let killed=0;child.kill=()=>{killed++;child.emit('error',Error('synthetic kill denied'));return true;};
 const owner=create({graceMs:10,killMs:10});
 assert.equal(owner.attach(child,()=>{}),true);
 const denied=await owner.beginDrain();assert.equal(denied.drained,false);assert.equal(killed,1);
 assert.equal(owner.finishFailedUpdate(denied.token),false);assert.equal(owner.retryDrain(),false);assert.equal(owner.canLaunch(),false);
 child.exitCode=0;child.emit('exit',0);assert.equal(owner.retryDrain(),true);
 const next=await owner.beginDrain();assert.equal(next.drained,true);assert.notEqual(next.token,denied.token);
 assert.equal(owner.finishFailedUpdate(next.token),true);assert.equal(owner.canLaunch(),true);
});
test('spontaneous exact child exit releases slot, no unrelated object accepted',async()=>{
 const owner=create({graceMs:100,killMs:100});
 assert.equal(owner.attach({},()=>{}),false);
 const child=await fixture("process.stdout.write('ready'); setTimeout(()=>process.exit(0),30);"); 
 const done=once(child,'exit');assert.equal(owner.attach(child,()=>{}),true);
 await done;assert.equal(owner.canLaunch(),true);
});
