'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/core/plugins/kernel/modules/override-startup.js'),'utf8');
const ID='com.dkts.keithley-4200',old={manifest:{id:ID,version:'0.8.272'}},candidate={manifest:{id:ID,version:'0.8.273'}};
function fixture({registrationFailure=false,activationFailure=false,settleFailure=false}={}){
 const active=new Map(),disabled=new Map(),externalPackages=new Map(),overridePackages=new Map(),externalLoadErrors=[],overrideLoadErrors=[],definitions=new Map(),settlements=[],loaded=[],status=[];
 const context={active,disabled,externalPackages,overridePackages,externalLoadErrors,overrideLoadErrors,removeDefinition:id=>definitions.delete(id),state:{host:{setStatus:s=>status.push(s)}}};
 const load=pkg=>{const def={manifest:pkg.manifest,packageSource:'external'};definitions.set(ID,def);externalPackages.set(ID,pkg);loaded.push(pkg);return def;};
 const host={signedExternalTrial:pkg=>pkg===candidate,settleExternalDkts:async(pkg,keep)=>{
  assert.equal(pkg,candidate);settlements.push(keep);if(settleFailure)throw Error('stale receipt');
  return keep?{ok:true}:{ok:true,package:old};
 }};
 const module={exports:{}};
 new Function('require','module','exports','window',source)(name=>{
  if(name==='./context')return context;
  if(name==='./bootstrap')return {definitionById:id=>definitions.get(id),isDefinitionEnabled:()=>true};
  if(name==='./lifecycle')return {activateDefinition:async def=>{
   if(activationFailure&&def.manifest.version==='0.8.273'){disabled.set(ID,'synthetic failed activation');return null;}
   active.set(ID,def);return def;
  }};
  if(name.includes('native-analysis-policy'))return {signedBundledTool:{pluginId:'example.pulse'}};
  throw Error(name);
 },module,module.exports,{DKDSTauriPluginStageHost:host});
 const api=module.exports.create({loadOverridePackage:()=>assert.fail('Never load a bundled override for external DKTS'),loadBundledRow:()=>assert.fail('No bundled fallback'),loadPackagedPlugin:(pkg,source,native)=>{assert.equal(source,'external');assert.equal(native,host);if(registrationFailure&&pkg===candidate)throw Error('synthetic failed registration');return load(pkg);}});
 return {api,active,definitions,loaded,settlements,status,externalLoadErrors,overrideLoadErrors,
  async start(){const def=await api.loadExternal(candidate,host);return api.activate(def,{restoreCurrentProject:false});}};
}
test('external signed startup acknowledges the exact active candidate only after actual activation',async()=>{
 const f=fixture();const result=await f.start();
 assert.equal(result.manifest.version,'0.8.273');assert.deepEqual(f.settlements,[true]);assert.deepEqual(f.loaded,[candidate]);
 assert.equal(f.active.get(ID).manifest.version,'0.8.273');assert.deepEqual(f.externalLoadErrors,[]);
});
for(const error of ['registrationFailure','activationFailure'])test('external signed startup restores only native prior approved package after '+error,async()=>{
 const f=fixture({[error]:true});const result=await f.start();
 assert.equal(result.manifest.version,'0.8.272');assert.deepEqual(f.settlements,[false]);assert.equal(f.loaded.at(-1),old);
 assert.equal(f.active.get(ID).manifest.version,'0.8.272');assert.equal(f.overrideLoadErrors.length,0);assert.match(f.externalLoadErrors[0].error,/已启用之前的 v0.8.272/);
});
test('stale external rollback receipt cannot fall through to another package or be replayed',async()=>{
 const f=fixture({activationFailure:true,settleFailure:true});const result=await f.start();
 assert.equal(result,null);assert.deepEqual(f.loaded,[candidate]);assert.deepEqual(f.settlements,[false]);assert(!f.active.has(ID));
 assert.equal(await f.api.activate({manifest:candidate.manifest}),null);assert.deepEqual(f.settlements,[false]);
 assert.match(f.externalLoadErrors[0].error,/自动恢复未完成/);
});
