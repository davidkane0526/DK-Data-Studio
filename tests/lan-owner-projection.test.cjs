'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createOwnerProjection}=require('../src/app/modules/lan-owner-projection');
const window={},context=vm.createContext({window,queueMicrotask});
for(const file of ['table-owner-feed','model'])vm.runInContext(fs.readFileSync(require.resolve('../src/core/data/'+file+'.js'),'utf8'),context);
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

test('project-wide candidate paginates actual committed table index without hidden data or missing slots',()=>{
 const data=window.DKDSData,store=data.createStore();
 const add=(i,options={})=>store.upsert(data.createTable({id:'table-'+i,semanticType:'science.transport.iv',...options,metadata:{importedSource:true,importerId:'flexible-text'},lineage:{producer:'builtin.flexible-import'},columns:[
   {id:'v',key:options.private?'rawCommand':'Vd',unit:'V',role:'x',values:[i]}
 ]}));
 for(let i=0;i<19;i++)add(i,{private:i===2});
 add(100,{transient:true});
 let scope={projectId:'p',tabId:'t',mount:1};
 const owner=createOwnerProjection({store,readScope:()=>scope,current:()=>true,settings:()=>({
   routines:[{id:'r',name:'Procedure'}],pages:[{id:'page',routineId:'r',template:'pmu-smu-hybrid'}]})});
 const first=owner.committedIndexPage();
 assert.equal(first.total,19);assert.equal(first.nextOffset,8);assert.equal(first.omittedTableCount,1);
 assert.equal(first.tables.length,7);assert.doesNotMatch(JSON.stringify(first),/rawCommand|table-2"|table-100|values/);
 assert.equal(owner.workflowIndex().rows[0].test.testType,'pmu-smu-hybrid');
 const second=owner.committedIndexPage({offset:first.nextOffset,revision:first.revision});
 assert.equal(second.tables[0].id,'table-8');assert.equal(second.nextOffset,16);
 const third=owner.committedIndexPage({offset:second.nextOffset,revision:first.revision});
 assert.equal(third.tables.length,3);assert.equal(third.nextOffset,null);
 add(20,{transient:true});
 assert.equal(owner.committedIndexPage({offset:8,revision:first.revision}).tables[0].id,'table-8');
 add(21);
 assert.equal(owner.committedIndexPage({offset:8,revision:first.revision}),null);
 assert.equal(owner.committedIndexPage({offset:8}),null);
 scope={...scope,mount:2};
 assert.equal(owner.committedIndexPage(),null);
 assert.equal(owner.workflowIndex(),null);
});

test('future host-bound public signal and known legacy scientific channels retain values without raw protocol fields',()=>{
 const data=window.DKDSData,store=data.createStore();
 const make=(id)=>data.createTable({id,semanticType:'science.transport.iv',name:'label · settings secret',metadata:{
   instrument:'KI4200A',instrumentSerial:'private 4200 id',rawInstrumentResponse:true,dktsRun:{provenance:'kxci-native-acquisition'},
   acquisition:{provenance:'source',runId:'run-1'},dktsSettings:{password:'private string'}
 },columns:[
   {id:'custom',key:'sampleFlux',name:'Raw Flux 霍尔',unit:'Gy',role:'raw',metadata:{scientificOutput:{visibility:'public',kind:'measured'}},values:[-1,2]},
   {id:'vg',key:'gateVoltageV',name:'Vg',unit:'V',role:'raw',values:[-8,0]},
   {id:'rackId',key:'rackId',name:'Rack',unit:'',role:'group',metadata:{visibility:'private',scientificOutput:{visibility:'public',kind:'measured'}},values:[414,415]},
   {id:'known-private',key:'gateCurrentA',name:'Ig',unit:'A',role:'y',metadata:{scientificOutput:{visibility:'private'}},values:[910,911]},
   {id:'unknown-role',key:'unknownNumericSource',name:'Calibration',unit:'A',role:'measured',values:[115,116]},
   {id:'s',key:'instrumentSerial',name:'Instrument serial',role:'measured',values:[333,444]},
   {id:'cmd',key:'rawKxciResponse',role:'x',values:[999,999]}
 ]});
 store.upsert(make('legacy'));
 store.publish(make('new'),{},'dkts-kxci-publish');
 store.upsert(data.createTable({id:'unknown',semanticType:'science.measurement.table',columns:[{key:'Unknown',role:'measured',unit:'A',
   metadata:{scientificOutput:{visibility:'public',kind:'measured'}},values:[7]}]}));
 const withheld=make('private-table');withheld.metadata.visibility='private';store.publish(withheld,{},'dkts-kxci-publish');
 const owner=createOwnerProjection({store,readScope:()=>({projectId:'p',tabId:'t',mount:1}),current:()=>true,settings:()=>null});
 const page=owner.committedIndexPage();
 assert.deepEqual(serial(page.tables.map(t=>[t.id,t.classification,t.columns.map(c=>c.id)])),[
  ['legacy','dkts-legacy',['vg']],['new','dkts-committed',['custom','vg']]
 ]);
 assert.equal(page.omittedTableCount,2);assert.equal(page.legacyTableCount,1);
 assert.doesNotMatch(JSON.stringify(page),/secret|serial|password|rawKxci|settings|rackId|known-private|unknown-role|private-table/);
 const selected=owner.publicTableHeader('new');
 assert.equal(selected.omittedColumnCount,5);
 assert.equal(owner.publicTableHeader('private-table'),null);
 assert.equal(owner.publicTableHeader('unknown'),null);
 const cursor={artifactId:selected.id,lifetime:selected.lifetime,revision:selected.revision,start:0,limit:2};
 assert.deepEqual(serial(owner.publicTableRange(cursor).values),[[-1,-8],[2,0]]);
 store.upsert(make('new'));
 assert.equal(owner.publicTableRange(cursor),null);
});

test('workflow index traverses more than legacy caps and invalidates stale cursor',()=>{
 const data=window.DKDSData,store=data.createStore();let scope={projectId:'p',tabId:'t',mount:1};
 const settings={routines:Array.from({length:130},(_,i)=>({id:'r-'+i,name:'Routine '+i})),
   pages:Array.from({length:550},(_,i)=>({id:'p-'+i,routineId:'r-'+(i%130),template:'pmu-smu-hybrid'}))};
 settings.pages.push({id:'p-1',kind:'time'});
 const owner=createOwnerProjection({store,readScope:()=>scope,current:()=>true,settings:()=>settings});
 let page=owner.workflowIndex(),offset=page.nextOffset,count=page.rows.length;
 assert.equal(page.total,550);assert.equal(page.omitted,1);
 const revision=page.revision;
 while(offset!==null){page=owner.workflowIndex({offset,revision});assert.ok(page.rows.length<=32);count+=page.rows.length;offset=page.nextOffset;}
 assert.equal(count,550);
 settings.pages[543].template='smu-list-pulse';
 assert.equal(owner.workflowIndex({offset:32,revision}),null);
});

test('public workflow labels use bounded normalization and suppress recognizable paths and credentials',()=>{
 const data=window.DKDSData,store=data.createStore();
 const owner=createOwnerProjection({store,readScope:()=>({projectId:'p',tabId:'t',mount:1}),current:()=>true,settings:()=>({
   routines:[{id:'r',name:'C:\\Lab\\private'}],
   pages:[{id:'test',routineId:'r',name:'token=not-a-caption',template:'smu-list-pulse'},
    {id:'passed',routineId:'r',name:'正常显示的名称',template:'time'}]})});
 const page=owner.workflowIndex();
 assert.equal(page.rows[0].workflowName,'未命名流程');
 assert.equal(page.rows[0].test.name,'未命名测试');
 assert.equal(page.rows[1].test.name,'正常显示的名称');
 assert.doesNotMatch(JSON.stringify(page),/Lab|caption|token=/);
});

test('workflow cursor preserves the full uint32 revision through canonical JSON',()=>{
 const settings={routines:[{id:'f',name:'Fixture workflow'}],
  pages:Array.from({length:35},(_,i)=>({id:'test-'+i,routineId:'f',name:'Fixture test '+i,
    template:i===34?'pmu-smu-hybrid':'smu-list-pulse'}))};
 const owner=createOwnerProjection({store:window.DKDSData.createStore(),
  readScope:()=>({projectId:'p',tabId:'t',mount:1}),current:()=>true,settings:()=>settings});
 const first=JSON.stringify(owner.workflowIndex({offset:0,revision:null}));
 const page=JSON.parse(first);
 assert.equal(page.revision,4202990926);
 assert.match(first,/"revision":4202990926,/);
 assert.equal(page.rows.length,32);assert.equal(page.nextOffset,32);
 const second=JSON.parse(JSON.stringify(owner.workflowIndex({offset:32,revision:page.revision})));
 assert.equal(second.rows.length,3);assert.equal(second.rows[2].test.testType,'pmu-smu-hybrid');
 assert.equal(owner.workflowIndex({offset:32,revision:page.revision+1}),null);
});

test('committed results use only exact current public workflow names, retain measurements across rename and revoke',()=>{
 const data=window.DKDSData,store=data.createStore();
 const base={instrument:'KI4200A',rawInstrumentResponse:true,dktsRun:{provenance:'kxci-native-acquisition'},
  acquisition:{provenance:'source',runId:'run'},instrumentSerial:'PRIVATE_SERIAL',dktsSettings:{x:'PRIVATE_SETTINGS'}};
 const add=(id,pageId,routineId,extra={})=>store.publish(data.createTable({id,name:'PRIVATE_CAPTURED_TITLE',
  semanticType:'science.transport.iv',metadata:{...base,dktsScope:{pageId,routineId,pageName:'PRIVATE_CAPTURED_NAME',settingsSummary:'PRIVATE_SUMMARY'},...extra},
  columns:[{id:'vg',key:'gateVoltageV',name:'Vg',unit:'V',values:[-1,2]}]}),{},'dkts-kxci-publish');
 add('first','p1','r1');add('second','p2','r2');add('wrong','p1','r2');add('deleted','gone','r1');
 add('private','p1','r1',{visibility:'private'});add('protected-label','p3','r3');add('duplicate','p4','r1');
 let settingsReads=0,throws=false;
 let scope={projectId:'P',tabId:'T',mount:1},settings={
  routines:[{id:'r1',name:'Routine One'},{id:'r2',name:'Routine Two'},{id:'r3',name:'C:\\Laboratory\\archive'}],
  pages:[{id:'p1',routineId:'r1',name:'Same name',template:'smu-list-pulse'},
   {id:'p2',routineId:'r2',name:'Same name',template:'time'},
   {id:'p3',routineId:'r3',name:'token=private-name',template:'time'},
   {id:'p4',routineId:'r1',name:'Duplicate 1',template:'time'},
   {id:'p4',routineId:'r1',name:'Duplicate 2',template:'time'}]};
 const owner=createOwnerProjection({store,readScope:()=>scope,current:()=>true,settings:()=>{settingsReads++;if(throws)throw Error('temporary workflow failure');return settings;}});
 const initial=owner.committedIndexPage();const map=new Map(initial.tables.map(t=>[t.id,t]));
 assert.equal(map.get('first').name,'Routine One · Same name · 4200A');
 assert.equal(map.get('second').name,'Routine Two · Same name · 4200A');
 for(const id of ['wrong','deleted','duplicate'])assert.equal(map.get(id).name,'4200A 数值表');
 assert.ok(!map.has('private'));
 assert.equal(map.get('protected-label').name,'未命名流程 · 未命名测试 · 4200A');
 assert.doesNotMatch(JSON.stringify(initial),/PRIVATE_|Laboratory|token=|workflowScope|pageId|routineId/);
 const before=map.get('first'),range={artifactId:'first',lifetime:before.lifetime,revision:before.revision,start:0,limit:2};
 const original=serial(store.get('first'));
 assert.deepEqual(serial(owner.publicTableRange(range).values),[[-1],[2]]);
 settings.pages[0].name='Unsaved rename';
 const refreshed=owner.committedIndexPage().tables.find(t=>t.id==='first');
 assert.equal(refreshed.name,'Routine One · Unsaved rename · 4200A');
 assert.equal(refreshed.revision,before.revision);assert.equal(refreshed.lifetime,before.lifetime);
 const reads=settingsReads;
 assert.equal(owner.publicTableHeader('first').name,'4200A 数值表');
 assert.equal(owner.publicTableHeader('first').revision,refreshed.revision);
 assert.deepEqual(serial(owner.publicTableRange(range).values),[[-1],[2]]);
 assert.equal(settingsReads,reads,'immutable row authority does not serialize settings');
 assert.deepEqual(serial(store.get('first')),original);
 settings.routines.push({id:'r1',name:'Duplicate routine'});
 assert.equal(owner.committedIndexPage().tables.find(t=>t.id==='first').name,'4200A 数值表');
 settings=null;
 assert.equal(owner.committedIndexPage().tables.find(t=>t.id==='first').name,'4200A 数值表');
 throws=true;
 assert.equal(owner.committedIndexPage().tables.find(t=>t.id==='first').name,'4200A 数值表');
 scope={...scope,mount:2};
 assert.equal(owner.publicTableHeader('first'),null);
 assert.equal(owner.committedIndexPage(),null);
 assert.equal(owner.publicTableRange(range),null);
});

test('trusted owner-feed factory cannot be replaced after model startup',()=>{
 const local={},ctx=vm.createContext({window:local,queueMicrotask});
 for(const file of ['table-owner-feed','model'])vm.runInContext(fs.readFileSync(require.resolve('../src/core/data/'+file+'.js'),'utf8'),ctx);
 const desc=Object.getOwnPropertyDescriptor(local,'DKDSDataTableOwnerFactory');
 assert.equal(desc.writable,false);assert.equal(desc.configurable,false);assert.equal(desc.enumerable,false);
 let invoked=0;const substitute=()=>{invoked++;throw Error('Untrusted factory invoked');};
 assert.equal(Reflect.set(local,'DKDSDataTableOwnerFactory',substitute),false);
 assert.equal(Reflect.defineProperty(local,'DKDSDataTableOwnerFactory',{value:substitute}),false);
 const store=local.DKDSData.createStore();
 store.upsert(local.DKDSData.createTable({id:'fixture',columns:[{id:'v',key:'V',values:[1,2]}]}));
 assert.equal(store.listReadOnlyTableHeaders({id:'fixture'})[0].rowCount,2);
 assert.equal(invoked,0);
 // Pinning also protects later mounts if the companion was provided by an
 // older loader whose registration was mutable during bootstrap.
 const legacy={DKDSDataTableOwnerFactory:desc.value},legacyCtx=vm.createContext({window:legacy,queueMicrotask});
 vm.runInContext(fs.readFileSync(require.resolve('../src/core/data/model.js'),'utf8'),legacyCtx);
 legacy.DKDSDataTableOwnerFactory=substitute;
 assert.equal(typeof legacy.DKDSData.createStore().readOnlyTableIndexPage,'function');
 assert.equal(invoked,0);
});
