'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), test=require('node:test');
const vm=require('node:vm');
const {instrumentMain,instrument}=require('../tests/fixtures/native-proofs/stage-tauri-project-follower-proof.cjs');
const source=fs.readFileSync(path.join(__dirname,'../src-tauri/src/main.rs'),'utf8');
const witness='            #[cfg(windows)]\n            lan_hosted_follower_witness::start(app.handle())?;\n';
const witnessModule='#[cfg(windows)]\nmod lan_hosted_follower_witness;\n';
test('instrument the real main without splitting its native owner if/else or top-ci statement',()=>{
 const original=source.replaceAll('\r\n','\n');
 const transformed=instrumentMain(original);
 assert.match(transformed,/lan_project_native::start\(app\.handle\(\)\)\?; \}\n\s+else if activity_standard_owner::selected\(\)/);
 assert.match(transformed,/activity_standard_owner::start\(app\.handle\(\)\)\?; \}\n\s+#\[cfg\(windows\)\]\n\s+lan_hosted_follower_witness::start\(app\.handle\(\)\)\?;\n\s+#\[cfg\(feature = "top-ci"\)\]/);
 assert.equal(transformed.replace(witness,'').replace(witnessModule,''),original);
 assert.equal(instrumentMain(original.replaceAll('\n','\r\n')),transformed.replaceAll('\n','\r\n'));
});
test('refuses a changed owner chain or double injection rather than corrupting Rust',()=>{
 const original=source.replaceAll('\r\n','\n');
 const moved=original.replace('            #[cfg(feature = "top-ci")]\n            {','            else { unreachable!() }\n            #[cfg(feature = "top-ci")]\n            {');
 assert.notEqual(moved,original);
 assert.throws(()=>instrumentMain(moved),/Unique actual main\/native owner/);
 assert.throws(()=>instrumentMain(instrumentMain(original)),/Unique actual main\/native owner/);
});

test('instrument the current fresh startup mount inside its exact lexical branch',()=>{
 const ids=['startup','foundation','floating-docks'];
 const factories=ids.map(id=>{
   const code=fs.readFileSync(path.join(__dirname,'../src/app/modules/'+id+'.js'),'utf8').replaceAll('\r\n','\n');
   return '    '+JSON.stringify('app/'+id)+':function(module,exports,require){\n'+code.split('\n').map(row=>'      '+row).join('\n')+'\n    }';
 }).join(',\n');
 const runtime='({\n'+factories+'\n})';
 const result=instrument(runtime);new vm.Script(result);
 const startup=result.split('    "app/startup":')[1].split('    "app/foundation":')[0];
 assert.match(startup,/if\(mainCandidate\)\{if\(!mainCandidate\.restore\(\)/);
 assert.match(startup,/else\{const initialTab=blankProjectTab\('项目 1'\);state\.projectTabs\.push\(initialTab\);state\.activeProjectTabId=initialTab\.id;mountProjectTab\(initialTab\);\s*if\(window===window\.top/);
 assert.match(startup,/initialTab\.pluginState\['com\.dkts\.keithley-4200'\]/);
 assert.match(startup,/__dkdsLanProofFixture[\s\S]*?\}\)\}\);\s*\}\s*\}\s*mark\?\.\(9\)/);
 assert.throws(()=>instrument(runtime.replace('mountProjectTab(initialTab);}','mountProjectTab(otherTab);}')),/Unique proof staging hook/);
 assert.throws(()=>instrument(result),/Unique proof staging hook/);
});
