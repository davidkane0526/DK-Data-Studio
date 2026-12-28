'use strict';
// One reviewed set of shared framework gates, before either native release.
// Electron already runs these exact entries in its complete test/check suite;
// Tauri's targeted renderer job runs only this subset, not all Electron tests.
const assert=require('node:assert/strict'),path=require('node:path'),{spawnSync}=require('node:child_process');
const ROOT=path.resolve(__dirname,'../..');
const TESTS=Object.freeze([
 'tools/quality/architecture-hygiene.js',
 'tests/test-v36198-repository-module-hygiene.js',
 'tests/test-v36610-core-freeze-audit.js',
 'tests/test-v37138-unit-semantic-cascade-audit.js',
 'tests/test-plugin-manager.js',
 'tests/test-plugin-resource-card-ui.js'
]);
function verifyManifest(manifest=require('../../tests/manifest')){
 for(const suite of ['test','check'])for(const file of TESTS){
  assert.equal(manifest[suite].filter(row=>row.file===file).length,1,'Shared framework gate must be in '+suite+' exactly once: '+file);
 }
 return TESTS.length;
}
if(require.main===module){
 verifyManifest();
 const start=Date.now();
 for(const file of TESTS){
  console.log('[Shared framework gate] '+file);
  const result=spawnSync(process.execPath,[path.join(ROOT,file)],{cwd:ROOT,stdio:'inherit',timeout:120000,windowsHide:true});
  if(result.error||result.status!==0){console.error('Shared framework gate failed: '+file);process.exit(result.status||1);}
 }
 console.log('Shared framework gates PASS ('+TESTS.length+') in '+((Date.now()-start)/1000).toFixed(1)+'s');
}
module.exports=Object.freeze({TESTS,verifyManifest});
