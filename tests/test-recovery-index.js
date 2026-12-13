'use strict';
const assert=require('node:assert/strict');
const core=require('../src/core/project/recovery-runtime');
const A='project-'+'a'.repeat(32),B='project-'+'b'.repeat(32);
const options={schema:'test',maxRuns:1100,validResult:r=>Array.isArray(r?.rows)};
const publication=(id,projectId=A,artifact='a'+id)=>({runId:'r'+id,projectId,artifactIds:[artifact],result:{rows:[id]}});
(async()=>{
 let now=1000,reads=0;
 const base=core.memoryStorage();
 const instrumented={...base,get:key=>{if(key.startsWith('run:'))reads++;return base.get(key);}};
 const workspace=core.create(instrumented,{...options,now:()=>now++});
 // Measure actual raw reads, not just latency on a fast machine.
 for(let i=0;i<1000;i++)await workspace.savePublication(publication(i));
 await workspace.savePublication(publication(1000,B,'a500'));
 const receipt=await workspace.saveSnapshot({state:{version:1},projectId:A,artifactIds:['a500','a500']});
 assert.equal(receipt.projectId,A);
 assert.equal((await workspace.summaries()).length,1001);
 assert.equal(reads,0);
 const loaded=await workspace.load();
 assert.deepEqual(loaded.runs.map(r=>r.runId),['r500']);
 assert.equal(loaded.projectId,A);
 assert.equal(reads,1);
 reads=0;assert.equal(await workspace.prune(),0);assert.equal(reads,0);
 now+=8*24*3600e3;
 assert.equal(await workspace.prune(),1000);assert.equal(reads,0);
 assert.deepEqual((await base.keys()).sort(),['meta:r500','run:r500','snapshot']);
 assert.deepEqual((await workspace.runs())[0].result.rows,[500]);
 const noRefs={state:{version:2},artifactIds:[],projectId:A};
 const pending=workspace.saveSnapshot(noRefs);noRefs.state.version=20;
 const next=workspace.load();await pending;
 const previous=await next;
 assert.deepEqual(previous.state,{version:2});assert.deepEqual(previous.runs,[]);
 // A close requested while a save is pending must win. Keep the raw publication.
 const queued=workspace.saveSnapshot({state:{closing:true},projectId:A,artifactIds:['a500']});
 const close=workspace.forgetSnapshot();
 await Promise.all([queued,close]);
 assert.equal(await workspace.load(),null);
 assert.deepEqual((await base.keys()).sort(),['meta:r500','run:r500']);
 // No quota receipt or partial visibility on error; the next call must still succeed.
 let quota=true;
 const broken=core.create({...base,batch:(...args)=>{
  if(quota){quota=false;throw Error('quota');}return base.batch(...args);
 }},options);
 const failed=broken.savePublication(publication(700));
 const retry=broken.savePublication(publication(701));
 await assert.rejects(failed,/quota/);assert.equal((await retry).runId,'r701');
 assert.equal(await base.get('run:r700'),null);assert.equal(await base.get('meta:r700'),null);
 assert.equal((await base.get('meta:r701')).projectId,A);
 await assert.rejects(workspace.savePublication({...publication(7),result:{}}),/raw rows/);
 await assert.rejects(workspace.saveSnapshot({state:{},projectId:{}}),/identity/);
 // A legacy adapter without atomic operations must be able to recover after an index write fails.
 const source=core.memoryStorage();let denyIndex=true;
 const adapter={get:source.get,keys:source.keys,delete:source.delete,put:(key,value)=>{
  if(denyIndex&&key.startsWith('meta:'))throw Error('index quota');return source.put(key,value);
 }};
 const older=core.create(adapter,options);
 const legacy={runId:'old',artifactIds:['art'],result:{rows:[42]}};
 await assert.rejects(older.savePublication(legacy),/index quota/);
 await older.saveSnapshot({state:{old:true},artifactIds:['art']});
 assert.deepEqual((await older.load()).runs[0].result.rows,[42]);
 assert.equal(await source.get('meta:old'),null);
 denyIndex=false;
 assert.equal((await older.summaries()).length,1);
 assert.equal((await source.get('meta:old')).result,undefined);
 // Only previously loaded legacy records follow an identified snapshot.
 await older.savePublication({...legacy,runId:'unrelated'});
 await older.saveSnapshot({state:{old:false},artifactIds:['art'],projectId:A});
 const migrated=core.create(source,options);
 assert.deepEqual((await migrated.load()).runs.map(r=>r.runId),['old']);
 await migrated.saveSnapshot({state:{again:true},artifactIds:['art'],projectId:A});
 assert.deepEqual((await older.load()).runs.map(r=>r.runId),['old']);
 await migrated.saveSnapshot({state:{other:true},artifactIds:['art'],projectId:B});
 assert.deepEqual((await migrated.load()).runs,[]);
 await older.saveSnapshot({state:{old:true},artifactIds:['art'],projectId:A});
 const other=core.create(source,{...options,schema:'unrelated',maxRuns:0});
 assert.equal(await other.load(),null);assert.equal(await other.prune(),0);
 await source.put('meta:old',{...(await source.get('meta:old')),savedAt:-1});
 assert.deepEqual((await older.load()).runs,[],'a stale identity link cannot claim a replaced run');
 await assert.rejects(older.runs(),/publication changed/);
 await older.clear();assert.equal((await source.keys()).length,0);
 console.log('Recovery index: 1001 runs, 1 selected body, 0 raw prune reads; isolation, migration and quota PASS');
})().catch(error=>{console.error(error);process.exitCode=1;});
