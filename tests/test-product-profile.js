'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const api=require('../tools/product-profile.cjs');
const stock=require('../src/core/host/product-profile.js');
const pkg=require('../package.json');
assert.equal(stock.name,pkg.build.productName);
assert.equal(stock.appId,pkg.build.appId);
assert.equal(stock.defaultWorkspace,'');
assert.equal(stock.update,null);
assert.equal(api.schema,1);
const sample={name:'Sample Application',appId:'org.example.sample',defaultWorkspace:'org.example.primary',
 olderCloseEvents:['sample:prepare-to-close'],update:{channel:'https://updates.example.org/application/',repository:'owner/application',
 tag:'app-v',windowsAsset:'App-V',windowsSetupAsset:'App-Setup-V',androidAsset:'App-mobile-V',hotStyles:'src/plugins/plot/ui.css'}};
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'product-stage-'));
try{
 fs.mkdirSync(path.join(folder,'src/core/host'),{recursive:true});
 const profile=api.stage(folder,sample);
 const filename=path.join(folder,'src/core/host/product-profile.js'),js=fs.readFileSync(filename,'utf8');
 assert.deepEqual(require(filename),profile);
 const window={};vm.runInNewContext(js,{window});
 assert.deepEqual(JSON.parse(JSON.stringify(window.DKDSProduct)),profile);
 assert(Object.isFrozen(window.DKDSProduct)&&Object.isFrozen(window.DKDSProduct.update)&&Object.isFrozen(window.DKDSProduct.olderCloseEvents));
 assert.equal(profile.update.channelHost,'updates.example.org');
 assert.equal(profile.update.channelPath,'/application/');
 for(const override of [{schema:0},{name:''},{appId:'not a package'},{defaultWorkspace:'../other'},
   {olderCloseEvents:['event']},{olderCloseEvents:['dkds:prepare-to-close']},{olderCloseEvents:['a:prepare-to-close','a:prepare-to-close']},
   ...[{channel:'http://example.org/products/'},{channelHost:'another.example.org'},{channelPath:'/wrong/'},
     {channel:'https://updates.example.org/application/../folder/'},{channel:'https://updates.example.org/%2e%2e/'},
     {hotStyles:'../other.css'},{tag:'.*'}].map(fields=>({update:{...sample.update,...fields}}))]){
  assert.throws(()=>api.stage(folder,{...sample,...override}));
  assert.equal(fs.readFileSync(filename,'utf8'),js,'failed validation must leave existing profile intact');
 }
 const top=fs.readFileSync(path.resolve(__dirname,'../src/core/plugins/kernel/modules/workspace/top.js'),'utf8');
 const initialize=top.slice(top.indexOf('async function initializeSuperSelection'),top.indexOf('module.exports='));
 const state={host:{}};
 const init=vm.runInNewContext('('+initialize.trim()+')',{window,state,readSuperPreference:()=>state.saved,writeSuperPreference:id=>state.persisted=id,defaultSuperCandidate:()=>'stock',activateSuperWorkspace:()=>true});
 (async()=>{
  await init();assert.equal(state.superPluginId,sample.defaultWorkspace);assert.equal(state.persisted,sample.defaultWorkspace);
  await init({preferredId:'preferred'});assert.equal(state.superPluginId,'preferred');
  state.saved='user';await init({preferredId:'preferred'});assert.equal(state.superPluginId,'user');
  console.log('Product profile: shared immutable identity, validation, workspace precedence PASS');
 })().catch(error=>{console.error(error);process.exitCode=1;});
}finally{fs.rmSync(folder,{recursive:true,force:true});}
