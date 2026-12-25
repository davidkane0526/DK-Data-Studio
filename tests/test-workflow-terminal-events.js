'use strict';
// The Task runner, Workflow, Kernel, Artifact store and plugin event bus are real.
// Only Worker transport and the synthetic analyzer are fixtures; no host APIs or files.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const bus=require('../src/core/plugins/kernel/modules/events/history');
const workers=[];
class Worker {
  constructor(){workers.push(this);}
  postMessage(){}
  terminate(){this.closed=true;}
  send(type,fields={}){this.onmessage({data:{type,...fields}});}
}
// Keep two progress messages in the same throttle interval without relying on wall time.
class Clock extends Date { static now(){return 1800000000000;} }
const ctx={document:{documentElement:{dataset:{dkdsHost:'desktop'}}},console,structuredClone,DOMException,Blob,URL,Worker,setTimeout,clearTimeout,Date:Clock};
ctx.window=ctx;ctx.globalThis=ctx;vm.createContext(ctx);
for(const file of ['data/artifact-store','data/model','data/parameter-schema','execution/task-runtime','workflow/engine','host/studio-kernel-runtime']){
  const filename=path.resolve(__dirname,'../src/core',file+'.js');
  vm.runInContext(fs.readFileSync(filename,'utf8'),ctx,{filename});
}
const {DKDSWorkflow:W,DKDSData:D,DKDSKernel:K}=ctx;
const tasks=ctx.DKDSTasks.createScope('fixture',[{id:'mean',entry:'mean.js',source:'self.DKDSTaskDefinition={run:x=>x};'}]);
const raw=D.createTable({id:'orders',name:'Orders',columns:[{key:'price',unit:'SGD',values:[30,12]}]});
const store=D.createStore([raw]),fingerprint=store.fingerprint(raw.id);
const events=[],off=['started','completed','failed','cancelled','node-started','node-completed','node-failed','node-cancelled']
  .map(name=>bus.eventOn('workflow:'+name,data=>events.push({name,data}),'fixture'));
const node={id:'average',type:'analyzer',provider:'mean'};
const recipe={id:'orders.summary',nodes:[node]};
const inputs={main:raw},provided=()=>D.createTable({id:'mean',columns:[{key:'price',unit:'SGD',values:[21]}]});
let calls=0,writes=0,analyze=provided;
const provider=W.normalizeProvider('analyzer','mean',{inputKinds:['data.table'],outputKinds:['data.table'],
  run(args){calls++;return analyze(args);}});
