'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const test=require('node:test');
const {webcrypto}=require('node:crypto');

const storeSource=fs.readFileSync('src/core/data/artifact-store.js','utf8');
const modelSource=fs.readFileSync('src/core/data/model.js','utf8');
const refsSource=fs.readFileSync('src/app/modules/project-references.js','utf8');
const ioSource=fs.readFileSync('src/core/host/io-runtime.js','utf8');
const nativeSource=fs.readFileSync('src/core/host/tauri-data-host.js','utf8');
function fixture({tauri=false}={}){
  const effects=[],window={},state={};let token={},activeModel;
  let pick=()=>({name:'C:\\synthetic\\not-exported\\demo.pdf',size:1254,uri:'content://private/source',path:'/private/hidden.pdf',text:'never record me'});
  let prompt=()=>'4–6';
  const scope=()=>{
    const snapshot=token,store=state.artifactStore;
    return ()=>snapshot===token&&state.artifactStore===store;
  };
  const artifacts={captureWorkflowScope(){
    const current=scope(),store=state.artifactStore;
    return {current,publish(rows,label,check){check();store.batch(api=>rows.forEach(row=>api.upsert(row)));effects.push(label);}};
  }};
  const mod={exports:{}};
  const context=vm.createContext({window,crypto:webcrypto,structuredClone,module:mod,Error,Date,require(id){
    if(id==='./context')return {state};
    if(id==='./foundation')return {setStatus:status=>effects.push(status)};
    throw Error(id);
  }});
  vm.runInContext(storeSource,context);
  vm.runInContext(modelSource,context);
  const D=window.DKDSData;
  function mount(store=D.createStore()){state.artifactStore=store;token={};return store;}
  activeModel=mount();
  window.electronAPI={pickPdfReference:()=>pick()};
  if(tauri){
    window.location=new URL('http://tauri.localhost/src/index.html');
    window.__TAURI__={core:{invoke(command,...args){
      assert.equal(command,'data_pick_pdf_reference');
      assert.deepEqual(args,[]);
      return pick();
    }}};
    window.electronAPI.pickPdfReference=()=>{throw Error('Tauri must use its native picker.');};
    vm.runInContext(nativeSource,context);
  }
  vm.runInContext(ioSource,context);
  window.DKDSUI={dialogs:{prompt:()=>prompt()}};
  vm.runInContext(refsSource,context);
  mod.exports.configure({projectTabs:{captureProjectScope:scope},artifacts});
  return {D,refs:mod.exports,state,effects,mount,root:activeModel,usePicker:value=>{pick=value;},usePrompt:value=>{prompt=value;}};
}

test('A user-picked PDF stores only metadata; references persist and are exactly versioned',async()=>{
  const x=fixture();
  assert(await x.refs.addSelected());
  const cat=x.refs.catalog({query:'DEMO'});
  assert.equal(cat.items.length,1);
  const ref=cat.items[0],row=x.state.artifactStore.get(ref.id),saved=x.D.serializeStore(x.state.artifactStore);
  assert.equal(ref.name,'demo.pdf');
  assert.equal(ref.sizeBytes,1254);
  assert.equal(ref.referenceOnly,true);
  assert.equal(ref.contentRead,false);
  assert.equal(ref.documentIdentityVerified,false);
  assert.deepEqual(structuredClone(ref.locator),{kind:'physical-pdf-pages',start:4,end:6,source:'user-declared',verified:false});
  const persisted=JSON.stringify(saved);
  for(const forbidden of ['not-exported','content://','/private/','never record me'])assert(!persisted.includes(forbidden));
  assert.equal(row.payload,null);
  assert.equal(row.kind,'annotation');
  assert.equal(x.refs.read({id:ref.id,scope:cat.scope,artifactRevision:ref.artifactRevision}).name,'demo.pdf');
  x.mount(x.D.restoreStore(saved));
  assert.throws(()=>x.refs.read({id:ref.id,scope:cat.scope,artifactRevision:ref.artifactRevision}),{code:'DOCUMENT_REFERENCE_SCOPE_CHANGED'});
  const reopened=x.refs.catalog();
  assert.equal(reopened.items[0].id,ref.id);
  assert.notEqual(reopened.scope,cat.scope);
  assert.deepEqual(structuredClone(reopened.items[0].locator),structuredClone(ref.locator));
  const live=x.state.artifactStore.get(ref.id);live.metadata.documentReference.pages={start:7,end:7};
  x.state.artifactStore.upsert(live);
  assert.throws(()=>x.refs.read({id:ref.id,scope:reopened.scope,artifactRevision:reopened.items[0].artifactRevision}),{code:'DOCUMENT_REFERENCE_STALE'});
});

