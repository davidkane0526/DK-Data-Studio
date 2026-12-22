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