W.configure({getProvider:(_,id)=>id==='mean'?provider:null,emit:bus.eventEmit});
K.configure({artifacts:()=>store,artifactUpsert:a=>{writes++;store.upsert(a);}});
const kernel=(main,r=recipe)=>K.call('workflow.run',{recipe:r,inputArtifactIds:{main}},{source:'mcp'});
const aborted=error=>error?.name==='AbortError';
function expectEvents(names){
  const rows=events.splice(0);
  assert.deepEqual(rows.map(e=>e.name),names.split(' '));
  const last=rows.at(-1),identity=last.data.executionId;
  assert(identity);assert.equal(last.data.state,last.name);assert.equal(last.data.id,identity);
  assert(rows.every(e=>e.data.executionId===identity),'run and node events must share an execution ID');
  for(const event of rows.filter(e=>/failed|cancelled/.test(e.name))){
    assert(!/fixture-private|parameters|outputs|nodeResults|stack/.test(JSON.stringify(event.data)),'terminal diagnostic leaked a payload');
  }
  return last.data;
}
async function checkWorkflow(){
  await assert.rejects(kernel('missing'),/requires an artifact/);
  const missing=expectEvents('started failed');
  assert.equal(missing.nodeId,node.id);assert.equal(missing.stage,'input');
  await assert.rejects(W.run({...recipe,nodes:[node,node]},{inputs}),/Duplicate node/);
  assert.equal(expectEvents('failed').stage,'validation');
  const stopped=new AbortController();stopped.abort();
  await assert.rejects(W.run({id:'empty',nodes:[]},{signal:stopped.signal}),aborted);
  expectEvents('started cancelled');
  const early=new AbortController(),phases=[];
  await assert.rejects(W.run(recipe,{inputs,signal:early.signal,onProgress:e=>{phases.push(e.phase);early.abort();}}),aborted);
  expectEvents('started cancelled');assert.deepEqual(phases,['running','cancelled']);assert.equal(calls,0);
  const pending=new AbortController();let release;
  analyze=({signal})=>{assert.equal(signal,pending.signal);return new Promise(resolve=>{release=resolve;});};
  const late=W.run(recipe,{inputs,signal:pending.signal});pending.abort();
  assert.deepEqual(events.map(e=>e.name),['started','node-started'],'do not report the provider stopped while still pending');
  release(provided());await assert.rejects(late,aborted);expectEvents('started node-started node-cancelled cancelled');
  const original=new Error('fixture-private');
  analyze=()=>{throw original;};
  await assert.rejects(W.run(recipe,{inputs,onProgress:e=>{if(e.phase==='failed')throw new Error('observer');}}),err=>err===original);
  assert.equal(expectEvents('started node-started node-failed failed').stage,'provider');
  analyze=({execution})=>execution.nodeId==='average'?provided():{};
  await assert.rejects(kernel(raw.id,{...recipe,nodes:[node,{...node,id:'invalid'}]}),/must return an artifact/);
  const failed=expectEvents('started node-started node-completed node-started node-failed failed');
  assert.equal(failed.nodeId,'invalid');assert.equal(failed.index,1);assert.equal(failed.total,2);assert.equal(failed.stage,'output');
  assert.equal(writes,0);assert.equal(store.size(),1);
  analyze=provided;
  const ok=await kernel(raw.id);
  const event=expectEvents('started node-started node-completed completed');
  assert.equal(ok.executionId,event.executionId);assert.equal(writes,1);
  assert.equal(store.get('mean').provenance.at(-1).environment.executionId,ok.executionId);
  assert.equal(store.fingerprint(raw.id),fingerprint);
}
async function checkTask(kind){
  let job,published=0;const progress=[];const ac=new AbortController();
  const error=new Error('fixture-private');
  analyze=({signal})=>{
    job=tasks.submit('mean',{}, {publish(){
      if(kind==='publish-failure')throw error;
      if(kind==='success')assert.equal(job.cancel('too-late'),false);
      published++;
    }});
    signal.addEventListener('abort',()=>job.cancel('fixture-private'),{once:true});
    return job.promise;
  };
  const run=W.run(recipe,{inputs,signal:ac.signal}),worker=workers.at(-1);
  if(kind==='worker-failure')worker.send('error',{error:'fixture-private'});
  else if(kind==='cancel')job.cancel('fixture-private');
  else if(kind==='cancel-signal')ac.abort();
  else {
    if(kind==='cancel-on-flush'){
      job.onProgress(p=>{if(p.fraction>.5)job.cancel('fixture-private');});
      job.onProgress(p=>progress.push(p.fraction));
      worker.send('progress',{progress:{fraction:.2}});
      worker.send('progress',{progress:{fraction:.9}});
    }
    worker.send('result',{result:provided()});
  }
  worker.send('result',{result:provided()}); // Late transport delivery must not publish again.
  const state=kind==='success'?'completed':kind.startsWith('cancel')?'cancelled':'failed';
  if(state==='completed')assert.equal((await run).outputs.result.id,'mean');
  else await assert.rejects(run,err=>kind==='publish-failure'?err===error:state==='cancelled'?aborted(err):err.message==='fixture-private');
  assert.equal(published,state==='completed'?1:0);
  if(kind==='cancel-on-flush')assert.deepEqual(progress,[.2],'do not notify stale listeners after cancellation');
  assert.equal(job.state,state);assert(worker.closed);
  const snapshot=tasks.snapshot();
  assert.deepEqual(Array.from(snapshot.recent).filter(row=>row.id===job.id).map(row=>row.state),['queued','running',state]);
  assert.equal(snapshot.running+snapshot.queued,0);
  expectEvents('started node-started node-'+state+' '+state);
}
async function checkQueuedDisposal(mode){
  const latest=mode!=='replace';
  // Occupy every slot with a different owner. No worker may ever receive the retired job.
  const busy=Array.from({length:tasks.snapshot().limit},(_,i)=>tasks.submit('mean',{}, {key:'busy:'+i}));
  const active=workers.slice(-busy.length),before=workers.length;
  const install=()=>ctx.DKDSTasks.createScope('retired',[{id:'mean',entry:'mean.js',source:'self.DKDSTaskDefinition={run:x=>x};'}]);
  const owner=install();let retired,published=0;
  analyze=()=>{
    retired=owner.submit('mean',{}, {latest,publish:()=>published++});
    return retired.promise;
  };
  const run=W.run(recipe,{inputs}).catch(error=>error);
  assert.equal(retired.state,'queued');
  if(mode==='dispose')owner.dispose();
  if(mode==='cancel-all')assert.equal(owner.cancelAll(),1);
  // A same-ID registration also disposes the prior generation implicitly.
  const replacement=mode==='cancel-all'?owner:install();
  assert.equal(retired.state,'cancelled','retired queued task survived owner disposal');
  assert.equal(replacement.snapshot().queued,0);
  assert(aborted(await run));expectEvents('started node-started node-cancelled cancelled');
  assert.deepEqual(Array.from(replacement.snapshot().recent).filter(t=>t.id===retired.id).map(t=>t.state),['queued','cancelled']);
  assert(busy.every(handle=>handle.state==='running'));
  const fresh=replacement.submit('mean',{}, {key:'fresh'});
  active[0].send('result',{result:10});
  assert.equal(workers.length,before+1);assert.equal(fresh.state,'running');
  workers.at(-1).send('result',{result:21});assert.equal(await fresh.promise,21);
  for(const worker of active.slice(1))worker.send('result',{result:10});
  assert((await Promise.all(busy.map(job=>job.promise))).every(value=>value===10));
  assert.equal(published,0);replacement.dispose();
}
(async()=>{
  try{
    await checkWorkflow();
    for(const kind of ['worker-failure','publish-failure','cancel','cancel-signal','cancel-on-flush','success'])await checkTask(kind);
    for(const mode of ['dispose','replace','cancel-all'])await checkQueuedDisposal(mode);
    console.log('Workflow → Task terminal events PASS: one outcome, cancelled final step, guarded publication, intact errors and provenance.');
  }finally{off.forEach(remove=>remove());tasks.dispose();}
})().catch(error=>{console.error(error);process.exitCode=1;});
