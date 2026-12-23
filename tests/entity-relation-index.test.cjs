'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const file=path.join(__dirname,'../src/core/data/entity-runtime.js'),code=fs.readFileSync(file,'utf8');
function registry(){const win={};vm.runInNewContext(code,{window:win,structuredClone,console});return new win.DKDSEntities.EntityRegistry();}
const child=(r,id)=>Array.from(r.childrenOf(id),v=>v.id);
test('append-only graphs update only new edges: immediately-visible inside a transaction; original batch/revision/listener semantics',()=>{
 const r=registry();let scans=0;const scan=r.rebuildRelations.bind(r);r.rebuildRelations=()=>{scans++;scan();};
 const observed=[];r.onChange(e=>observed.push([e.type,e.changes?.length||0,child(r,'p').length]));
 r.transact(()=>{r.upsert({id:'p'});for(let i=0;i<12000;i++)r.upsert({id:'n'+i,parents:['p'],metadata:{sequence:i}});assert.equal(child(r,'p').length,12000);});
 assert.equal(scans,0);assert.deepEqual(observed,[['batch',12001,12000]]);assert.equal(r.revision,12002);
 const last=r.upsert({id:'n11999',metadata:{sequence:11999}});assert.equal(scans,0);assert.equal(last.revision,0);assert.equal(observed.length,1);
 r.upsert({id:'n0',label:'edited',value:4});assert.equal(scans,0);assert.equal(child(r,'p')[0],'n0');
});
test('sibling order, multiple parents, orphan links, remove/reinsert, cycles and owner cleanup keep full-rebuild semantics',()=>{
 const a=registry(),b=registry();const insert=(v)=>{a.upsert(v);b.upsert(v);b.rebuildRelations();};
 const verify=()=>{for(const p of ['left','right','dead','x','y','z','lonely']){assert.deepEqual(child(a,p),child(b,p));assert.deepEqual(Array.from(a.childrenOf(p,{deep:true}),r=>r.id),Array.from(b.childrenOf(p,{deep:true}),r=>r.id));}};
 insert({id:'x',owner:'plugin',parents:['left']});insert({id:'y',owner:'plugin',parents:['right']});insert({id:'z',owner:'keep',parents:['right','left']});verify();
 insert({id:'x',owner:'plugin',parents:['right','dead']});verify();assert.deepEqual(child(a,'right'),['x','y','z']);
 insert({id:'x',owner:'plugin',parents:['dead','right']});verify();insert({id:'dead',owner:'keep',parents:['x']});verify();
 insert({id:'lonely',metadata:{artifactProjected:true,artifactKind:'data.table'},owner:'plugin'});verify();
 for(const r of [a,b]){r.remove('dead');r.remove('y');}verify();insert({id:'y',owner:'keep',parents:['right']});verify();
 a.removeOwner('plugin');b.removeOwner('plugin');verify();assert.equal(a.get('lonely').owner,'core.data');
});
