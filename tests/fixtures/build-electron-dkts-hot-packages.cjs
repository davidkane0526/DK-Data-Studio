'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const source=path.resolve(process.argv[2]||''),output=path.resolve(process.argv[3]||'');
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||!process.argv[2]||!process.argv[3])throw Error('Hosted exact DKTS proof package builder only.');
const {readSource}=require(path.join(source,'tools/native-plugin-source.cjs'));
const {writePackage,readPackage}=require('../../tools/sdk/plugin-package-codec.js');
const baseline=readSource(source);
assert.equal(baseline.manifest.id,'com.dkts.keithley-4200');assert.equal(baseline.manifest.version,'0.8.264');
const hashes={'0.8.264':'dffe3990a9385a9570584e9395af3f3ca93d992e503d3f8963b45ec206cd3278','0.8.265':'82862981c7ea77d7b17e64ac51c06bc5c5362051962cb408e96780df705b93d6'};
fs.mkdirSync(output,{recursive:true});
for(const v of Object.keys(hashes)){
 const model=structuredClone(baseline);model.manifest.version=v;
 let changed=0;model.files['plugin.js']=model.files['plugin.js'].replace(/^ const manifest=(\{.*\});$/m,()=>{changed++;return ' const manifest='+JSON.stringify(model.manifest)+';';});assert.equal(changed,1);
 const bytes=writePackage(model);assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),hashes[v]);assert.equal(bytes.length,2036195);
 const decoded=readPackage(bytes,{bytes:2036195,sha256:hashes[v],id:'com.dkts.keithley-4200',version:v,packageFormat:2});assert.equal(decoded.manifest.version,v);assert.equal(decoded.files.length,48);
 fs.writeFileSync(path.join(output,'dkts-'+v+'.dkplugin'),bytes,{flag:'wx'});
}
console.log('EXACT DKTS .264/.265 FIXTURE ZIP hashes matched.');
