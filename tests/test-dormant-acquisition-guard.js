'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function fixture(){
 const w={},ctx=vm.createContext({window:w,console,structuredClone,queueMicrotask});
 for(const file of ['data/edit-memory.js','data/table-owner-feed.js','data/model.js','host/automation-data-policy.js','host/studio-kernel-runtime.js'])
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../src/core',file),'utf8'),ctx,{filename:file});
 const D=w.DKDSData,K=w.DKDSKernel; let store=D.createStore(),active=false;
 w.DKDSCapabilities={localProxy:()=>active?{protectExistingData:()=>true,tools:()=>[]}:null};
 K.configure({artifacts:()=>store,artifactUpsert:a=>store.upsert(a),artifactRemove:id=>store.remove(id)});
 const ordinary=(id,metadata={})=>D.createTable({id,metadata,columns:[{key:'current',values:[-1,0,2]}]});
 const raw=(run='old',id='dkts:kxci:'+run,metadata={})=>D.createTable({id,semanticType:'science.transport.iv',metadata:{instrument:'KI4200A',rawInstrumentResponse:true,acquisition:{runId:run,provenance:'source'},dktsRun:{provenance:'kxci-native-acquisition'},...metadata},columns:[{key:'current',values:[-1,0,2]}]});
 const reopen=()=>{store=D.restoreStore(D.serializeStore(store));};
 return {w,D,K,ordinary,raw,reopen,get store(){return store;},set active(v){active=v;}};
}
const blocked={code:'EXISTING_DATA_PROTECTED'},sources=['ai-agent','mcp','mcp-resource'];
test('historical canonical acquisition remains protected with provider absent and after actual Store round trip',async()=>{
 const f=fixture(),r=f.raw(),id=r.id;
 f.store.add(r);f.store.add(f.ordinary('ordinary'));const snapshot=structuredClone(f.store.get(id));
 assert(f.store.hasProtectedAcquisition(id));assert(f.store.hasProtectedAcquisition());
 f.active=true;
 await assert.rejects(f.K.call('data.artifacts.remove',{id:'ordinary'},{source:'mcp'}),blocked);
 f.active=false;
 const prior=structuredClone(f.D.serializeStore(f.store));f.reopen();
 assert.deepEqual(structuredClone(f.D.serializeStore(f.store)),prior);
 for(const source of sources){
  await assert.rejects(f.K.call('data.artifacts.remove',{id},{source}),blocked);
  await assert.rejects(f.K.call('data.artifacts.upsert',{artifact:f.ordinary(id)},{source}),blocked);
  for(const tool of ['history.undo','history.redo','commands.replay','core.capabilities.invoke','workflow.run','project.close'])
   await assert.rejects(f.K.call(tool,{},{source}),blocked);
  await f.K.call('data.artifacts.upsert',{artifact:f.ordinary('new-'+source)},{source});
  await f.K.call('data.artifacts.remove',{id:'new-'+source},{source});
 }
 const policy=f.w.DKDSAutomationDataPolicy;
 assert.throws(()=>policy.beforePublish(null,f.store,id),blocked);
 policy.beforePublish(null,f.store,'new-result');
 assert.deepEqual(structuredClone(f.store.get(id)),snapshot);
 assert(await f.K.call('data.artifacts.remove',{id},{source:'view'}));
 assert(!f.store.hasProtectedAcquisition());
 await f.K.call('data.artifacts.remove',{id:'ordinary'},{source:'mcp'});
});
test('host origin and classification only restrict; unrelated metadata and intentional synthetic marker do not bind',()=>{
 const f=fixture();
 f.store.add(f.raw('mis','stock-unrelated'));
 f.store.add(f.raw('fake','dkts:kxci:wrong'));
 f.store.add(f.raw('sim','dkts:kxci:sim',{synthetic:true}));
 assert(!f.store.hasProtectedAcquisition());
 const real=f.ordinary('dkts:kxci:host');
 f.store.add(real);assert(!f.store.hasProtectedAcquisition(real.id));
 f.store.publish(real,{},'dkts-kxci-publish');
 assert(f.store.hasProtectedAcquisition(real.id));
 f.store.upsert(f.ordinary(real.id));assert(f.store.hasProtectedAcquisition(real.id));
 f.store.clear();assert(!f.store.hasProtectedAcquisition());
});
test('async workflow owner rechecks current protected acquisition before publication',async()=>{
 const f=fixture();let entered,release;
 const started=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 f.w.DKDSWorkflow={run:async(_recipe,_options,{publish})=>{entered();await wait;await publish([f.ordinary('derived')],()=>{});return {id:'x',outputs:{}};}};
 const pending=f.K.call('workflow.run',{recipe:{}},{source:'mcp'});
 await started;const r=f.raw();f.store.add(r);const original=structuredClone(f.store.get(r.id));release();
 await assert.rejects(pending,blocked);
 assert(!f.store.has('derived'));assert.deepEqual(structuredClone(f.store.get(r.id)),original);
});
