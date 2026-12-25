'use strict';
// Exercise the real host adapter and its actual detached Artifact Store.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(process.env.DKDS_CATALOG_TEST_ROOT||path.join(__dirname,'..'));
const hostPath=process.env.DKDS_CATALOG_TEST_HOST||path.join(root,'src/app/modules/data-artifact-host.js');
const window={},context=vm.createContext({window,structuredClone,console});
function readModel(rel){vm.runInContext(fs.readFileSync(path.join(root,rel),'utf8'),context,{filename:rel});}
readModel('src/core/data/edit-memory.js');readModel('src/core/data/artifact-store.js');readModel('src/core/data/model.js');readModel('src/core/data/source-catalog.js');
const D=window.DKDSData,state={},unknown={id:'ext-artifact',kind:'data.experimental',name:'Future source',rowCount:17,metadata:{importedSource:true,dataAssignments:['ext']},acquisition:{runId:'external',sequenceIndex:1}};
const create=(id,metadata,extras={})=>D.createTable({id,name:'Measurement '+id,source:{name:'source '+id,path:id+'.csv',acquisition:{runId:'source',sequenceIndex:1}},columns:[{key:'x',name:'X',dtype:'float64',values:[0,2,3]},{key:'y',dtype:'float64',values:[3,7,NaN]}],metadata:{importedSource:true,seriesPath:id+'-path',vg:'4.2',...metadata},...extras});
const raw=Float64Array.from({length:90000},(_,i)=>i===73?NaN:i),store=D.createStore();
store.add(D.createTable({id:'dkts:kxci:synthetic',name:'not imported',columns:[{key:'X',dtype:'float64',values:raw},{key:'Y',dtype:'float64',values:raw}]}));
store.add(create('default',{dataType:'science.transport.iv'}));
store.add(create('assigned',{dataAssignments:['4200','x'],excluded:true,importerId:'other',acquisition:{runId:'metadata',sequenceIndex:9,parentSequenceIndex:2,provenance:'import-batch'}},{transient:true}));
store.add(create('none',{dataAssignments:[]}));
store.add(unknown);
store.add(D.createTable({id:'empty-source',metadata:{importedSource:true,dataAssignments:['4200']},columns:[{key:'x',values:[]},{key:'y1',values:[]},{key:'y2',values:[]}]}));
store.add(D.createTable({id:'two-signal-source',metadata:{importedSource:true,dataAssignments:['4200']},columns:[{key:'x',values:[0,1]},{key:'y1',values:[2,3]},{key:'y2',values:[NaN,9]}]}));
store.add(D.createSeries({id:'series',x:[1,2,3],y:[9,8,7],metadata:{importedSource:true,dataAssignments:['4200']}}));
const fakeRequire=id=>id==='./context'?{state,$:()=>null}:id==='./foundation'?{}:require(id),mod={exports:{}};
vm.runInNewContext(fs.readFileSync(hostPath,'utf8'),{require:fakeRequire,module:mod,window,console},{filename:hostPath});
const adapter=mod.exports.dataSourceHostApi(),counts={list:0,catalog:0,gets:[]};
state.artifactStore={...store,list:(...args)=>{counts.list++;return store.list(...args);},get:id=>{counts.gets.push(id);return store.get(id);},listMetadata:(...args)=>{counts.catalog++;return store.listMetadata(...args);}};
const simple=x=>JSON.parse(JSON.stringify(x));
const rows=simple(adapter.list({consumer:'4200'}));assert.strictEqual(counts.list,0,'a source descriptor must not clone any full tables or unrelated native data');
assert.strictEqual(counts.catalog,1);assert.deepStrictEqual(counts.gets,[]);
assert.deepStrictEqual(rows.map(row=>[row.artifactId,row.points,row.excluded]),[['default',3,false],['assigned',3,true],['empty-source',0,false],['two-signal-source',2,false],['series',3,false]]);
assert.deepStrictEqual(rows[1],{
 path:'assigned-path',name:'Measurement assigned',sourcePath:'assigned.csv',sourceName:'source assigned',vg:4.2,points:3,excluded:true,assignments:['4200','x'],
 semanticType:'',kind:'data.table',importerId:'other',artifactId:'assigned',
 acquisition:{runId:'metadata',sequenceIndex:9,parentSequenceIndex:2,provenance:'import-batch'}
});
assert.strictEqual(rows[0].semanticType,'science.transport.iv');
const independent=adapter.list({pluginId:'4200'});independent[1].assignments.push('unexpected');independent[1].acquisition.runId='tampered';
assert.deepStrictEqual(simple(adapter.list({consumer:'4200'})),rows,'each result is detached and safe to edit');
assert.deepStrictEqual(counts.gets,[]);
const all=simple(adapter.list());assert.deepStrictEqual(all.map(row=>[row.artifactId,row.points]),[['default',3],['assigned',3],['none',3],['ext-artifact',17],['empty-source',0],['two-signal-source',2],['series',3]]);
assert.deepStrictEqual(counts.gets,['ext-artifact'],'an unusual supported by legacy metadata uses only that object, not all data');
const owned=window.DKDSSourceCatalog.createReadOnly({storeFor:()=>state.artifactStore,acquisitionFor:D.acquisitionMetadata,owner:'4200',includeTransient:false,metadataOnly:true});
assert.deepStrictEqual(simple(owned.list({consumer:'ext'})).map(row=>row.artifactId),['default','empty-source','two-signal-source','series'],'owner cannot switch consumer identity or read transient/imported elsewhere');
assert.deepStrictEqual(simple(owned.acquisitionOrder({artifactIds:['assigned','default','ext-artifact','none']})).map(row=>row.artifactId),['default'],'order is visible only for exact owned source');
assert.deepStrictEqual(Object.keys(owned),['list','acquisitionOrder'],'no mutation or generic capability exposed');
assert.strictEqual(counts.list,0);assert.deepStrictEqual(counts.gets,['ext-artifact'],'owner catalog/order do not materialize payloads');

const top=simple(adapter.list({consumer:'ext'}));assert.deepStrictEqual(top.map(row=>row.artifactId),['default','ext-artifact']);
state.artifactStore={...state.artifactStore,listMetadata:undefined};
assert.deepStrictEqual(simple(owned.list()),[],'native missing catalog fails closed');
assert.deepStrictEqual(simple(owned.acquisitionOrder()),[],'native never materializes full catalog fallback');
assert.deepStrictEqual(simple(adapter.list({pluginId:'4200'})),rows,'a store without the metadata API still uses the compatible old list path');
assert.deepStrictEqual(simple(adapter.list()),all,'metadata and old path are byte-for-byte equivalent for display rows');
assert.strictEqual(store.readColumnRange('dkts:kxci:synthetic','X',{start:73,limit:2}).values[1],74);
assert(Number.isNaN(store.readColumnRange('dkts:kxci:synthetic','X',{start:73,limit:1}).values[0]));
console.log('Source list PASS: exact detached descriptors, consumer/order rules and no full-row reads for large standard datasets.');
