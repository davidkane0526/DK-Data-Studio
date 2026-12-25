'use strict';
// Production Store, project codec, Workflow and Kernel with in-memory business data.
// Providers only calculate fixture outputs locally. No provider service or user files.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const project=require('../src/core/project/format');
const c={structuredClone};c.window=c;c.globalThis=c;vm.createContext(c);
for(const file of ['data/artifact-store','data/model','data/statistics','workflow/engine','host/studio-kernel-runtime']){
  const filename=path.resolve(__dirname,'../src/core',file+'.js');
  vm.runInContext(fs.readFileSync(filename,'utf8'),c,{filename});
}
const {DKDSData:D,DKDSWorkflow:W,DKDSKernel:K}=c;
const raw=D.createTable({id:'orders',name:'Orders',source:{name:'orders.csv'},metadata:{importedSource:true},
  columns:[{key:'sales',unit:'SGD',values:[30,12]}]});
const store=D.createStore([raw]),snapshot=id=>({artifactId:id,artifactRevision:store.artifactRevision(id),fingerprint:store.fingerprint(id)});
const source=snapshot(raw.id),before=store.get(raw.id);
const reopen=()=>{
  const text=project.serializeProject({format:project.FORMAT,schemaVersion:project.SCHEMA_VERSION,dataModel:D.serializeStore(store)});
  return D.restoreStore(project.parseProjectText(text).dataModel);
};
const node=(id,inputs)=>({type:'analyzer',provider:'summary',id,inputs});
let analyze,access=store;
K.configure({artifacts:()=>access,artifactUpsert:artifact=>{store.upsert(artifact);return store.get(artifact.id);}});
W.configure({getProvider:()=>W.normalizeProvider('analyzer','summary',{run:request=>analyze(request)})});
const run=(nodes=[node('mean')],inputArtifactIds={main:'clean'},source='mcp')=>
  K.call('workflow.run',{recipe:{id:'business.sales',nodes},inputArtifactIds},{source});
const fresh=(table,id='report')=>D.createAnalysisResult({id,lineage:{parents:[table.id],role:'derived'},
  summary:{average:table.columns[0].values.reduce((a,b)=>a+b)/table.rowCount,unit:table.columns[0].unit}});
