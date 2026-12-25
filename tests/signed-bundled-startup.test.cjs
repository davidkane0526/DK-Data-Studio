'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'../src/core/plugins/kernel/modules/override-startup.js'),'utf8');
const id='com.dkds.tools.pulse-sampler',row={id},pkg=version=>({manifest:{id,version}});
function fixture({badLoad=false,badActivation=false}={}){
 const definitions=new Map(),active=new Map(),errors=[],calls=[],selected=pkg('2.0.0'),previous=pkg('1.9.0');
 const signedPulse={async list(){calls.push('list');return {packages:[selected],trialIds:[id]};},async settle(version,keep){calls.push([version,keep]);return keep?{ok:true}:{ok:true,package:previous};}};
 const context={active,disabled:new Map(),overridePackages:new Map(),overrideLoadErrors:errors,removeDefinition(id){definitions.delete(id);active.delete(id);},state:{host:{setStatus(){}}}};
 const module={exports:{}},imports={'../../../../product/native-analysis-policy':require('../src/product/native-analysis-policy'),'./context':context,'./bootstrap':{definitionById:id=>definitions.get(id),isDefinitionEnabled:()=>true},'./lifecycle':{async activateDefinition(def){if(badActivation&&def.manifest.version==='2.0.0')throw Error('actual activation failed');active.set(id,def);return def;}}};
 vm.runInNewContext(src,{module,require:name=>imports[name],window:{DKDSTauriPluginStageHost:{signedPulse}}});
 const startup=module.exports.create({async loadOverridePackage(p){calls.push('load:'+p.manifest.version);if(badLoad&&p===selected)throw Error('actual script failed');definitions.set(id,{manifest:p.manifest,packageSource:'override'});},async loadBundledRow(){assert.fail('unexpected embedded fallback');}});
 return {startup,definitions,active,calls};
}
for(const mode of ['success','load','activation'])test('signed startup '+mode+' ACKs only the successfully activated exact revision',async()=>{
 const {startup,definitions,active,calls}=fixture({badLoad:mode==='load',badActivation:mode==='activation'});
 await startup.scan();assert.equal(await startup.load(row),true);
 await startup.activate(definitions.get(id),{});
 assert.equal(active.get(id).manifest.version,mode==='success'?'2.0.0':'1.9.0');
 assert.deepEqual(JSON.parse(JSON.stringify(calls)),mode==='success'?['list','load:2.0.0',['2.0.0',true]]:['list','load:2.0.0',['2.0.0',false],'load:1.9.0',['1.9.0',true]]);
});
