'use strict';
// Core data model + real versioned reference handlers, no native file picker,
// no fixture on disk, no network, no calls to a provider.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {webcrypto,createHash}=require('node:crypto');
const source=name=>fs.readFileSync('src/'+name+'.js','utf8');
function setup(){
  const state={},window={},writes=[];
  let generation=0;
  const modules={'./context':{state},'./foundation':{setStatus(){}}};
  const context=vm.createContext({crypto:webcrypto,window,TextDecoder,structuredClone,
    require(key){if(modules[key])return modules[key];throw Error(key);}});
  const run=name=>vm.runInContext('(()=>{'+source(name)+'\n})();',context,{filename:name});
  run('core/data/artifact-store');
  run('core/data/model');
  run('core/host/io-runtime');
  for(const id of ['document-reader','document-session','project-references']){
    context.module={exports:{}};
    run('app/modules/'+id);modules['./'+id]=context.module.exports;
  }
  const D=window.DKDSData,store=state.artifactStore=D.createStore(),references=modules['./project-references'];
  function captureProjectScope(){const previous=generation;return ()=>generation===previous;}
  const artifacts={captureWorkflowScope(){
    return {current:captureProjectScope(),publish(rows,label,guard){
      guard();store.batch(api=>rows.forEach(row=>api.add(row)));writes.push({label,rows});
    }};
  }};
  references.configure({projectTabs:{captureProjectScope},artifacts});
  const session=file=>modules['./document-session'].openDocumentSession({store,file,artifacts,references});
  return {window,D,store,writes,references,session,remount:()=>{generation+=2;}};
}
function asFile(body,name='sample.txt'){
  const bytes=Buffer.from(body);
  return {name,size:bytes.length,arrayBuffer:async()=>Uint8Array.from(bytes).buffer};
}
function original(x){
  x.store.add(x.D.createTable({id:'original',name:'Source',source:{path:'never-send-source-path'},
    metadata:{connection:'never-send-this'},columns:[
      {id:'X-id',key:'X',unit:'pA',values:[1.0000000000000002,null,3],metadata:{password:'not-in-payload'}},
      {id:'Z-id',key:'Unselected-column',values:[888,999,111]}]}));
  return {id:'original',artifactRevision:x.store.artifactRevision('original'),columns:['X-id'],first:1,last:2};
}
test('Document search and revision: exact UTF-8 blocks, successive occurrences, metadata-only saved refs and stale mounts',async()=>{
  const x=setup(),body='note one and note two'+' '.repeat(6000)+'第三块内容',s=x.session(asFile(body,'D:\\private\\report.txt'));
  const first=await s.reader.find('note'),next=await s.reader.find('note',1,undefined,undefined,first.match+4);
  assert.equal(first.number,1);assert(next.match>first.match);
  const selected=await s.reader.find('第三块');
  assert.equal(selected.number,2);assert.equal(selected.total,2);
  assert.equal(selected.source,'utf8-chunk');
  assert.equal(selected.sha256,createHash('sha256').update(body).digest('hex'));
  assert.equal(x.writes.length,0);
  await assert.rejects(s.reader.read(3),/1 到 2/);
  await assert.rejects(s.reader.find('unknown'),/未在/);
  await assert.rejects(s.reader.find('note',1,()=>false),/停止/);
  const ref=await s.remember(selected);
  assert(ref.created);assert(!(await s.remember(selected)).created);
  const cat=x.references.catalog({query:'report.txt'});
  assert.equal(cat.items.length,1);
  assert.equal(cat.items[0].id,ref.id);assert.equal(cat.items[0].locator.number,2);
  assert.equal(cat.items[0].locator.verified,false);
  const serialized=JSON.stringify(x.D.serializeStore(x.store));
  assert(!/private|第三块内容|note one and note two/.test(serialized));
  const revised=x.session(asFile('Different revision','report.txt'));
  assert.notEqual((await revised.remember()).id,ref.id);
  assert.equal(x.references.catalog().items.length,2);
  assert.equal(x.references.catalog({query:selected.sha256.slice(0,16)}).items.length,1);
  const grant={scope:cat.scope,items:[cat.items[0]]};
  assert.equal(x.references.listForKernel({},{source:'ai-agent',referenceGrant:grant}).items.length,1);
  x.remount();
  await assert.rejects(s.reader.read(1),/工程/);await assert.rejects(s.remember(),/工程/);
  assert.throws(()=>x.references.validateGrant(grant),{code:'DOCUMENT_REFERENCE_SCOPE_CHANGED'});
});
test('Bounded selected column values retain precision, units and nulls, never source metadata; stale range does not save',async()=>{
  const x=setup(),selection=original(x),s=x.session(asFile('unsent document'));
  const preview=s.preview(selection);
  assert.equal(preview.data.columns[0].unit,'pA');
  assert.deepEqual(structuredClone(preview.data.columns[0].values),[1.0000000000000002,null]);
  assert.equal(preview.data.sample,'none');
  assert.equal(preview.data.first,1);assert.equal(preview.data.last,2);
  assert.equal(preview.data.totalRows,3);assert.equal(preview.data.totalColumns,2);
  assert(!/never-send|not-in-payload|999|Unselected/.test(JSON.stringify(preview)));
  for(const bad of [{first:0},{last:4},{last:257},{columns:[]},{columns:['X-id','X-id']},{columns:['missing']},{artifactRevision:-1}])
    assert.throws(()=>s.preview({...selection,...bad}));
  const turn=await s.transfer({selection});
  const same=x.store.get('original');
  same.columns[0].values[0]=4;
  x.store.upsert(same);
  assert.throws(()=>turn.verify(),/版本/);
  assert.throws(()=>turn.saveResult({text:'failed'}),/版本/);
  assert.equal(x.writes.length,0);assert.equal(x.store.size(),1);
  await assert.rejects(s.transfer({selection}),/更改/);
});
test('Save is one owner transaction with new IDs, exact provenance, no overwrite; project replacement invalidates replies',async()=>{
  const x=setup(),selection=original(x),s=x.session(asFile('unselected raw document'));
  const initial=x.store.get('original'),step=await s.transfer({selection});
  const result={provider:'demo',model:'test',text:JSON.stringify({summary:'Result',columns:['V (mV)','T [s]','Label'],
    rows:[[1.0000000000000002,null,'A'],[2.0000000000000004,0.5,'B']]})};
  const saved=step.saveResult(result);
  assert.notEqual(saved.id,'original');assert.equal(x.writes.length,1);assert.equal(x.writes[0].rows.length,2);
  const row=x.store.get(saved.id);
  assert.equal(row.columns[0].unit,'mV');assert.equal(row.columns[0].values[0],1.0000000000000002);
  assert.equal(row.columns[1].unit,'s');assert(Number.isNaN(row.columns[1].values[0]));
  assert.equal(row.columns[2].dtype,'string');
  assert.equal(row.metadata.aiDocument.source.table.artifactRevision,selection.artifactRevision);
  assert.equal(row.metadata.aiDocument.verifiedComputation,false);
  assert.equal(row.metadata.agentGenerated,true);assert.equal(row.metadata.importedSource,false);
  assert.equal(row.lineage.role,'derived');assert.equal(row.source.type,'ai-generated');
  assert(row.lineage.parents.includes('original'));
  assert.equal(row.metadata.aiDocument.provider,'demo');
  assert.equal(row.metadata.aiDocument.model,'test');
  const restored=x.D.restoreStore(x.D.serializeStore(x.store));
  assert.deepEqual(structuredClone(restored.get(row.id)),structuredClone(row));
  assert.deepEqual(x.store.get('original'),initial);
  assert(!JSON.stringify(x.D.serializeStore(x.store)).includes('unselected raw document'));
  assert.notEqual(step.saveResult(result).id,saved.id);
  assert.equal(x.writes[1].rows.length,1);
  x.remount();
  assert.throws(()=>step.saveResult(result),/变化/);
  assert.equal(x.writes.length,2);
});
test('Native CSV and Markdown/JSON outputs support mixed text, raw lexical identifiers and code evidence; malformed data never writes',async()=>{
  const x=setup();x.window.d3=await import('d3');
  const step=await x.session(null).transfer();
  const result={name:'results.csv',text:'ID,Field (T),Notes\n0001,3.5,"abc,de"\n0002,2.2,"hello\nworld"',
    compute:{verified:true,calls:[{code:'synthetic result only',status:'completed'}]}};
  const table=x.store.get(step.saveResult(result).id);
  assert.deepEqual(structuredClone(table.columns[0].values),['0001','0002']);
  assert.deepEqual(structuredClone(table.columns[1].values),[3.5,2.2]);
  assert.equal(table.columns[2].values[1],'hello\nworld');
  assert.equal(table.metadata.aiDocument.verifiedComputation,true);
  assert.equal(table.metadata.aiDocument.calls[0].code,'synthetic result only');
  const report=x.store.get(step.saveResult({text:'An explanation.'}).id);
  assert.equal(report.columns[0].values[0],'An explanation.');
  const markdown=x.store.get(step.saveResult({text:'Report\n| a (s) | b |\n| --- | --- |\n| 1 | 3.141592653589793 |'}).id);
  assert.equal(markdown.columns[1].values[0],Math.PI);
  assert.equal(markdown.metadata.aiDocument.format,'markdown-table');
  assert.throws(()=>step.saveResult({name:'x.csv',text:'one,two\n3,4,5'}),/列数/);
  assert.throws(()=>step.saveResult({name:'x.csv',text:'one,two\n3,"x'}),/quote/);
  assert.equal(x.writes.length,3);
});
test('Late source reads / A→B→A, wrong byte count and a false PDF page grant never publish',async()=>{
  const x=setup();let finish;
  const s=x.session({name:'delayed.txt',size:3,arrayBuffer:()=>new Promise(resolve=>{finish=resolve;})});
  const work=s.remember();
  x.remount();finish(new Uint8Array([1,2,3]).buffer);
  await assert.rejects(work,/工程/);
  const wrong=x.session({...asFile('test'),size:8});
  await assert.rejects(wrong.transfer(),/已改变/);
  const other=x.session(asFile('A'));
  await assert.rejects(other.transfer({excerpt:{number:9,sha256:'wrong'}}),/版本/);
  other.close();
  await assert.rejects(other.transfer(),/工程/);
  assert.equal(x.writes.length,0);
});


test('Provider image keeps encoded bytes, source IDs and decoded-channel labeling; prose schema is a report',async()=>{
  const x=setup(),selection=original(x),step=await x.session(null).transfer({selection});
  const base64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6wNgAAAAASUVORK5CYII=';
  const bytes=Buffer.from(base64,'base64'),sha256=require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const result={name:'chart.png',mime:'image/png',width:1,height:1,base64,size:bytes.length,sha256};
  const image=x.store.get(step.saveResult(result).id);
  assert.equal(image.kind,'data.image');assert.equal(image.data.base64,base64);
  assert.equal(image.metadata.encodedFile.channelInterpretation,'decoded-rgba8');
  assert.equal(image.metadata.encodedFile.sha256,sha256);assert(image.lineage.parents.includes('original'));
  assert.throws(()=>step.saveResult({...result,width:0}),/尺寸/);
  const report=x.store.get(step.saveResult({text:JSON.stringify({summary:'Real report',columns:[],rows:[]})}).id);
  assert.equal(report.columns[0].values[0],'Real report');assert.equal(x.writes.length,2);
});
