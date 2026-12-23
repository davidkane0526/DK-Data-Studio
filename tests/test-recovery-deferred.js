'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const core=require('../src/core/project/recovery-runtime');
const A='project-'+'a'.repeat(32),B='project-'+'b'.repeat(32);
function fixture(){
 let stamp=10;
 const base=core.memoryStorage(),log=[];
 const storage={...base,get:key=>{log.push(key);return base.get(key);}};
 const workspace=core.create(storage,{schema:'deferred',now:()=>stamp++,validResult:r=>Array.isArray(r?.rows)&&r.rows.length>0});
 const add=(i,id=A,artifact='a'+i)=>workspace.savePublication({runId:'r'+i,projectId:id,artifactIds:[artifact],result:{rows:[i]}});
 const save=(ids=['a0'],stage='initial')=>workspace.saveSnapshot({state:{stage},artifactIds:ids,projectId:A});
 return {workspace,base,log,add,save};
}

test('first snapshot reads zero raw records; one-use loader retains exact project, validated rows and yields',async()=>{
 const f=fixture();
 for(let i=0;i<24;i++)await f.add(i);
 await f.add(100,B,'a0');
 await f.save(Array.from({length:12},(_,i)=>'a'+i));
 f.log.length=0;
 const deferred=await f.workspace.loadDeferred();
 assert.deepEqual(f.log,['snapshot']);
 assert.equal(deferred.projectId,A);
 deferred.artifactIds.length=0;deferred.state.stage='private-ui-copy';
 assert.deepEqual(Object.keys(deferred).sort(),['artifactIds','loadHistory','projectId','savedAt','state']);
 let yielded=false;
 setTimeout(()=>{yielded=true;},0);
 const rows=await deferred.loadHistory();
 assert.equal(yielded,true);
 assert.deepEqual(rows.map(r=>r.runId),Array.from({length:12},(_,i)=>'r'+i));
 assert.ok(rows.every(row=>row.projectId===A));
 assert.equal(f.log.filter(k=>k.startsWith('run:')).length,12);
 assert.deepEqual((await f.base.get('snapshot')).state,{stage:'initial'});
 await assert.rejects(deferred.loadHistory(),/already been used/);
 assert.deepEqual((await f.workspace.load()).runs.map(r=>r.runId),rows.map(r=>r.runId));
});

test('snapshot replacement and identical-generation rewind, missing and corrupt raw references fail closed',async()=>{
 for(const scenario of ['replace','rewind','missing','corrupt','missing-index-and-body','wrong-owner','same-id-replaced','late-raw']){
  const f=fixture();await f.add(0);await f.save();
  const old=await f.base.get('snapshot'),pending=await f.workspace.loadDeferred();
  if(scenario==='replace'||scenario==='rewind')await f.save(['a0'],'changed');
  if(scenario==='rewind')await f.base.put('snapshot',old);
  if(scenario==='same-id-replaced')await f.add(0);
  if(scenario==='late-raw'){
   for(const key of ['run:r0','meta:r0'])await f.base.put(key,{...await f.base.get(key),savedAt:old.savedAt+1});
  }
  if(scenario==='missing'||scenario==='missing-index-and-body')await f.base.delete('run:r0');
  if(scenario==='missing-index-and-body')await f.base.delete('meta:r0');
  if(scenario==='corrupt')await f.base.put('run:r0',{...await f.base.get('run:r0'),result:{rows:[]}});
  if(scenario==='wrong-owner')await f.base.put('run:r0',{...await f.base.get('run:r0'),projectId:B});
  const exact=await f.base.get('snapshot'),keys=await f.base.keys();
  await assert.rejects(pending.loadHistory(),/changed|missing|unretained/);
  assert.deepEqual(await f.base.get('snapshot'),exact);
  assert.deepEqual(await f.base.keys(),keys);
 }
});

test('in-progress abort and legacy read-only loads do not write indexes or replace snapshot',async()=>{
 const f=fixture();
 for(let i=0;i<12;i++)await f.add(i);
 await f.base.delete('meta:r0');
 await f.save(Array.from({length:12},(_,i)=>'a'+i));
 const cancel=await f.workspace.loadDeferred(),before=await f.base.get('snapshot');
 const c=new AbortController();
 setTimeout(()=>c.abort(),0);
 await assert.rejects(cancel.loadHistory({signal:c.signal}),{name:'AbortError'});
 assert.deepEqual(await f.base.get('snapshot'),before);
 assert.equal(await f.base.get('meta:r0'),null);
 assert.equal((await (await f.workspace.loadDeferred()).loadHistory()).length,12);
 assert.equal(await f.base.get('meta:r0'),null);
});
