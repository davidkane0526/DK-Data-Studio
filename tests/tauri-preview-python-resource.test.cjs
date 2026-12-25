'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm');
const {withResources,verify,assertRemoved}=require('../scripts/tauri-preview-python-resource.cjs');
const contents=new Map([
 ['python.exe','fixture-not-an-executable'],['python3.dll','fixture-generic'],
 ['python314.dll','fixture-versioned'],['python314.zip','fixture-stdlib'],
 ['python314._pth','python314.zip\n.\n# permit nothing else\n'],['LICENSE.txt','fixture-license'],
]);
const digest=bytes=>[...crypto.createHash('sha256').update(bytes).digest()];
const makePin=items=>({schema:1,dll:'python314.dll',files:[...items].map(([name,bytes])=>[name,digest(bytes)])});
function resourceFixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-sealed-python-')),folder=path.join(root,'dkds-python-embed');
 fs.mkdirSync(folder);for(const [name,text] of contents)fs.writeFileSync(path.join(folder,name),text);
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 return {root,folder,pin:makePin(contents)};
}
test('sealed optional resources add only exact per-file NSIS destinations and no changes to signing identity',t=>{
 const {root,pin}=resourceFixture(t);
 const config={version:'0.1.10',bundle:{active:true,targets:['nsis'],createUpdaterArtifacts:false},
  plugins:{updater:{pubkey:'already-approved-public-key',endpoints:['signed-channel']}}};
 const next=withResources(config,root,pin);
 assert.equal(next.version,config.version);
 assert.equal(next.plugins,config.plugins);
 assert.equal(next.bundle.createUpdaterArtifacts,false);
 assert.equal(config.bundle.resources,undefined);
 const keys=Object.keys(next.bundle.resources);
 assert.equal(keys.length,contents.size);
 assert.deepEqual(new Set(Object.values(next.bundle.resources)),new Set([...contents.keys()].map(name=>'dkds-python-embed/'+name)));
 assert.ok(keys.every(key=>key.startsWith(root.replaceAll('\\','/')+'/dkds-python-embed/')));
 assert.throws(()=>withResources({...config,bundle:{resources:{foreign:'outside'}}},root,pin),/second resource map/);
});
test('extra, tampered, missing, imports-enabled, and non-file compiler resources are rejected',t=>{
 const {root,folder,pin}=resourceFixture(t);
 const license=path.join(folder,'LICENSE.txt'),extra=path.join(folder,'excess.pyd');
 fs.writeFileSync(extra,'unknown');assert.throws(()=>verify(root,pin),/reviewed CPython/);fs.unlinkSync(extra);
 fs.writeFileSync(license,'changed');assert.throws(()=>verify(root,pin),/reviewed CPython/);
 fs.unlinkSync(license);assert.throws(()=>verify(root,pin),/reviewed CPython/);
 fs.mkdirSync(license);assert.throws(()=>verify(root,pin),/reviewed CPython/);fs.rmdirSync(license);
 fs.writeFileSync(license,contents.get('LICENSE.txt'));
 const wide=new Map(contents).set('python314._pth','python314.zip\n.\nimport site\n');
 fs.writeFileSync(path.join(folder,'python314._pth'),wide.get('python314._pth'));
 assert.throws(()=>verify(root,makePin(wide)),/reviewed CPython/);
 assert.throws(()=>assertRemoved(root,pin),/remain after uninstall/);
 for(const name of contents.keys())fs.unlinkSync(path.join(folder,name));
 assert.equal(assertRemoved(root,pin),contents.size);
});
test('actual manager wiring skips authoring preflight while hidden, including unrelated analysis opens',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/core/plugins/manager-ui.js'),'utf8');
 let visible=false;
 const controls=new Map(),events=new Map(),frames=[],preflights=[];
 const document={querySelector(selector){
  if(selector==='#pluginManagerList')return null;
  if(selector==='#pluginManagerPage')return {classList:{contains:value=>value==='hidden'&&!visible}};
  if(!controls.has(selector))controls.set(selector,{});
  return controls.get(selector);
 }};
 const window={DKDSPlugins:{events:{on:(name,fn)=>events.set(name,fn)}},
  DKDSPluginAuthoringUI:{configure:value=>preflights.push(value)}};
 vm.runInNewContext(source,{window,document,console,requestAnimationFrame:fn=>frames.push(fn)});
 const host={openAnalysisPage(id){visible=true;events.get('analysis:opened')({id});}};
 window.DKDSPluginManagerUI.configure(host);
 assert.equal(preflights.length,0);
 events.get('analysis:opened')({id:'pluginManagerPage'});
 assert.equal(preflights.length,0);
 events.get('analysis:opened')({id:'another-page'});
 assert.equal(preflights.length,0);
 controls.get('#pluginManagerBtn').onclick();
 assert.equal(preflights.length,1);
 assert.equal(preflights[0].host,host);
});
test('official release seals and checks exact resources before signing by default for the signed lane alone',()=>{
 const read=file=>fs.readFileSync(path.join(__dirname,'../',file),'utf8');
 const workflow=read('.github/workflows/tauri-preview-release.yml');
 assert.doesNotMatch(workflow,/DKDS_TAURI_BUNDLE_PYTHON_AUTHORING|DKDS_BUNDLE_AUTHORING/);
 assert.match(workflow,/if \(!?[^\n]*DKDS_TOP_CI_PYTHON_RESOURCE_ROOT[^\n]*throw/);
 assert.match(workflow,/-PythonResourceRoot \$env:DKDS_TOP_CI_PYTHON_RESOURCE_ROOT/);
 assert.match(workflow,/signing copy is not the exact installer/);
 assert.match(workflow,/stage-official-python\.ps1/);
 assert.ok(workflow.indexOf('-ExpectAuthoringResources')<workflow.indexOf('Sign exact tested installer'));
 const builder=read('scripts/build-tauri-preview-release.ps1');
 assert.ok(builder.indexOf('tauri-preview-python-resource.cjs overlay')<builder.indexOf('cargo +stable build'));
 assert.ok(builder.indexOf('--config $overlayPath')<builder.indexOf('tauri-preview-python-resource.cjs verify'));
 const smoke=read('scripts/smoke-tauri-preview-installer.ps1');
 assert.ok(smoke.indexOf('tauri-preview-python-resource.cjs verify $install')<smoke.indexOf('$installed = Start-Process'));
 const resourceRemoved=smoke.indexOf('tauri-preview-python-resource.cjs removed $install');
 const sentinel=smoke.indexOf('Preview install/uninstall touched the independent project sentinel.');
 assert.ok(resourceRemoved>=0&&sentinel>resourceRemoved);
 const nativeProof=read('tests/fixtures/native-renderers/smoke-tauri-authoring-resource.js');
 assert.match(nativeProof,/await until\(\(\)=>visible\(button\)&&typeof button\.onclick==='function'/);
 assert.doesNotMatch(nativeProof,/await window\.DKDSPluginAuthoringUI\.configure\(\)/);
});


test('missing or unverified installed compiler is explained without showing a fake action',async()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8');
 assert.match(html,/<div id="pluginManagerAuthoringStatus"[^>]*role="status" hidden>/);
 const ui=fs.readFileSync(path.join(__dirname,'../src/core/plugins/plugin-authoring-ui.js'),'utf8');
 for(const available of [false,true]){
  const status={hidden:true},button={hidden:true},window={DKDSTauriPluginAuthoringHost:{
   preflight:async()=>({available,resourceVerified:available}),
   pluginAuthoringSelectSource(){},pluginAuthoringBuild(){},pluginAuthoringExport(){},pluginAuthoringInstall(){}
  }};
  const document={querySelector:id=>id==='#pluginManagerAuthoringStatus'?status:id==='#pluginManagerAuthorPythonBtn'?button:null};
  vm.runInNewContext(ui,{window,document});
  await window.DKDSPluginAuthoringUI.configure();
  assert.equal(button.hidden,!available);
  assert.equal(status.hidden,available);
  if(!available)assert.equal(button.onclick,null);
 }
});
