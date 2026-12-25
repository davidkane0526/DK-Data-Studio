'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PassThrough}=require('node:stream');
const {openParentChannel}=require('../desktop/main-modules/paired-project-parent-channel');
const scope=Object.freeze({projectId:'project',tabId:'tab-a',mount:8});
const key=Array(32).fill(7),HEADER={id:'iv',name:'Sampling',classification:'dkts-committed',lifetime:1,revision:2,rowCount:1,omittedColumnCount:0,columns:[{id:'v',name:'Voltage',unit:'V'}]};
const INDEX={projectId:'project',revision:2,total:1,offset:0,nextOffset:null,omittedTableCount:0,legacyTableCount:0,tables:[HEADER]};
const FLOWS={projectId:'project',revision:2,total:1,offset:0,omitted:0,nextOffset:null,rows:[{workflowId:'flow',workflowName:'Test flow',test:{id:'test',name:'Sweep',testType:'dc'}}]};
const ROWS={artifactId:'iv',revision:2,start:0,values:[[-3.5]]};
const attest={kind:'attest'},index={kind:'index',offset:0,revision:null},flows={kind:'workflows',offset:0,revision:null};
const rows={kind:'rows',artifact_id:'iv',lifetime:1,revision:2,start:0,limit:1};
const request=(sequence,operation,more={})=>({lease:key,sequence,scope,operation,...more});
function frame(raw){
 const body=Buffer.isBuffer(raw)?raw:Buffer.from(typeof raw==='string'?raw:JSON.stringify(raw),'utf8');
 const n=Buffer.alloc(4);n.writeUInt32BE(body.length);return Buffer.concat([n,body]);
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,ms=1500){const end=Date.now()+ms;do{if(fn())return;await sleep(5);}while(Date.now()<end);throw Error('parent fixture timed out');}
function harness(opts={}){
 const reader=new PassThrough(),writer=new PassThrough(),replies=[],calls=[];
 let alive=true,child=true,attestAllowed=true,buffer=Buffer.alloc(0),readOverride=null;
 const owner={
  scope,live:()=>alive,attest:async()=>{calls.push('attest');return attestAllowed;},
  readPaired:async op=>{
   calls.push(op);
   if(readOverride)return readOverride(op);
   if(op.kind==='index')return {status:200,payload:INDEX};
   if(op.kind==='workflows')return {status:200,payload:FLOWS};
   if(op.kind==='rows'&&op.range.revision===2)return {status:200,header:HEADER,payload:ROWS};
   if(op.kind==='rows')return {status:409};
   throw Error('unexpected');
  }
 };
 writer.on('data',part=>{
  buffer=Buffer.concat([buffer,part]);
  while(buffer.length>=4&&buffer.length>=4+buffer.readUInt32BE(0)){
   const n=buffer.readUInt32BE(0);replies.push(JSON.parse(buffer.subarray(4,n+4)));buffer=buffer.subarray(4+n);
  }
 });
 const channel=openParentChannel({owner,reader,writer,childCurrent:()=>child,expiresAt:performance.now()+(opts.expiry??10000)});
 return {reader,writer,replies,calls,channel,owner,
  setChild:v=>{child=v;},setAlive:v=>{alive=v;},setAttest:v=>{attestAllowed=v;},setRead:fn=>{readOverride=fn;},
  send(v){reader.write(frame(v));},
  async expect(n){await until(()=>replies.length===n);return replies[n-1];},
  async ended(){await Promise.race([channel.done,sleep(2000).then(()=>{throw Error('channel did not retire');})]);assert.equal(channel.isOpen(),false);}
 };
}
test('fixed Rust parent request/reply schema, exact scope, split frame, typed current data and revision unavailable',async()=>{
 const f=harness();const one=frame(request(1,attest));
 f.reader.write(one.subarray(0,2));f.reader.write(one.subarray(2,17));f.reader.write(one.subarray(17));
 assert.deepEqual(await f.expect(1),{lease:key,sequence:1,scope,result:{kind:'attested'}});
 f.send(request(2,index));assert.deepEqual((await f.expect(2)).result,{kind:'index',payload:INDEX});
 f.send(request(3,flows));assert.deepEqual((await f.expect(3)).result,{kind:'workflows',payload:FLOWS});
 f.send(request(4,rows));assert.deepEqual((await f.expect(4)).result,{kind:'rows',header:HEADER,payload:ROWS});
 f.send(request(5,{...rows,revision:3}));assert.deepEqual((await f.expect(5)).result,{kind:'unavailable'});
 assert.equal(f.channel.isOpen(),true);
 assert.deepEqual(f.calls.filter(v=>typeof v==='object').map(v=>v.kind),['index','workflows','rows','rows']);
 f.reader.end();await f.ended();
});
test('mismatched mount/project/tab/nonce/sequence or arbitrary operation cannot read any owner data',async()=>{
 for(const bad of [
  request(2,index,{scope:{...scope,mount:9}}),
  request(2,index,{scope:{...scope,projectId:'other'}}),
  request(2,index,{scope:{...scope,tabId:'other'}}),
  request(2,index,{lease:Array(32).fill(8)}),
  request(3,index),
  request(2,{kind:'shell',command:'cmd'}),
  request(2,{...index,url:'http://else'}),
  request(2,{...flows,path:'private'}),
  request(2,{kind:'rows',artifact_id:'iv',revision:2,start:0,limit:1}),
  request(2,{...rows,limit:101}),
  request(2,{...rows,lifetime:3}),
 ]){
  const f=harness();f.send(request(1,attest));await f.expect(1);
  f.send(bad);await f.ended();
  assert.equal(f.replies.length,1);assert.equal(f.calls.filter(v=>typeof v==='object').length,0);
 }
});
test('oversized, malformed UTF8, duplicate field and pipelined frame close before owner call',async()=>{
 const duplicate=JSON.stringify(request(1,index)).replace('"sequence":1','"sequence":1,"sequence":1');
 const big=Buffer.alloc(4);big.writeUInt32BE(2049);
 for(const bytes of [big,frame(Buffer.from([0xc3,0x28])),frame(duplicate),Buffer.concat([frame(request(1,attest)),frame(request(2,index))])]){
  const f=harness();f.reader.write(bytes);await f.ended();assert.equal(f.replies.length,0);assert.equal(f.calls.length,0);
 }
});
test('revoked native owner or child identity retires pending and idle access without releasing bytes',async()=>{
 for(const mode of ['child','owner','attest','explicit']){
  const f=harness();f.send(request(1,attest));await f.expect(1);
  let finish;f.setRead(()=>new Promise(resolve=>{finish=resolve;}));
  f.send(request(2,index));await until(()=>typeof finish==='function');
  if(mode==='child')f.setChild(false);
  else if(mode==='owner')f.setAlive(false);
  else if(mode==='attest')f.setAttest(false);
  else f.channel.close();
  finish({status:200,payload:INDEX});
  await f.ended();assert.equal(f.replies.length,1);
 }
 const idle=harness();idle.send(request(1,attest));await idle.expect(1);
 idle.setChild(false);await idle.ended();assert.equal(idle.replies.length,1);
});
test('native owner result shape/cap and lease expiry are independently bounded',async()=>{
 for(const response of [
  {status:200,payload:INDEX,privateSettings:'secret'},
  {status:200,payload:'x'.repeat(256*1024+1)},
  {status:403},
 ]){
  const f=harness();f.setRead(()=>response);
  f.send(request(1,index));await f.ended();assert.equal(f.replies.length,0);
 }
 const f=harness({expiry:50});await f.ended();assert.equal(f.replies.length,0);
 assert.throws(()=>openParentChannel({owner:f.owner,reader:new PassThrough(),writer:new PassThrough(),childCurrent:()=>true,expiresAt:performance.now()+2*60*60*1000+1000}));
 assert.throws(()=>openParentChannel({owner:f.owner,reader:new PassThrough(),writer:new PassThrough(),expiresAt:performance.now()+1000}));
});