test('The picker and page dialog never add a document after switching projects, including A→B→A',async()=>{
  const x=fixture();
  let finish;
  x.usePicker(()=>new Promise(resolve=>{finish=resolve;}));
  const wait=x.refs.addSelected();
  x.mount();
  x.mount(x.root);
  finish({name:'another.pdf',size:42});
  assert.equal(await wait,false);
  assert.equal(x.root.list().length,0);

  x.usePicker(()=>({name:'demo.pdf',size:37}));
  let endPrompt;
  x.usePrompt(()=>new Promise(resolve=>{endPrompt=resolve;}));
  const confirm=x.refs.addSelected();
  await Promise.resolve();
  assert.equal(typeof endPrompt,'function');
  x.mount();
  endPrompt('4');
  assert.equal(await confirm,false);
  assert.equal(x.state.artifactStore.list().length,0);
  assert.equal(x.root.list().length,0);
});

test('Cancel, invalid pages, and wrong file types never write; automatic reads require selected current revisions',async()=>{
  const x=fixture();
  x.usePrompt(()=>null);
  assert.equal(await x.refs.addSelected(),false);
  x.usePrompt(()=> '0-2');
  assert.equal(await x.refs.addSelected(),false);
  x.usePrompt(()=> '');
  x.usePicker(()=>({name:'demo.txt'}));
  assert.equal(await x.refs.addSelected(),false);
  assert.equal(x.state.artifactStore.list().length,0);
  x.usePicker(()=>({name:'One.pdf'}));
  assert(await x.refs.addSelected());
  x.usePicker(()=>({name:'Two.pdf'}));
  assert(await x.refs.addSelected());
  const all=x.refs.catalog(),[one,two]=all.items;
  assert.equal(x.refs.catalog({limit:1}).truncated,true);
  assert.equal(one.locator,null);
  assert.throws(()=>x.refs.listForKernel({}, {source:'ai-agent'}),{code:'DOCUMENT_REFERENCE_NOT_SELECTED'});
  const context={source:'ai-agent',referenceGrant:{scope:all.scope,items:[{id:one.id,artifactRevision:one.artifactRevision}]}};
  assert.deepEqual(structuredClone(x.refs.listForKernel({},context).items.map(row=>row.id)),[one.id]);
  assert.throws(()=>x.refs.getForKernel(two,context),{code:'DOCUMENT_REFERENCE_NOT_SELECTED'});
  assert.equal(x.refs.getForKernel(one,context).id,one.id);
  const old=x.state.artifactStore;
  x.mount();
  x.mount(old);
  assert.throws(()=>x.refs.getForKernel(one,context),{code:'DOCUMENT_REFERENCE_SCOPE_CHANGED'});
});

test('Tauri PDF references use the native picker on the main page and never persist extra fields',async()=>{
  const x=fixture({tauri:true});
  assert.equal(x.refs.catalog().items.length,0);
  x.usePicker(()=>null);
  assert.equal(await x.refs.addSelected(),false);
  x.usePicker(()=>({name:'C:/private/unsafe.pdf',size:123}));
  assert.equal(await x.refs.addSelected(),false);
  x.usePicker(()=>({name:'测量.PDF',size:123,path:'C:/private/not-persisted.pdf',grant:'secret-path-grant'}));
  assert.equal(await x.refs.addSelected(),true);
  const saved=x.D.serializeStore(x.state.artifactStore);
  const persisted=JSON.stringify(saved);
  assert(!persisted.includes('private')&&!persisted.includes('secret-path-grant'));
  x.mount(x.D.restoreStore(saved));
  const [ref]=x.refs.catalog().items;
  assert.equal(ref.name,'测量.PDF');
  assert.equal(ref.sizeBytes,123);
  assert.equal(ref.locator.start,4);
  assert.equal(ref.locator.end,6);
  assert.equal(ref.contentRead,false);
});

test('The Tauri data picker is not installed in child documents or on remote pages',()=>{
  for(const url of ['http://tauri.localhost/src/plugin-window.html','https://example.test/src/index.html']){
    const window={location:new URL(url),__TAURI__:{core:{invoke(){throw Error('unexpected IPC');}}}};
    vm.runInNewContext(nativeSource,{window});
    vm.runInNewContext(ioSource,{window});
    assert.equal(window.DKDSTauriDataHost,undefined);
    assert.equal(window.DKDSIO.canPickPdfReference(),false);
  }
});
