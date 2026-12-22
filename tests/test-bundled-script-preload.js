'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {warmBundledScriptWindow}=require('../src/core/plugins/kernel/modules/bundled-script-preload');
const files=Array.from({length:9},(_,i)=>'plugins/example/part-'+i+'.js');
function fixture(url,base=url){
 const live=new Set(),hints=[];
 const doc={URL:url,baseURI:base,createElement:tag=>{
   assert.equal(tag,'link');
   const link={remove(){live.delete(link);}};
   return link;
 },head:{appendChild(link){live.add(link);hints.push(link);}}};
 return {doc,live,hints};
}
test('bounded hints keep execution untouched and use identical local Electron and Tauri URLs',()=>{
 for(const origin of ['file:///private/your-app/src/index.html','http://tauri.localhost/src/index.html',
  'tauri://localhost/src/index.html','http://127.0.0.1:4200/src/index.html']){
  const {doc,hints,live}=fixture(origin),hint=warmBundledScriptWindow(doc,{id:'builtin.test',source:'builtin'},files);
  for(let i=0;i<files.length;i++){hint.advance(i);assert.ok(live.size<=4);}
  hint.dispose();
  assert.equal(live.size,0);
  assert.deepEqual(hints.map(l=>l.href),files.map(s=>new URL(s,origin).href));
  assert.ok(hints.every(l=>l.rel==='preload'&&l.as==='script'));
 }
});
test('override/external/native roots, arbitrary URLs and invalid asset paths do not warm',()=>{
 const {doc,hints}=fixture('http://tauri.localhost/src/index.html');
 for(const source of [undefined,'override','external','native']){
  assert.equal(warmBundledScriptWindow(doc,{id:'replacement',source},files),null);
 }
 const unsafe=['plugins/../bad.js','plugins/foo//bad.js','plugins/foo/a.js?v=1','plugins/foo/b.js#hash',
  'http://127.0.0.1/other.js','//tauri.localhost/plugin.js','plugins/foo/%2e%2e/x.js'];
 const hint=warmBundledScriptWindow(doc,{id:'builtin.test',source:'builtin'},unsafe);
 unsafe.forEach((_,i)=>hint.advance(i));hint.dispose();
 assert.equal(hints.length,0);
 const remote=fixture('https://site.example/src/index.html');
 warmBundledScriptWindow(remote.doc,{id:'builtin.test',source:'builtin'},files).advance(0);
 assert.equal(remote.hints.length,0);
 const moved=fixture('file:///app/src/index.html','file:///tmp/unrelated/index.html');
 warmBundledScriptWindow(moved.doc,{id:'builtin.test',source:'builtin'},files).advance(0);
 assert.equal(moved.hints.length,0);
});
test('preload does not evaluate, and classic execution remains serial through retry and source fallback',async t=>{
 const {loadBundledScripts,isBundledPluginScript}=require('../src/core/plugins/kernel/modules/bundled-script-preload');
 const {doc,hints,live}=fixture('http://tauri.localhost/src/index.html');
 const first=files[0],next=files[1],events=[],loaded=[];
 const makeLink=doc.createElement,appendLink=doc.head.appendChild;
 const previousWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
 Object.defineProperty(globalThis,'window',{configurable:true,value:{electronAPI:{
  async pluginReadBuiltinScript(src){events.push(['fallback',src]);return {text:'verified local source'};}
 }}});
 t.after(()=>previousWindow?Object.defineProperty(globalThis,'window',previousWindow):delete globalThis.window);
 doc.createElement=tag=>tag==='link'?makeLink(tag):{dataset:{},remove(){events.push(['remove',this.dataset.dkdsPluginEntry]);}};
 doc.head.appendChild=script=>{
  if(script.rel==='preload')return appendLink(script);
  assert.equal(script.async,false);
  assert.equal(isBundledPluginScript(script),true);
  const from=script.dataset.dkdsPluginEntry;
  loaded.push(script.src);
  if(from===first){
   assert.equal(hints.length,2);
   return queueMicrotask(()=>{events.push(['evaluate',first]);script.onload();});
  }
  assert.deepEqual(events[0],['evaluate',first]);
  queueMicrotask(()=>script.onerror());
 };
 const inline=async (text,label)=>{
  assert.equal(text,'verified local source');
  events.push(['evaluate',label]);
 };
 await loadBundledScripts(doc,{id:'builtin.test',source:'builtin'},[first,next],inline);
 assert.deepEqual(loaded.map(s=>new URL(s).pathname),[first,next,next,next].map(s=>'/src/'+s));
 assert.equal(new URL(loaded[0]).search,'');
 assert.equal(new URL(loaded[1]).search,'');
 assert.match(new URL(loaded[2]).search,/^\?dkds_retry=1-/);
 assert.match(new URL(loaded[3]).search,/^\?dkds_retry=2-/);
 assert.deepEqual(events.slice(-2),[['fallback',next],['evaluate','builtin/'+next]]);
 assert.equal(isBundledPluginScript({}),false);
 assert.equal(live.size,0);
});

test('generated plugin kernel evaluates, configures the owner, and reaches startup readiness',async()=>{
 const vm=require('node:vm');
 const {buildCompositionSource}=require('../scripts/generate-runtime-compositions');
 const {source}=buildCompositionSource('src/core/plugins/kernel');
 const window={},document={querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},
  body:{dataset:{},classList:{remove(){},add(){},toggle(){}}}};
 const pending=[];
 // Evaluate the real generated composition, not just the helper in isolation:
 // an unresolved export can leave a partially installed public plugin API.
 vm.runInNewContext(source,{window,document,console,setTimeout:fn=>pending.push(fn)},{filename:'generated/plugin-kernel.js'});
 const host={isAuxiliaryWindow:false},receipts=[];
 window.DKDSIO={configure:cfg=>receipts.push(cfg)};
 window.DKDSPlugins.configure(host);
 assert.equal(receipts[0],host);
 const plugins=window.DKDSPlugins,ready=[];
 plugins.events.on('plugins:ready',event=>ready.push(event));
 await plugins.loadBuiltinEntries([]); // The actual Chromium fixture exercises the full bundled index.
 await plugins.activateStartup();
 await plugins.ensureReady();
 assert.equal(ready.length,1);
 assert.equal(ready[0].deferred,false);
 assert.equal(plugins.startupState().deferredPending,false);
 assert.equal(plugins.startupState().errors.length,0);
});
