'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {existsSync,mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const root=resolve(__dirname,'..');
const staged=join(root,'dist/tauri-web');
const {listBuiltinPluginWindows}=require('../desktop/plugin-window-manager');
const {stageBuiltinWindowCatalog}=require('../scripts/tauri-window-catalog.cjs');
const read=(...parts)=>readFileSync(join(...parts),'utf8');

test('both staged entry points keep external bootstrap scripts under the Tauri CSP',()=>{
  for(const [folder,expected] of [['src','core/host/tauri-project-host.js'],['src/plugin-window','./runtime.js']]){
    const html=read(staged,folder,'index.html');
    assert.ok(!html.includes('<script>'));
    assert.ok(!html.includes('Content-Security-Policy'));
    assert.ok(html.includes('src="'+expected+'"'));
    assert.ok(html.includes('src="tauri-bootstrap-1.js"'));
    assert.ok(read(staged,folder,'tauri-bootstrap-1.js').trim());
  }
  assert.match(read(root,'src/plugin-window/index.html'),/Content-Security-Policy/);
});

test('built-in TOP registry matches the canonical Core manifests and stays out of frontendDist',()=>{
  const parsed=JSON.parse(read(root,'dist/tauri-builtin-windows.json'));
  assert.deepEqual(parsed,listBuiltinPluginWindows(root));
  assert.ok(parsed.length);
  assert.ok(parsed.every(row=>row.source==='builtin'&&row.mode==='dedicated'));
  assert.ok(!existsSync(join(staged,'tauri-builtin-windows.json')));
  const main=JSON.parse(read(root,'src-tauri/capabilities/main-project.json'));
  assert.deepEqual(main.windows,['main']);
  assert.ok(main.permissions.includes('allow-activity-window-catalog'));
});

test('staging fails closed rather than registering a TOP contract with missing runtime files',()=>{
  const scratch=mkdtempSync(join(tmpdir(),'dkds-top-missing-'));
  try{
    assert.throws(()=>stageBuiltinWindowCatalog(root,scratch,scratch),/Missing staged TOP module/);
    assert.ok(!existsSync(join(scratch,'tauri-builtin-windows.json')));
  }finally{rmSync(scratch,{recursive:true,force:true});}
});
