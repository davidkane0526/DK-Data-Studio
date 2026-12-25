'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createPluginPackageRuntime}=require('../desktop/main-modules/plugin-package-runtime');
const {create,generation,requestsStage}=require('../desktop/main-modules/plugin-hot-runtime');
const {writePluginPackage,readValidatedPluginPackageBytes}=require('../desktop/plugin-package-reader');
const base=require('../sdk/templates/cooperative-algorithm-provider/plugin.json'),id=base.id;
function pkg(version,changes={}){
 const manifest={...base,version,algorithmProvides:[{...base.algorithmProvides[0],version}],...changes};
 return readValidatedPluginPackageBytes(writePluginPackage({schema:1,manifest,files:{'plugin.js':'DKDSPlugins.define('+JSON.stringify(manifest)+',ctx=>{});'}}));
}
test('exact native staged owner is the only replacement route for opted algorithm ZIP',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-algorithm-owner-'));
 try{
  const app={getPath:()=>dir,getAppPath:()=>path.resolve(__dirname,'..')},runtime=createPluginPackageRuntime({app,BrowserWindow:{getAllWindows:()=>[]}});
  const lookup=()=>runtime.installedExternalPluginPackages().find(p=>p.manifest.id===id);
  const old=pkg('1.0.0'),candidate=pkg('1.1.0'),different=pkg('1.2.0',{description:'not the exact contract'});
  runtime.commitPluginInstall(runtime.pluginInstallPlan(old));
  const previous=generation(lookup()),plan=runtime.pluginInstallPlan(candidate);
  assert.equal(requestsStage(old.manifest,candidate.manifest),true);
  assert.throws(()=>runtime.commitPluginInstall(plan),/idle transaction/);
  assert.throws(()=>runtime.restoreInstalledPackage(id,candidate),/idle transaction/);
  assert.equal((await runtime.installLanPluginPackage(writePluginPackage(candidate))).reason,'cooperative-algorithm-local-update-required');
  assert.equal(generation(lookup()),previous);
  const owner={},event={},native=create({identify:e=>e===event?{document:'doc',owner}:null,lookup,planFor:runtime.pluginInstallPlan,commit:runtime.commitPluginInstall,hasWindow:()=>false});
  for(const invalid of [old,pkg('0.9.0'),different]){
   const row=runtime.pluginInstallPlan(invalid);assert.throws(()=>native.stage(event,row,row),/exact hot-update scope/);assert.equal(generation(lookup()),previous);
  }
  const staged=native.stage(event,plan,plan);assert.equal(staged.stagedHotUpdate,true);
  const begin=()=>native.begin(event,{id,version:candidate.manifest.version,expectedPackageGeneration:previous});
  assert.equal(generation(lookup()),previous);
  const first=begin();assert.ok(first.ticket);assert.equal(native.finish(event,{ticket:first.ticket,keep:false}),true);assert.equal(generation(lookup()),previous);
  const next=begin();assert.ok(next.ticket);assert.equal(native.finish(event,{ticket:next.ticket,keep:true}),true);
  assert.equal(generation(lookup()),staged.package.packageGeneration);assert.equal(lookup().manifest.version,'1.1.0');assert.equal(native.finish(event,{ticket:next.ticket,keep:true}),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