const stepOf=artifact=>artifact.provenance.at(-1);
const plain=value=>structuredClone(value);
(async()=>{
  const clean=await K.call('data.clean.table',{id:raw.id,outputId:'clean',dropNonFinite:true},{source:'mcp'});
  const direct=snapshot(clean.id);
  assert.deepEqual(plain(clean.lineage.metadata.input),source);
  // New result, not a clone of the parent. A later edit while the provider is
  // pending must not change the identity of the detached input it received.
  let finish;
  analyze=({inputs,context})=>{
    assert.deepEqual(plain(context),{source:'kernel'});
    return new Promise(resolve=>{finish=()=>resolve(fresh(inputs.input));});
  };
  const pending=run();
  store.transactColumn(store.columnBuffer(clean.id,'sales'),row=>{row[0]=42;});
  finish();
  const completed=await pending,recovered=reopen().get('report'),step=stepOf(recovered);
  assert.deepEqual(plain(recovered.summary),{average:21,unit:'SGD'});
  assert.deepEqual(plain(step.inputs),['clean']);
  assert.equal(step.environment.executionId,completed.executionId);assert.equal(step.environment.nodeId,'mean');
  assert.deepEqual(plain(step.environment.input),direct,'workflow lost the actual direct input snapshot');
  assert.notEqual(direct.fingerprint,store.fingerprint(clean.id));
  assert.notEqual(direct.artifactRevision,store.artifactRevision(clean.id));

  // A provider-created D.derive step still owns its parameters, environment
  // and note. Do not add another step or replace the earlier clean evidence.
  const updated=snapshot(clean.id);
  analyze=({inputs})=>D.derive(inputs.input,{id:'derived'},{providerId:'summary',type:'analyzer',
    parameters:{unit:'SGD'},note:'local',environment:{method:'identity'}});
  const run2=await run(undefined,undefined,'ai-agent'),derived=reopen().get('derived');
  assert.equal(derived.provenance.length,clean.provenance.length+1);
  assert.equal(stepOf(derived).environment.method,'identity');
  assert.equal(stepOf(derived).note,'local');assert.equal(stepOf(derived).parameters.unit,'SGD');
  assert.deepEqual(plain(stepOf(derived).environment.input),updated);
  assert.deepEqual(plain(derived.provenance[0].environment.input),source);
  assert.notEqual(reopen().artifactRevision('clean'),updated.artifactRevision,'run stamps are Store-local');

  // Reconstruct an artifact with the previous provider's provenance. Preserve
  // that run unchanged even though this node uses the exact same provider.
  const prev=plain(stepOf(derived)),reference=snapshot('derived');
  analyze=({inputs})=>D.createTable({...inputs.input,id:'reconstructed'});
  const run3=await run([node('again')],{main:'derived'}),result=reopen().get('reconstructed');
  assert.notEqual(run3.executionId,run2.executionId);
  assert.deepEqual(plain(result.provenance.at(-2)),prev);
  assert.deepEqual(plain(stepOf(result).inputs),['derived']);
  assert.deepEqual(plain(stepOf(result).environment.input),reference);

  // A not-yet-published intermediate shadows the ID of a real project object.
  // It is a different object and must never borrow its revision by ID.
  analyze=({execution,inputs})=>execution.nodeId==='build'
    ?{part:D.createTable({id:'clean',columns:[{key:'sales',unit:'SGD',values:[99]}]})}
    :[fresh(inputs.left,'a'),{other:fresh(inputs.left,'b')}];
  const mixed=await run([node('build',{input:'input:main'}),node('join',{left:'node:build:part',right:'input:source'})],
    {main:'clean',source:'orders'});
  for(const id of ['a','b']){
    const row=stepOf(reopen().get(id));assert.deepEqual(plain(row.inputs),['clean','orders']);
    assert.deepEqual(plain(row.environment.inputs),[source]);assert.equal(row.environment.input,undefined);
  }
  const nested=mixed.outputs.result;
  nested[0].provenance.at(-1).environment.inputs[0].artifactId='copy';
  assert.equal(stepOf(nested[1].other).environment.inputs[0].artifactId,'orders');
  analyze=({inputs})=>fresh(inputs.left,'pair');
  await run([node('join',{left:'input:main',right:'input:source',duplicate:'input:main'})],{main:'clean',source:'orders'});
  assert.deepEqual(plain(stepOf(reopen().get('pair')).environment.inputs),[updated,source]);

  let reads=0;
  access={...store,fingerprint:id=>{reads++;return store.fingerprint(id);}};
  const aliases=await run([node('join',{left:'input:main',right:'input:alias'})],{main:'clean',alias:'clean'});
  assert.equal(reads,1);assert.deepEqual(plain(stepOf(aliases.outputs.result).environment.input),updated);
  access=store;

  // An ambiguous ID can occur in either order. A later provider may also
  // receive the same input object after a previous one edited that copy.
  for(const refs of [{left:'node:build:part',right:'input:main'},{left:'input:main',right:'node:build:part'}]){
    analyze=({execution,inputs})=>execution.nodeId==='build'
      ?{part:D.createTable({id:'clean',columns:[{key:'sales',values:[1]}]})}:fresh(inputs.left,'ambiguous');
    const duplicate=await run([node('build'),node('join',refs)]);
    const environment=stepOf(duplicate.outputs.result).environment;
    assert.equal(environment.input,undefined);assert.equal(environment.inputs,undefined);
  }
  analyze=({execution,inputs})=>{
    if(execution.nodeId==='edit')inputs.input.columns[0].values[0]=60;
    return fresh(inputs.input,'edited');
  };
  const edited=await run([node('edit'),node('after',{input:'input:main'})]);
  assert.equal(edited.outputs.result.summary.average,36);
  assert.equal(stepOf(edited.outputs.result).environment.input,undefined);
  assert.deepEqual(snapshot('clean'),updated);

  // A local provider can return a derived copy of an import. Its source
  // evidence stays intact, but it must not become a second original.
  const original=D.createTable({id:'raw-sales',name:'sales.csv',source:{name:'sales.csv',encoding:'utf-8'},
    metadata:{importedSource:true,importerId:'fixture',dataAssignments:['*'],business:{region:'SG'},
      acquisition:{sequenceIndex:3,provenance:'source'}},
    lineage:{role:'raw',producer:'fixture',operation:'import'},
    provenance:[{type:'import',providerId:'fixture',source:{name:'sales.csv'},outputs:['raw-sales']}],
    rowIds:['r1','r2'],columns:[{key:'sales',unit:'SGD',values:[30,NaN]},{key:'status',dtype:'string',values:['01','held']}]});
  store.upsert(original);
  const rawRef=snapshot(original.id),rawCopy=plain(store.get(original.id));
  analyze=({inputs})=>D.derive(inputs.input,{id:'derived-sales',metadata:{method:'half'},
    patch:{columns:[...inputs.input.columns,{key:'half',unit:'SGD',values:[15,NaN]}]}},
    {providerId:'summary',type:'analyzer',parameters:{divisor:2},environment:{method:'divide',model:'fixture'}});
  const handoff=await run([node('discount')],{main:original.id},'ai-agent');
  const delivered=handoff.outputs.result,saved=reopen().get(delivered.id);
  assert.equal(delivered.metadata.importedSource,false);
  assert.deepEqual(plain(saved.metadata),{...rawCopy.metadata,importedSource:false,method:'half'});
  assert.deepEqual(plain(saved.source),rawCopy.source);assert.deepEqual(plain(saved.provenance[0]),rawCopy.provenance[0]);
  assert.deepEqual(plain(saved.rowIds),rawCopy.rowIds);assert.deepEqual(plain(saved.columns.slice(0,2)),rawCopy.columns);
  assert.equal(saved.lineage.role,'derived');assert.deepEqual(plain(saved.lineage.parents),[original.id]);
  assert.deepEqual(plain(stepOf(saved).environment.input),rawRef);assert.equal(stepOf(saved).parameters.divisor,2);
  assert.equal(stepOf(saved).environment.model,'fixture');assert.equal(stepOf(saved).environment.method,'divide');
  assert.deepEqual(plain(reopen().get(original.id)),rawCopy);assert.deepEqual(snapshot(original.id),rawRef);
  // No load-time migration, no change to same-ID edits or non-derived clones.
  const legacy=D.deepClone(saved);legacy.metadata.importedSource=true;
  assert.deepEqual(plain(D.restoreStore({artifacts:[legacy]}).get(legacy.id)),plain(legacy));
  assert.equal(D.derive(original,{id:original.id}).metadata.importedSource,true);
  assert.equal(D.derive(original,{id:'copy',role:'copy'}).metadata.importedSource,true);
  assert.equal(D.derive(original,{id:'clone',lineage:{role:'raw'}}).metadata.importedSource,true);
  assert.equal(Object.hasOwn(D.derive(D.createTable({id:'plain'})).metadata,'importedSource'),false);

  // A direct SDK invocation can supply arbitrary objects. An ID or a tag in
  // caller context alone cannot manufacture Store evidence. A Store without
  // valid revisions must likewise not generate revision zero.
  analyze=({inputs})=>fresh(inputs.input,'unknown');
  const local=await W.run({id:'direct',nodes:[node('direct')]},{inputs:{main:clean},context:{input:updated}});
  const localStep=stepOf(local.outputs.result);
  assert.deepEqual(plain(localStep.inputs),['clean']);assert.equal(localStep.environment.input,undefined);
  for(const api of [{get:store.get},{...store,artifactRevision:()=>0},{...store,artifactRevision:()=>-1},
    {...store,artifactRevision:()=>1.5},{...store,fingerprint:()=>''},{...store,fingerprint:()=>source.fingerprint}]){
    access=api;
    const unknown=stepOf((await run()).outputs.result);
    assert.deepEqual(plain(unknown.inputs),['clean']);assert.equal(unknown.environment.input,undefined);
  }
  assert.deepEqual(plain(store.get(raw.id)),plain(before));assert.deepEqual(snapshot(raw.id),source);
  console.log('Workflow input snapshots PASS: fresh and reconstructed results, provider step reuse, async edit, mixed inputs, project reopen and unverified inputs.');
})().catch(err=>{console.error(err);process.exitCode=1;});
