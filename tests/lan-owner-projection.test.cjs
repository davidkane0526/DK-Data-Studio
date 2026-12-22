'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createOwnerProjection}=require('../src/app/modules/lan-owner-projection');
const window={};vm.runInNewContext(fs.readFileSync(require.resolve('../src/core/data/model.js'),'utf8'),{window,queueMicrotask});
const serial=value=>JSON.parse(JSON.stringify(value));
test('reads real Store metadata and bounds selected numeric history, denies late scopes',()=>{
 const data=window.DKDSData,store=data.createStore();
 const artifact=data.createTable({id:'table',columns:[
  {id:'real',key:'Id',values:[1,-2,NaN,4]}, {id:'bad',key:'rawCommand',values:[9,9,9,9]},
  {id:'text',key:'notes',dtype:'string',values:['private','private','private','private']}
 ],metadata:{opaque:'never emit'}});
 store.upsert(artifact);store.upsert(data.createTable({id:'transient',transient:true,columns:[{key:'I',values:[1]}]}));
 const snapshot={projectId:'A',tabId:'tab-a',mount:1};
 let scope={...snapshot}, live=true;
 const read=[];
 const owner=createOwnerProjection({readScope:()=>scope,store:{listReadOnlyTableHeaders:o=>store.listReadOnlyTableHeaders(o),
  artifactRevision:id=>store.artifactRevision(id),readColumnRangeByExactId:(...args)=>{read.push(args);return store.readColumnRangeByExactId(...args);}},
  current:()=>live,settings:()=>({routines:[{id:'f',name:'Flow'}],pages:[
   {id:'p',routineId:'f',template:'smu-list-pulse',kind:'time'}, {id:'q',kind:'dc'}],secrets:'never emit'})});
 const cat=owner.catalog();assert.equal(cat.tables.length,1);
 assert.equal(cat.workflows[0].pages[0].testType,'smu-list-pulse');
 assert.equal(cat.workflows[1].pages[0].id,'q');assert.equal(read.length,0);
 assert.doesNotMatch(JSON.stringify(cat),/opaque|private|rawCommand|secrets|values|transient/);
 const t=cat.tables[0];assert.equal(t.omittedColumnCount,2);
 assert.deepEqual(serial(owner.tableHeader(t.id)),serial(t));
 assert.equal(owner.tableHeader("transient"),null);
 const q={artifactId:t.id,revision:t.revision,start:1,limit:100};
 assert.deepEqual(serial(owner.range(q).values),[[-2],[null],[4]]);
 assert.equal(read.length,1);assert.equal(read[0][2].limit,3);
 assert.equal(owner.range({...q,revision:t.revision+1}),null);
 assert.equal(owner.range({...q,limit:101}),null);
 assert.equal(owner.range({...q,start:4}).values.length,0);
 scope={...snapshot,mount:3};assert.equal(owner.range(q),null);assert.equal(owner.catalog(),null);assert.equal(owner.tableHeader(t.id),null);
 scope={...snapshot};live=false;assert.equal(owner.range(q),null);
});

test('private key alias cannot impersonate public exact ID; duplicate IDs are never projected',()=>{
 const data=window.DKDSData,store=data.createStore();
 const sample=columns=>data.createTable({id:'measurement',columns});
 store.upsert(sample([
  {id:'rawCommand',key:'real',values:[9]},
  {id:'real',key:'Id',values:[1]}
 ]));
 const provider=createOwnerProjection({store,readScope:()=>({projectId:'P',tabId:'T',mount:1}),current:()=>true,settings:()=>null});
 const projected=provider.catalog().tables[0];
 const range={artifactId:'measurement',revision:projected.revision,start:0,limit:1};
 assert.equal(store.readColumnRange('measurement','real',{start:0,limit:1}).values[0],9,'ordinary alias semantics unchanged');
 assert.deepEqual(serial(provider.range(range).values),[[1]]);
 assert.equal(store.readColumnRangeByExactId('measurement','Id',range),null,'no key/name fallback');
 const duplicate=sample([{id:'real',key:'rawCommand',values:[9]},{id:'real',key:'Id',values:[1]}]);
 // The real store accepts the ambiguous historical record; the LAN view must not.
 store.upsert(duplicate);
 const revision=store.artifactRevision('measurement');
 assert.deepEqual(serial(provider.catalog().tables),[]);
 assert.equal(provider.range({...range,revision}),null);
 assert.equal(store.readColumnRangeByExactId('measurement','real',{...range,revision}),null);
});

test('actual unsaved Store coalesces commit metadata without materializing unrelated rows',async()=>{
 const data=window.DKDSData,store=data.createStore(),observed=[];
 const table=(v)=>data.createTable({id:'iv',columns:[{id:'v',key:'V',values:[v,v+1]}]});
 let generation=1;
 const owner=createOwnerProjection({store,readScope:()=>({projectId:'unsaved',tabId:'A',mount:generation}),current:()=>true,settings:()=>null});
 const unsubscribe=owner.watchCommittedTables(event=>observed.push(serial(event)));
 store.upsert(table(1));
 store.upsert(table(3));
 store.upsert(data.createTable({id:'transient',transient:true,columns:[{key:'I',values:[5]}]}));
 await new Promise(queueMicrotask);
 assert.deepEqual(observed,[{reset:false,changes:[{id:'iv',revision:2,removed:false}]}]);
 assert.deepEqual(serial(owner.range({artifactId:'iv',revision:2,start:0,limit:2}).values),[[3],[4]]);
 store.remove('iv');
 await new Promise(queueMicrotask);
 assert.deepEqual(observed[1],{reset:false,changes:[{id:'iv',revision:4,removed:true}]});
 assert.equal(owner.range({artifactId:'iv',revision:2,start:0,limit:1}),null);
 generation=2;
 store.upsert(table(9));
 await new Promise(queueMicrotask);
 assert.equal(observed.length,2);
 assert.equal(owner.catalog(),null);
 unsubscribe();
});

test('a committed table lifetime cannot be reused by a same-ID replacement, removal or resurrection',()=>{
 const data=window.DKDSData,store=data.createStore();
 const artifact=v=>data.createTable({id:'iv',columns:[{id:'d',key:'Vd',values:[v,v+1]}]});
 const head=()=>store.listReadOnlyTableHeaders({id:'iv',limit:1})[0];
 store.upsert(artifact(1));
 const first=head();
 assert.equal(first.lifetime,first.revision);
 store.transactColumn(store.columnBuffer('iv','d'),draft=>{draft[0]=7;});
 const edited=head();
 assert.equal(edited.lifetime,first.lifetime);
 assert.ok(edited.revision>first.revision);
 store.upsert(artifact(2));
 const replaced=head();
 assert.ok(replaced.lifetime>first.lifetime);
 store.remove('iv');
 assert.equal(head(),undefined);
 store.upsert(artifact(3));
 assert.ok(head().lifetime>replaced.lifetime);
 store.clear();
 store.upsert(artifact(4));
 assert.ok(head().lifetime>replaced.lifetime);
});
