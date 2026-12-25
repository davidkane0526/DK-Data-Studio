'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const {createCurrentProjectFollowerData:create}=require('./helpers/current-project-follower-data.cjs');
const context={console,structuredClone};context.window=context;
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/core/data/artifact-store.js'),'utf8'),context);vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/core/data/model.js'),'utf8'),context);
const D=context.DKDSData;
function fixture(){
  const artifact=D.createTable({id:'a',name:'Published run',columns:[
    {id:'x',dtype:'number',values:[0,-3,NaN,4],metadata:{secret:'column-secret'}},
    {id:'label',dtype:'string',values:['secret text','secret text','secret text','secret text']}
  ],metadata:{secret:'artifact-secret'}});
  const canonical=D.createStore([artifact,{...D.createTable({id:'transient',columns:[{id:'x',values:[77]}]}),transient:true}]);
  const reads=[];
  const store={listMetadata:canonical.listMetadata,artifactRevision:canonical.artifactRevision,readColumnRange(...args){reads.push(args);return canonical.readColumnRange(...args);}};
  let current={projectId:'P',tabId:'T',generation:'mount-1',store};
  const owner=()=>current;
  return {canonical,artifact,store,reads,owner,replace:patch=>current={...current,...patch},make:()=>create(owner)};
}
test('catalog uses canonical Core metadata, keeps only numeric descriptors and never reads rows',()=>{
  const f=fixture(),catalog=f.make().catalog();
  assert.equal(catalog.projectId,'P');
  assert.deepEqual(Array.from(catalog.tables,t=>t.id),['a']);
  assert.deepEqual(Array.from(catalog.tables[0].columns,c=>c.id),['x']);
  assert.equal(catalog.tables[0].omittedColumnCount,1);
  assert.equal(f.reads.length,0);assert.doesNotMatch(JSON.stringify(catalog),/secret|transient|mount|provenance/);
});
test('pages use a bounded Core column range, preserve signed values and represent gaps',()=>{
  const f=fixture(),p=f.make(),revision=f.canonical.artifactRevision('a');
  assert.deepEqual(p.rows({artifactId:'a',revision,start:1,limit:2}).values,[[-3],[null]]);
  assert.deepEqual(f.reads,[['a','x',{start:1,limit:2}]]);
  assert.throws(()=>p.rows({artifactId:'a',revision,start:0,limit:101}),/range/);
  assert.throws(()=>p.rows({artifactId:'a',revision:revision+1,start:0,limit:1}),/revision/);
  assert.throws(()=>p.rows({artifactId:'transient',revision,start:0,limit:1}),/revision/);
});
test('tab switch or remount cannot reuse a projection, including a switch during read',()=>{
  const f=fixture(),p=f.make(),revision=f.canonical.artifactRevision('a');
  const read=f.store.readColumnRange;
  f.store.readColumnRange=(...args)=>{const value=read(...args);f.replace({tabId:'other'});return value;};
  assert.throws(()=>p.rows({artifactId:'a',revision,start:0,limit:1}),/expired/);
  f.replace({tabId:'T',generation:'mount-2'});
  assert.throws(()=>p.catalog(),/expired/);
});
test('row read is rejected when the canonical Artifact changed during assembly',()=>{
  const f=fixture(),p=f.make(),revision=f.canonical.artifactRevision('a');
  const read=f.store.readColumnRange;
  f.store.readColumnRange=(...args)=>{const value=read(...args);f.canonical.upsert({...f.artifact,name:'changed'});return value;};
  assert.throws(()=>p.rows({artifactId:'a',revision,start:0,limit:1}),/revision/);
});

test('wide tables explicitly report omitted numeric columns and never read more than 32',()=>{
  const f=fixture();
  f.canonical.add(D.createTable({id:'wide',columns:Array.from({length:35},(_,i)=>({id:'c'+i,values:[i]}))}));
  const p=f.make(),wide=p.catalog().tables.find(t=>t.id==='wide');
  assert.equal(wide.columns.length,32);assert.equal(wide.omittedColumnCount,3);
  assert.equal(p.rows({artifactId:'wide',revision:wide.revision,start:0,limit:1}).values[0].length,32);
  assert.equal(f.reads.length,32);
});

test('explicit workflow descriptor owner projects only names, page type and stable IDs',()=>{
 const f=fixture();let rows=[{id:'flow',name:'Flow',secret:'private',pages:[{id:'test',name:'Measurement',testType:'Pulse',settings:{credential:'private'}}]}];
 const reader=()=>rows;f.replace({readWorkflowDescriptors:reader});const p=f.make();
 assert.deepEqual(p.catalog().workflows,[{id:'flow',name:'Flow',pages:[{id:'test',name:'Measurement',testType:'Pulse'}]}]);
 assert.doesNotMatch(JSON.stringify(p.catalog()),/private|credential/);
 rows=[{id:'flow',pages:[{id:'test',testType:'Pulse'},{id:'test',testType:'DC'}]}];
 assert.throws(()=>p.catalog(),/workflow page/);
 f.replace({readWorkflowDescriptors:()=>[]});assert.throws(()=>p.catalog(),/expired/);
});

test('descriptor labels never coerce arbitrary objects or accept sparse arrays and C1 controls',()=>{
 const f=fixture();let coerced=false,rows=[{id:'flow',name:{toString(){coerced=true;return 'private'}},pages:[]}];
 f.replace({readWorkflowDescriptors:()=>rows});const p=f.make();assert.throws(()=>p.catalog(),/Invalid desktop workflow/);assert.equal(coerced,false);
 rows=Array(1);assert.throws(()=>p.catalog(),/Invalid desktop workflow/);
 rows=[{id:'flow',pages:[{id:'page',testType:'\u0085'}]}];assert.throws(()=>p.catalog(),/workflow page/);
 rows=[{id:'flow',name:'name\u0085',pages:[{id:'page',testType:'Pulse'}]}];assert.equal(p.catalog().workflows[0].name,'name ');
});
