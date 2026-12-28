'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');

function fixture(){
  const context=vm.createContext({window:{},console,structuredClone,queueMicrotask});
  for(const p of ['src/core/data/edit-memory.js','src/core/data/artifact-store.js','src/core/data/model.js'])vm.runInContext(read(p),context,{filename:p});
  return context.window;
}
const plain=x=>structuredClone(x);

test('the private Store is a separate under-cap source, loaded before the public Model',()=>{
  const model=read('src/core/data/model.js'),store=read('src/core/data/artifact-store.js'),html=read('src/index.html');
  assert(Buffer.byteLength(model)<48*1024);assert(Buffer.byteLength(store)<48*1024);
  assert(!model.includes('function createStore(initial=[])'));
  assert(store.includes('function createStore(initial=[])'));
  assert(html.indexOf('src="core/data/artifact-store.js"')>=0&&html.indexOf('src="core/data/artifact-store.js"')<html.indexOf('src="core/data/model.js"'));
  const w=fixture();
  assert(Object.isFrozen(w.DKDSArtifactStoreFactory));
  assert.equal(typeof w.DKDSData.createStore,'function');
  assert.equal(typeof w.DKDSData.restoreStore,'function');
  const a=w.DKDSData.createStore(),b=w.DKDSData.createStore();
  a.add(w.DKDSData.createAnalysisResult({id:'a'}));
  assert.equal(b.has('a'),false);
});

test('actual extracted Store preserves detached data, exact owner reads, privacy headers and edit/save/restore state',async()=>{
  const D=fixture().DKDSData;
  const row=D.createTable({id:'retained',name:'Synthetic table',semanticType:'science.transport.iv',
    metadata:{instrument:'KI4200A',rawInstrumentResponse:true,acquisition:{provenance:'source',runId:'fixture-run'},dktsRun:{provenance:'kxci-native-acquisition'},
      dktsScope:{pageId:'p',routineId:'r',settingsSummary:'never leak'}},
    columns:[
      {id:'private-id',key:'public-id',dtype:'float64',values:[91,92,93],metadata:{visibility:'private'}},
      {id:'public-id',key:'signal',dtype:'float64',values:[0,-0,NaN],metadata:{scientificOutput:{visibility:'public',kind:'measured'}}}
    ]});
  const original=plain(row),store=D.createStore([row]);
  assert.throws(()=>store.add(row),/already exists/);
  const copy=store.get(row.id);copy.columns[0].values[0]=555;
  assert.equal(store.get(row.id).columns[0].values[0],91);
  assert.deepEqual(plain(row),original);
  const headers=plain(store.listReadOnlyTableHeaders());
  assert.equal(headers.length,1);assert.equal(headers[0].columns[0].private,true);assert.equal(headers[0].columns[1].private,false);
  assert.equal('values' in headers[0].columns[0],false);
  const candidate=plain(store.readOnlyCommittedTableCandidate(row.id));
  assert.equal(candidate.type,'dkts-legacy');
  assert.deepEqual(candidate.workflowScope,{pageId:'p',routineId:'r'});
  assert.equal(JSON.stringify(candidate).includes('never leak'),false);
  assert.equal(candidate.columns[1].publicMeasurement,true);
  const rev=store.artifactRevision(row.id);
  const range=plain(store.readColumnRangeByExactId(row.id,'public-id',{start:0,limit:3,revision:rev}));
  assert.equal(range.owner.columnId,'public-id');assert.deepEqual(range.values,[0,-0,NaN]);assert.equal(store.readColumnRangeByExactId(row.id,'signal',{start:0,limit:3,revision:rev}),null);
  assert.equal(store.readColumnRangeByExactId(row.id,'public-id',{start:0,limit:101,revision:rev}),null);
  const page=plain(store.readOnlyTableIndexPage());assert.equal(page.total,1);
  const checkpoint=store.capturePersistedData(true);assert.equal(store.matchesPersistedData(checkpoint),true);
  const commits=[],unsub=store.onReadOnlyTableCommits(row=>commits.push(plain(row)));
  const buffer=store.columnBuffer(row.id,'public-id');
  // Ordinary aliases deliberately select the first matching key. Edit the
  // physical public column through its unambiguous key; exact read above
  // retains the separate owner boundary for duplicate alias names.
  const publicBuffer=store.columnBuffer(row.id,'signal'),capture={};
  assert.equal(buffer.owner.columnId,'private-id');
  const change=store.transactColumn(publicBuffer,draft=>{draft[0]=42;},{label:'synthetic edit'},capture);
  assert.equal(change.changed,true);assert.equal(store.matchesPersistedData(checkpoint),false);
  assert.equal(store.readColumnRangeByExactId(row.id,'public-id',{start:0,limit:3,revision:rev}),null);
  assert.equal(store.readOnlyTableIndexPage({revision:page.revision}),null);
  assert.equal(store.replayColumnChange(capture.change,false),true);
  assert.equal(store.matchesPersistedData(checkpoint),true);
  const saved=plain(D.serializeStore(store));assert.deepEqual(plain(D.serializeStore(D.restoreStore(saved))),saved);
  const result=store.publish(row,{dedupe:false},'dkts-kxci-publish');
  assert.equal(result.changed,true);assert.equal(store.readOnlyCommittedTableCandidate(row.id).type,'dkts-committed');
  await Promise.resolve();assert.equal(commits.length,1);
  assert.equal(commits[0].reset,false);assert.deepEqual(commits[0].changes.map(row=>row.id),['retained']);
  unsub();assert.deepEqual(plain(row),original);
});

test('exact append-only native acquisition publication refuses same-ID scientific differences and preserves ordinary editing',async()=>{
 const D=fixture().DKDSData,store=D.createStore(),id='dkts:kxci:dkts-routine-paired-'+'a'.repeat(32);
 const raw=D.createTable({id,name:'old acquisition',semanticType:'science.transport.iv',
  metadata:{instrument:'KI4200A',rawInstrumentResponse:true,acquisition:{provenance:'source',runId:id.slice('dkts:kxci:'.length)},dktsRun:{provenance:'kxci-native-acquisition'}},
  columns:[{key:'raw',dtype:'float64',values:[7,-0,NaN]}]});
 assert.equal(store.publish(raw,{appendOnly:true},'dkts-kxci-publish').changed,true);
 const old=plain(store.get(id)),rev=store.artifactRevision(id);let events=0;store.onChange(()=>events++);
 assert.equal(store.publish({...raw,createdAt:'retry'},{appendOnly:true,dedupe:false},'dkts-kxci-publish').changed,false);
 const sameHash=plain(raw);sameHash.columns[0].values[1]=0;
 assert.equal(D.fingerprintArtifact(raw),D.fingerprintArtifact(sameHash));
 assert.throws(()=>store.publish(sameHash,{appendOnly:true},'dkts-kxci-publish'),/Append-only artifact identity conflict/);
 const meta=plain(raw);meta.metadata.extra='different';assert.throws(()=>store.publish(meta,{appendOnly:true}),/Append-only artifact identity conflict/);
 assert.deepEqual(plain(store.get(id)),old);assert.equal(store.artifactRevision(id),rev);assert.equal(events,0);
 const next=D.createTable({id:'new-paired-raw',columns:[{key:'x',values:[2]}]});assert.equal(store.publish(next,{appendOnly:true}).changed,true);
 assert(Object.is(store.get(id).columns[0].values[1],-0));
 const manual=plain(raw);manual.columns[0].values[0]=42;
 assert.equal(store.publish(manual).changed,true);assert.equal(store.get(id).columns[0].values[0],42);
});
