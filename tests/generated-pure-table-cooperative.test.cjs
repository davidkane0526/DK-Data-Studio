'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const fixture='import pandas as pd\nraw = pd.read_csv("measurement.csv")\nclean = raw.abs()\ndelta = clean.diff()\nresult = delta.dropna()\n';
const plain=x=>JSON.parse(JSON.stringify(x));
const {readPluginPackageBytes}=require('../desktop/plugin-package-reader');
const {normalizePluginPackage}=require('../desktop/plugin-package');
function buildFixture(){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-cooperative-generated-'));
  try{
    const source=path.join(tmp,'workflow.py');fs.writeFileSync(source,fixture);
    const python=process.platform==='win32'?'python':'python3',env={...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'};
    const ordinaryFile=path.join(tmp,'ordinary.dkplugin'),ordinaryReport=path.join(tmp,'ordinary.json');
    const ordinary=spawnSync(python,[path.join(root,'sdk/python/dkds_source_import.py'),'build',source,'--function-id','workflow:table-transform','--package',ordinaryFile,'--report',ordinaryReport],{cwd:root,env,encoding:'utf8'});
    assert.equal(ordinary.status,0,ordinary.stderr||ordinary.stdout);
    const ordinaryPkg=readPluginPackageBytes(fs.readFileSync(ordinaryFile));
    assert.equal(ordinaryPkg.manifest.pluginType,'workbench');assert(!ordinaryPkg.manifest.workspace.routeOnly);
    assert(!ordinaryPkg.files['plugin.js'].includes('holdIdleForUpdate'));
    const bytes=[];
    for(const version of ['1.0.0','1.0.1']){
      const file=path.join(tmp,version+'.dkplugin');
      const run=spawnSync(python,[path.join(root,'sdk/python/dkds_cooperative_workflow.py'),source,file,'--version',version],{cwd:root,env,encoding:'utf8'});
      assert.equal(run.status,0,run.stderr||run.stdout);
      const zip=fs.readFileSync(file);bytes.push(zip);
      const pkg=readPluginPackageBytes(zip);
      assert.notEqual(pkg.manifest.id,ordinaryPkg.manifest.id);assert.notEqual(pkg.manifest.workspace.activity,ordinaryPkg.manifest.workspace.activity);
      const folder=path.join(tmp,'validate-'+version);fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder,'plugin.json'),JSON.stringify(pkg.manifest));
      for(const [name,text] of Object.entries(pkg.files))fs.writeFileSync(path.join(folder,name),text);
      const sdk=spawnSync(process.execPath,[path.join(root,'sdk/tools/dkds-plugin.js'),'validate',folder],{cwd:root,encoding:'utf8'});
      assert.equal(sdk.status,0,sdk.stderr||sdk.stdout);
    }
    const effect=path.join(tmp,'effect.py');fs.writeFileSync(effect,fixture+'result.to_csv("out.csv")\n');
    const disallowed=path.join(tmp,'disallowed.dkplugin');
    const rejected=spawnSync(python,[path.join(root,'sdk/python/dkds_cooperative_workflow.py'),effect,disallowed],{cwd:root,env,encoding:'utf8'});
    assert.notEqual(rejected.status,0);assert.equal(fs.existsSync(disallowed),false);
    return bytes;
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
function createModel(hydrated=null){
  const context={console,structuredClone,ArrayBuffer,Float32Array,Float64Array,Date,Math,JSON,Number,String,Array,Object,Map,Set,WeakMap};
  context.window=context;context.globalThis=context;vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root,'src/core/data/artifact-store.js'),'utf8'),context);vm.runInContext(fs.readFileSync(path.join(root,'src/core/data/model.js'),'utf8'),context);
  vm.runInContext(fs.readFileSync(path.join(root,'src/core/data/source-catalog.js'),'utf8'),context);
  const D=context.DKDSData;
  const tables=[D.createTable({id:'raw:a',name:'other.csv',metadata:{importedSource:true},columns:[{id:'signal',key:'signal',values:[4,5,6]}]}),D.createTable({id:'raw:b',name:'measurement.csv',metadata:{importedSource:true,dataAssignments:['*']},columns:[{id:'signal',key:'signal',values:[-1,-3,2]}]})];
  tables.push(D.createTable({id:'raw:private',name:'assigned elsewhere',metadata:{importedSource:true,dataAssignments:['other.plugin']},columns:[{id:'signal',key:'signal',values:[7]}]}),D.createTable({id:'raw:excluded',name:'excluded',metadata:{importedSource:true,excluded:true},columns:[{id:'signal',key:'signal',values:[8]}]}),D.createTable({id:'raw:derived',name:'non-imported',columns:[{id:'signal',key:'signal',values:[9]}]}));
  const store=D.createStore(hydrated||tables);
  const sources=tables.map(row=>store.get(row.id));
  let publications=0;const acknowledged=new Set((hydrated||tables).map(row=>row.id));
  return {D,store,sourceReadFor:owner=>context.DKDSSourceCatalog.createReadOnly({storeFor:()=>store,acquisitionFor:D.acquisitionMetadata,owner,includeTransient:false,metadataOnly:true}),raw:sources.map(plain),publicationCount:()=>publications,ownerAcknowledged:id=>acknowledged.has(id),acknowledge:id=>{assert(store.get(id));acknowledged.add(id);},
    publish(artifact){publications++;return store.upsert(artifact);},
    sourceRows:()=>sources.map(table=>({artifactId:table.id,name:table.name,kind:'data.table'}))};
}
async function mount(pkg,model,staged=false){
  const workers=[];
  class FakeWorker{constructor(){workers.push(this);}postMessage(message){this.message=message;}terminate(){this.terminated=true;}finish(result){this.onmessage({data:{type:'result',result}});}}
  const runtimeVm={console,document:{documentElement:{dataset:{dkdsHost:'desktop'}}},navigator:{hardwareConcurrency:8,deviceMemory:8},Worker:FakeWorker,URL,Blob,setTimeout,clearTimeout,Promise};
  runtimeVm.globalThis=runtimeVm;vm.createContext(runtimeVm);
  vm.runInContext(fs.readFileSync(path.join(root,'src/core/execution/task-runtime.js'),'utf8'),runtimeVm);
  const scope=runtimeVm.DKDSTasks.createScope(pkg.manifest.id,pkg.manifest.tasks.map(row=>({...row,source:pkg.files[row.entry]})));
  const fields=[],actions=[],slices=new Map();
  const runtime={isAuxiliaryWindow:true,hotUpdateStaged:staged};
  let capture=0;
  const units={layout:{create:()=>({})},pageHeader:{create:(host,spec)=>{actions.push(...spec.actions);return {actions:{}};}},page:{create:()=>({element:{}})},
    workspace:{create:()=>({compose(){},dispose(){}})},panel:{create:()=>({body:{}})},prime:{build:x=>x},note:{create(){}},
    field:{create:(host,spec)=>{const control={value:spec.value,options:spec.options};const field={control,setOptions(options,selection){control.options=options;control.value=selection.value;},choose(value){control.value=value;spec.onChange?.();}};fields.push(field);return field;}}};
  const ctx={runtime,ui:{unitTemplates:units,activities:{add(){}},pages:{add:()=>({})},topWorkspace:{register(){}}},workspace:{openPage(){},closePage(){}},status:{set(){}},
    project:{registerSlice:(id,hooks)=>slices.set(id,hooks),capture:()=>capture++},
    tasks:scope,data:{sources:model.sourceReadFor(pkg.manifest.id),artifacts:{ownerAcknowledged:model.ownerAcknowledged,columnMetadata:(id)=>model.store.columnMetadata(id),readColumnRange:(id,col,spec)=>model.store.readColumnRange(id,col,spec),listMetadata:(query)=>model.store.listMetadata(query),publish:artifact=>model.publish(artifact)},model:model.D}};
  let factory;
  const pluginVm={console,DKDSPlugins:{define(manifest,activate){assert.deepEqual(normalizePluginPackage({schema:1,manifest:plain(manifest),files:pkg.files},{allowBuiltinId:false}).manifest,pkg.manifest);factory=activate;}}};
  vm.createContext(pluginVm);vm.runInContext(pkg.files['plugin.js'],pluginVm);
  const instance=await factory(ctx);
  const taskVm={self:{}};vm.createContext(taskVm);vm.runInContext(pkg.files[pkg.manifest.tasks[0].entry],taskVm);
  return {instance,scope,runtime,workers,fields,action:actions[0],slice:slices.get('generated-pure-table'),captureCount:()=>capture,
    async compute(index){const worker=workers[index];assert(worker?.message);return taskVm.self.DKDSTaskDefinition.run(worker.message.input,{});}};
}
const ownerFor=pkg=>({pluginId:pkg.manifest.id,ownerId:'tab',projectId:'project',tabId:'tab',activityId:pkg.manifest.workspace.activity,sessionId:'session-'+pkg.manifest.version,documentGeneration:'document-'+pkg.manifest.version,version:pkg.manifest.version});
async function exercise(bytes){
  const [oldPkg,nextPkg]=bytes.map(zip=>normalizePluginPackage(readPluginPackageBytes(zip),{allowBuiltinId:false}));
  assert.equal(oldPkg.manifest.pluginType,'tool');assert.equal(oldPkg.manifest.tasks.length,1);
  assert.equal(oldPkg.manifest.workspace.routeOnly,true);assert.equal(require('../src/core/plugins/kernel/modules/route-only').valid(oldPkg.manifest),true);
  const grant=require('../src/core/plugins/kernel/modules/generated-owner-ack');
  const host={isAuxiliaryWindow:true,ownerArchiveAcknowledged:()=>true},def={packageSource:'external',manifest:oldPkg.manifest};
  assert.equal(grant(def,host).ownerAcknowledged(oldPkg.manifest.id+'.archive'),true);
  assert.equal(grant(def,host).ownerAcknowledged('another.archive'),false);
  assert.deepEqual(grant({...def,packageSource:'builtin'},host),{});
  assert.deepEqual(grant(def,{...host,isAuxiliaryWindow:false}),{});
  assert.deepEqual(grant({...def,manifest:{...def.manifest,pluginType:'workbench'}},host),{});
  assert.deepEqual(grant(def,{isAuxiliaryWindow:true}),{});

  for(const mutate of [m=>m.tasks.push({id:'other',entry:'other.js'}),m=>m.tasks[0].imports=['extra.js'],m=>m.requiresCore.push('io'),m=>m.capabilities.push('unsafe'),m=>m.pluginType='workbench']){const m=plain(oldPkg.manifest);mutate(m);assert.equal(require('../src/core/plugins/kernel/modules/route-only').valid(m),false);}
  const previous={...oldPkg.manifest},next={...nextPkg.manifest};delete previous.version;delete next.version;assert.deepEqual(previous,next);
  assert.deepEqual(oldPkg.files[oldPkg.manifest.tasks[0].entry],nextPkg.files[nextPkg.manifest.tasks[0].entry]);
  const model=createModel(),old=await mount(oldPkg,model);
  const oldOwner=ownerFor(oldPkg),nextOwner=ownerFor(nextPkg);
  assert.deepEqual(plain(old.fields[0].control.options.map(row=>row.value)),['','raw:a','raw:b'],'native metadata fallback exposes only canonical, eligible imported sources');
  old.fields[0].choose('raw:b');assert(old.captureCount()>0);
  const running=old.action.onInvoke();
  assert.equal(old.instance.prepareHotUpdate(oldOwner).ready,false);
  assert.equal(old.workers.length,1);
  await assert.rejects(old.action.onInvoke(),/already running/);
  const result=await old.compute(0);
  old.workers[0].finish(result);
  // A task result settles the Worker before the generated async continuation
  // publishes the Artifact. The plugin lease must still reject this turn.
  assert.equal(old.scope.snapshot().running,0);
  assert.equal(old.instance.prepareHotUpdate(oldOwner).ready,false);
  assert.equal(await running,true);
  assert.equal(model.publicationCount(),1);
  const checkpoint=plain(old.slice.serialize());
  assert.equal(checkpoint.sources['source-raw'],'raw:b');assert.equal(checkpoint.schema,'dkds.generated-pure-table.v2');assert.equal(checkpoint.runSequence,1);assert(checkpoint.resultId.endsWith('.run-1'));assert.deepEqual(checkpoint.completed,[{id:checkpoint.resultId,parents:['raw:b']}]);
  const resultBefore=plain(model.store.get(checkpoint.resultId));
  assert.deepEqual(resultBefore.columns[0].values,[2,-1]);
  // The native periodic append is authorized by the exact completed plugin
  // slice and only the new canonical output; a pending/foreign/draft row
  // remains local unless explicitly saved under the existing rules.
  const policy=require('../src/plugin-window/artifact-checkpoint-policy.js');
  const spec={source:'external',pluginId:oldPkg.manifest.id,version:oldPkg.manifest.version,activity:oldPkg.manifest.workspace.activity,persistence:'project',artifactHydration:'live',packageManifest:oldPkg.manifest};
  const snapshot={pluginState:{'generated-pure-table':checkpoint}};
  assert.equal(policy.finalizedGeneratedResult(spec,snapshot,resultBefore),true);
  for(const bad of [{...resultBefore,transient:true},{...resultBefore,metadata:{importedSource:true}},{...resultBefore,id:'other-result'},{...resultBefore,lineage:{...resultBefore.lineage,producer:'other'}},{...resultBefore,lineage:{...resultBefore.lineage,parents:['raw:a']}},{...resultBefore,lineage:{...resultBefore.lineage,operation:'other'}}])
    assert.equal(policy.finalizedGeneratedResult(spec,snapshot,bad),false);
  assert.equal(policy.finalizedGeneratedResult(spec,{pluginState:{'generated-pure-table':{...checkpoint,sources:{'source-raw':'raw:a'}}}},resultBefore),true,'draft independent from completed receipt');
  for(const slice of [{...checkpoint,resultId:null},{...checkpoint,completed:[{id:checkpoint.resultId,parents:['raw:a']}]},{...checkpoint,completed:[{id:checkpoint.resultId,parents:[resultBefore.id]}]}])
    assert.equal(policy.finalizedGeneratedResult(spec,{pluginState:{'generated-pure-table':slice}},resultBefore),false);
  assert.equal(policy.finalizedGeneratedResult({...spec,source:'override'},snapshot,resultBefore),false);
  assert.equal(policy.finalizedGeneratedResult({...spec,packageManifest:{...spec.packageManifest,pluginType:'workbench'}},snapshot,resultBefore),false);
  assert.deepEqual(plain(model.store.get(checkpoint.resultId)),resultBefore);

  model.acknowledge(checkpoint.resultId);
  const lease=old.instance.prepareHotUpdate(oldOwner);assert.equal(lease.ready,true);
  await assert.rejects(old.action.onInvoke(),/paused for update/);assert.equal(model.publicationCount(),1);
  old.fields[0].choose('raw:a');assert.throws(()=>old.slice.serialize(),/changed while frozen/);
  old.fields[0].choose('raw:b');assert.deepEqual(plain(old.slice.serialize()),checkpoint);
  assert.equal(lease.release(),true);assert.equal(lease.release(),true);
  // Old instance resumes on aborted selection without modifying any rows.
  const secondLease=old.instance.prepareHotUpdate(oldOwner);assert.equal(secondLease.ready,true);
  const candidateModel=createModel(model.store.list({includeTransient:false}).map(plain));
  assert.notEqual(candidateModel.store,model.store);
  const candidate=await mount(nextPkg,candidateModel,true),request={owner:nextOwner,checkpointReceipt:'exact-owner-checkpoint'};
  assert.equal(candidate.instance.hotUpdateReady(request),false,'Candidate must restore checkpoint first');
  assert.throws(()=>candidate.slice.restore({...checkpoint,sources:{'source-raw':'missing'}}),/checkpoint unavailable/);
  assert.throws(()=>candidate.slice.restore({...checkpoint,resultId:'unrelated'}),/checkpoint unavailable/);
  candidate.slice.restore(checkpoint);assert.equal(candidate.instance.hotUpdateReady(request),true);
  assert.equal(candidate.instance.rollbackHotUpdate(request),true);
  assert.equal(candidate.workers.length,0);assert.equal(candidateModel.publicationCount(),0);
  assert.deepEqual(plain(candidateModel.store.get(checkpoint.resultId)),resultBefore);
  candidate.instance.deactivate();candidate.scope.dispose();
  const replacement=await mount(nextPkg,candidateModel,true);
  replacement.slice.restore(checkpoint);assert.deepEqual(plain(replacement.slice.serialize()),checkpoint);
  assert.equal(replacement.instance.hotUpdateReady(request),true);
  assert.equal(replacement.instance.commitHotUpdate({...request,checkpointReceipt:'wrong'}),false);
  assert.equal(replacement.instance.commitHotUpdate(request),true);
  assert.equal(replacement.instance.publishHotUpdate(request),true);
  assert.equal(replacement.workers.length,0);assert.equal(model.publicationCount(),1);assert.equal(candidateModel.publicationCount(),0);
  assert.deepEqual(plain(model.store.get(checkpoint.resultId)),resultBefore);
  assert.deepEqual(plain(candidateModel.store.get(checkpoint.resultId)),resultBefore);
  assert.deepEqual(model.raw,model.raw.map(row=>plain(model.store.get(row.id))));
  assert.deepEqual(model.raw,model.raw.map(row=>plain(candidateModel.store.get(row.id))));
  await assert.rejects(replacement.action.onInvoke(),/paused for update/);
  replacement.runtime.hotUpdateStaged=false;
  const readyLease=replacement.instance.prepareHotUpdate(nextOwner);assert(readyLease.ready,'Published candidate is also idle-operable');assert(readyLease.release());
  replacement.fields[0].choose('raw:a');
  const explicit=replacement.action.onInvoke();assert.equal(replacement.workers.length,1);const explicitResult=await replacement.compute(0);replacement.workers[0].finish(explicitResult);assert.equal(await explicit,true);assert.equal(candidateModel.publicationCount(),1);
  const second=plain(replacement.slice.serialize());
  assert.notEqual(second.resultId,checkpoint.resultId);assert(second.resultId.endsWith('.run-2'));assert.equal(second.runSequence,2);
  assert.deepEqual(second.completed,[{id:second.resultId,parents:['raw:a']}],'old acknowledged receipt compacted, archived table stays');
  assert.deepEqual(plain(candidateModel.store.get(checkpoint.resultId)),resultBefore);
  const secondRow=plain(candidateModel.store.get(second.resultId));assert.deepEqual(secondRow.columns[0].values,[1,1]);
  const nextSpec={...spec,version:nextPkg.manifest.version,packageManifest:nextPkg.manifest};
  const pendingBoth={...second,completed:[...checkpoint.completed,...second.completed]};
  assert.equal(policy.finalizedGeneratedResult(nextSpec,{pluginState:{'generated-pure-table':pendingBoth}},resultBefore),true,'older unacknowledged result still eligible');
  assert.equal(policy.finalizedGeneratedResult(nextSpec,{pluginState:{'generated-pure-table':second}},resultBefore),false,'acknowledged result no longer a pending receipt');
  assert.equal(policy.finalizedGeneratedResult(nextSpec,{pluginState:{'generated-pure-table':second}},secondRow),true,'new run independently eligible');
  assert.deepEqual(model.raw,model.raw.map(row=>plain(candidateModel.store.get(row.id))));
  const collisionModel=createModel(),collisionData=collisionModel.D.createTable({id:checkpoint.resultId,columns:[{id:'sentinel',key:'sentinel',values:[999]}]});
  collisionModel.store.upsert(collisionData);
  const collision=await mount(oldPkg,collisionModel);collision.fields[0].choose('raw:b');
  const collisionBefore=plain(collisionModel.store.get(checkpoint.resultId));
  const collisionRun=collision.action.onInvoke();const collisionResult=await collision.compute(0);collision.workers[0].finish(collisionResult);assert.equal(await collisionRun,true);
  assert.deepEqual(plain(collisionModel.store.get(checkpoint.resultId)),collisionBefore);assert(collision.slice.serialize().resultId.endsWith('.run-2'));
  collision.instance.deactivate();collision.scope.dispose();
  // A different owner can introduce the reserved ID while the async Worker
  // is pending. The immediate publication recheck must never replace it.
  const lateModel=createModel(),late=await mount(oldPkg,lateModel);late.fields[0].choose('raw:b');
  const lateRun=late.action.onInvoke();
  const lateSentinel=lateModel.D.createTable({id:checkpoint.resultId,columns:[{id:'sentinel',key:'sentinel',values:[456]}]});
  lateModel.store.upsert(lateSentinel);const lateBefore=plain(lateModel.store.get(checkpoint.resultId));
  const lateResult=await late.compute(0);late.workers[0].finish(lateResult);
  await assert.rejects(lateRun,/occupied before publication/);assert.equal(lateModel.publicationCount(),0);
  assert.deepEqual(plain(lateModel.store.get(checkpoint.resultId)),lateBefore);assert.equal(late.slice.serialize().resultId,null);
  const lateRetry=late.action.onInvoke();late.workers[1].finish(await late.compute(1));assert.equal(await lateRetry,true);
  assert(late.slice.serialize().resultId.endsWith('.run-2'));assert.deepEqual(plain(lateModel.store.get(checkpoint.resultId)),lateBefore);
  late.instance.deactivate();late.scope.dispose();

  const longModel=createModel(),long=await mount(oldPkg,longModel);long.fields[0].choose('raw:b');
  let firstArchive,firstBytes;
  for(let i=0;i<70;i++){
    const operation=long.action.onInvoke();long.workers[i].finish(await long.compute(i));assert.equal(await operation,true);
    const archive=plain(long.slice.serialize());assert.equal(archive.completed.length,1);assert.equal(archive.runSequence,i+1);
    longModel.acknowledge(archive.resultId);
    if(i===0){firstArchive=archive.resultId;firstBytes=plain(longModel.store.get(firstArchive));}
  }
  assert.deepEqual(plain(longModel.store.get(firstArchive)),firstBytes);assert.equal(longModel.publicationCount(),70);
  assert.deepEqual(longModel.raw,longModel.raw.map(row=>plain(longModel.store.get(row.id))));
  long.instance.deactivate();long.scope.dispose();

  const backlogModel=createModel(),backlog=await mount(oldPkg,backlogModel);backlog.fields[0].choose('raw:b');
  for(let i=0;i<64;i++){const operation=backlog.action.onInvoke();backlog.workers[i].finish(await backlog.compute(i));assert.equal(await operation,true);}
  await assert.rejects(backlog.action.onInvoke(),/64 completed results.*awaiting/);assert.equal(backlog.workers.length,64);assert.equal(backlog.slice.serialize().completed.length,64);
  const firstPending=backlog.slice.serialize().completed[0].id;const pendingBytes=plain(backlogModel.store.get(firstPending));
  backlogModel.acknowledge(firstPending);const resumed=backlog.action.onInvoke();backlog.workers[64].finish(await backlog.compute(64));assert.equal(await resumed,true);
  assert.equal(backlog.slice.serialize().runSequence,65);assert.equal(backlog.slice.serialize().completed.length,64);assert.deepEqual(plain(backlogModel.store.get(firstPending)),pendingBytes);
  backlog.instance.deactivate();backlog.scope.dispose();
  old.instance.deactivate();old.scope.dispose();replacement.instance.deactivate();replacement.scope.dispose();
}
test('actual generated pure-table ZIP preserves selector and archived result, refuses pending continuation and never reruns update',async()=>exercise(buildFixture()));
module.exports={exercise};
