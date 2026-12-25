'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/core/plugins/kernel/modules/override-startup.js'),'utf8');
const ID='com.dkts.keithley-4200',trial={pluginId:ID,version:'0.8.273',trialToken:'native-one-use',sha256:'a'.repeat(64)};
const makePkg=version=>({manifest:{id:ID,version},files:{'plugin.js':'exact synthetic '+version}});
function setup({loadFails=false,activationFails=false,settleFails=false}={}){
 const active=new Map(),disabled=new Map(),externalPackages=new Map(),definitions=new Map(),externalLoadErrors=[],overrideLoadErrors=[],calls=[],loads=[],activations=[];
 const context={active,disabled,externalPackages,overridePackages:new Map(),externalLoadErrors,overrideLoadErrors,removeDefinition:id=>definitions.delete(id),state:{host:{setStatus(){}}}};
 const api={officialDktsUpdate:async request=>{calls.push({...request});if(settleFails)return {ok:false};return request.keep?{ok:true}:{ok:true,package:makePkg('0.8.272')};}};
 const module={exports:{}},req=name=>name==='./context'?context:name==='./bootstrap'?{definitionById:id=>definitions.get(id),isDefinitionEnabled:()=>true}:name==='./lifecycle'?{activateDefinition:async def=>{activations.push(def.manifest.version);if(activationFails&&def.manifest.version==='0.8.273'){disabled.set(ID,'activation failed');return null;}active.set(ID,def);return def;}}:assert.fail(name);
 vm.runInNewContext(source,{module,require:req,window:{electronAPI:api}});
 const loadExternalPackage=async pkg=>{loads.push(pkg.manifest.version);if(loadFails&&pkg.manifest.version==='0.8.273')throw Error('candidate script failure');const d={manifest:pkg.manifest,packageSource:'external'};definitions.set(ID,d);externalPackages.set(ID,pkg);return d;};
 const runtime=module.exports.create({loadOverridePackage:()=>assert.fail('not override'),loadBundledRow:()=>assert.fail('not builtin'),loadExternalPackage});
 return {runtime,active,definitions,calls,loads,activations,externalLoadErrors,overrideLoadErrors};
}
test('ordinary stock external loading has no trial or native mutation',async()=>{
 const x=setup(),d=await x.runtime.loadExternal(makePkg('0.8.272'));await x.runtime.activate(d,{});assert.deepEqual(x.calls,[]);assert.deepEqual(x.activations,['0.8.272']);
});
test('only actual candidate activation settles exact native receipt once',async()=>{
 const x=setup(),d=await x.runtime.loadExternal(makePkg('0.8.273'),trial);assert.deepEqual(x.calls,[]);
 await x.runtime.activate(d,{});assert.equal(x.calls.length,1);assert.equal(x.calls[0].trialToken,trial.trialToken);assert.equal(x.calls[0].version,trial.version);assert.equal(x.calls[0].keep,true);assert.equal(x.active.get(ID).manifest.version,'0.8.273');
});
test('failed candidate script restores exact prior native package, activates prior and never falls through to builtin',async()=>{
 const x=setup({loadFails:true}),d=await x.runtime.loadExternal(makePkg('0.8.273'),trial);assert.equal(d.manifest.version,'0.8.272');await x.runtime.activate(d,{});
 assert.deepEqual(x.loads,['0.8.273','0.8.272']);assert.deepEqual(x.activations,['0.8.272']);assert.equal(x.calls.length,1);assert.equal(x.calls[0].keep,false);assert.equal(x.active.get(ID).manifest.version,'0.8.272');assert.equal(x.overrideLoadErrors.length,0);
});
test('failed candidate activation restores prior after exact native acknowledgement',async()=>{
 const x=setup({activationFails:true}),d=await x.runtime.loadExternal(makePkg('0.8.273'),trial);
 await x.runtime.activate(d,{});assert.deepEqual(x.loads,['0.8.273','0.8.272']);assert.deepEqual(x.activations,['0.8.273','0.8.272']);assert.equal(x.calls[0].keep,false);assert.equal(x.active.get(ID).manifest.version,'0.8.272');
});
test('denied native rollback never guesses previous package',async()=>{
 const x=setup({activationFails:true,settleFails:true}),d=await x.runtime.loadExternal(makePkg('0.8.273'),trial);
 await x.runtime.activate(d,{});assert.deepEqual(x.loads,['0.8.273']);assert.equal(x.active.has(ID),false);assert.ok(x.externalLoadErrors.length>0);assert.equal(x.calls.length,1);
});
test('mismatched trial token version rejected before package execution',async()=>{
 const x=setup();await assert.rejects(x.runtime.loadExternal(makePkg('0.8.273'),{...trial,version:'0.8.274'}),/凭据无效/);assert.deepEqual(x.loads,[]);assert.deepEqual(x.calls,[]);
});

test('external signed SDK facade remains authoritative while exact current scope is not yet ready',async()=>{
 const id=ID,definition={manifest:{id,version:'0.8.272'},packageSource:'external'},active=new Map(),definitions=[definition],calls=[];
 const host={isAuxiliaryWindow:false,getActiveProjectTab:()=>null};
 const api={officialDktsUpdateAvailable:()=>true,officialDktsUpdate:async input=>{calls.push(input);return {version:'0.8.273'};}};
 const module={exports:{}},scopeSource=fs.readFileSync(path.join(__dirname,'../src/core/plugins/kernel/modules/package-scope.js'),'utf8');
 vm.runInNewContext(scopeSource,{module,require:name=>{assert.equal(name,'./context');return {state:{host},active,definitions,mobilePackageRecovery:null};},window:{electronAPI:api,DKDSPackageCheck:{forPlugin:()=>({})}}});
 const packages=module.exports.packagesFor(definition);assert(packages.officialDktsUpdate);
 assert.throws(()=>packages.officialDktsUpdate.check(),/owner unavailable/);assert.deepEqual(calls,[]);
 active.set(id,{manifest:definition.manifest});host.getActiveProjectTab=()=>({id:'local-tab',projectId:'local-project'});
 await packages.officialDktsUpdate.check();assert.equal(calls[0].operation,'check');assert.equal(calls[0].scope.pluginId,id);assert.equal(calls[0].scope.version,'0.8.272');
 host.isAuxiliaryWindow=true;assert.throws(()=>packages.officialDktsUpdate.install({version:'0.8.273',sha256:'a'.repeat(64)}),/owner unavailable/);assert.equal(calls.length,1);
});
