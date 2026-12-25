'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const create=require('../src/core/plugins/kernel/modules/main-bundled-factory').create;
const root=path.join(__dirname,'../src/plugins/pulse-sampler-tool'),ID='com.dkds.tools.pulse-sampler';
const source=fs.readFileSync(path.join(root,'plugin.js'),'utf8'),helper=fs.readFileSync(path.join(root,'cooperative-hot-lifecycle.js'),'utf8');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'plugin.json'),'utf8'));
const plain=v=>JSON.parse(JSON.stringify(v));
const baseOwner={pluginId:ID,projectId:'project',tabId:'tab',ownerId:'tab',activityId:'pulse-sampler-tool'};
const oldOwner={...baseOwner,sessionId:'child-old',documentGeneration:'child-old-doc',version:manifest.version};
const parts=manifest.version.split('.').map(Number);const nextManifest={...manifest,version:[parts[0],parts[1],parts[2]+1].join('.')};
const owner={...baseOwner,sessionId:'child-next',documentGeneration:'child-next-doc',version:nextManifest.version};
const oldMain={...oldOwner,sessionId:'main',documentGeneration:'main-doc'};
const nextMain={...oldMain,version:nextManifest.version};
const candidate={ticket:'signed-ticket',owner,previousOwner:oldOwner,packageDigest:'a'.repeat(64),checkpointReceipt:'child-r',artifactRevision:7,manifest:nextManifest};
const grant={ticket:candidate.ticket,packageDigest:candidate.packageDigest,manifest:nextManifest,mainOwner:nextMain,previousMainOwner:oldMain,checkpointReceipt:'main-r',
 scriptBase:'http://dkds-plugin.localhost/'+'b'.repeat(48)+'/',taskSources:{'steady-state-task.js':fs.readFileSync(path.join(root,'steady-state-task.js'),'utf8')},taskCoreSources:{}};
function realm(version,stageBit){
 let activate,lifecycle,domain,slice;
 const sandbox={DKDSPlugins:{define(m,f){assert.equal(m.version,version);activate=f;}}};sandbox.window={DKDSPluginModules:{define(_owner,_id,api){lifecycle=api;}}};
 vm.createContext(sandbox);vm.runInContext(helper,sandbox);vm.runInContext(source.replace('"version":"'+manifest.version+'"','"version":"'+version+'"'),sandbox);
 let writes=0,runs=0,disposed=0;
 const controls=Object.fromEntries(['voltageMax','voltageStep','voltageRead','pulseTime','readTime','timeShift','cycle','ratio'].map(k=>[k,{value:''}]));
 const ctx={runtime:{isAuxiliaryWindow:false,get hotUpdateStaged(){return stageBit();}},
 modules:{require(id){if(id==='cooperative-hot-lifecycle')return lifecycle;if(id==='live-domain')return {create(spec){domain=spec;return {...spec,notify(){}};}};if(id==='domain-adapter')return {provide(){}};return {mount(){return {controls,render(snapshot){for(const k of Object.keys(controls))controls[k].value=String(snapshot.active.params[k]);},dispose(){disposed++;}};}};}},
 project:{registerSlice(_id,hooks){slice=hooks;}},status:{set(){}},data:{sources:{list:()=>[{artifactId:'fixture',name:'Fixture'}]},artifacts:{get:()=>({})},model:{rows:()=>[{time:1,current:2}]}},
 ui:{activities:{add(){}},pages:{add:()=>({})},topWorkspace:{register(){}}},workspace:{openPage(){}},events:{on(){return()=>{};}},io:{saveText:async()=>{writes++;return true;},clipboard:{writeText:()=>{writes++;return true;}}},tasks:{submit(){runs++;return {promise:Promise.resolve({matched:1,totalPulse:1,readCurrent:[2],pulseCurrent:[],readVoltage:[1],pulseVoltage:[]})};}}};
 return {activate:()=>activate(ctx),get domain(){return domain;},serialize:()=>plain(slice.serialize()),restore(v){slice.restore(vm.runInContext('JSON.parse('+JSON.stringify(JSON.stringify(v))+')',sandbox));},counts:()=>({writes,runs})};
}
async function harness({badActivation=false}={}){
 const oldDef={manifest},newDef={manifest:nextManifest};let staged=false,locked=false,frozen=false,def=oldDef,runtime=realm(manifest.version,()=>staged),instance=await runtime.activate(),draftInstalled=false,draftDone=false,native='ready';
 runtime.domain.actions.setParameters({voltageMax:6});runtime.domain.actions.generate();assert.equal(runtime.domain.actions.addSegment(),true);
 const snapshot=runtime.serialize(),originalRuntime=runtime;
 const controller=create({
 inspect:()=>({definition:def,manifest:def.manifest,instance,super:false}),capture:()=>({verify:()=>true,pluginState:snapshot}),
 lock:()=>{if(locked)return null;locked=true;const release=()=>{locked=false;};release.activateFactory=()=>{};release.deactivate=async()=>{await instance?.deactivate?.();instance=null;};return release;},
 freeze:()=>{frozen=true;return()=>{frozen=false;};},
 prepareDraft:async()=>({definition:newDef,verify:()=>!draftDone&&def===(draftInstalled?newDef:oldDef),install(){if(instance||def!==oldDef)return false;def=newDef;draftInstalled=true;return true;},
 rollback(){if(instance&&draftInstalled)return false;def=oldDef;draftDone=true;return true;},commit(){if(def!==newDef)return false;draftDone=true;return true;}}),
 activate:async(_lease,next)=>{if(next===newDef&&badActivation)return null;runtime=realm(next.manifest.version,()=>staged);instance=await runtime.activate();return instance;},
 restore:(_id,value)=>runtime.restore(value),serialize:()=>runtime.serialize(),stageBit:(_id,value)=>{staged=value;},
 nativeStatus:async()=>({...candidate,state:native,isolationProven:true,presentationReady:native==='published'}),nativePackage:async()=>grant
 });
 return {controller,snapshot,originalRuntime,get runtime(){return runtime;},get def(){return def;},get locked(){return locked;},get frozen(){return frozen;},get staged(){return staged;},setNative(v){native=v;}};
}
test('actual main Pulse factory stages and restores exact state, cannot release before durable native child publication',async()=>{
 const h=await harness(),{controller}=h;assert.equal((await controller.stage(candidate)).state,'ready');
 assert.equal(h.def.manifest.version,nextManifest.version);assert.equal(h.staged,true);assert.equal(h.locked,true);assert.equal(h.frozen,true);
 assert.deepEqual(h.runtime.serialize(),h.snapshot);assert.throws(()=>h.runtime.domain.actions.setParameters({voltageMax:9}),/paused/);
 assert.deepEqual(h.runtime.counts(),{writes:0,runs:0});assert.equal(controller.verify(ID,candidate.ticket),true);
 assert.equal((await controller.commit(ID,candidate.ticket)).state,'reconcile-required');assert.equal(h.staged,true);
 h.setNative('published');assert.equal((await controller.commit(ID,candidate.ticket)).state,'applied');assert.equal(h.staged,false);assert.equal(h.locked,false);assert.equal(h.frozen,false);
 h.runtime.domain.actions.setParameters({voltageMax:7});assert.notDeepEqual(h.runtime.serialize(),h.snapshot);assert.deepEqual(h.originalRuntime.serialize(),h.snapshot);
});
test('actual Pulse rollback restores original main factory from exact held snapshot, not from candidate mutation',async()=>{
 const h=await harness();assert.equal((await h.controller.stage(candidate)).state,'ready');
 assert.equal(await h.controller.rollback(ID,candidate.ticket),false);assert.equal(h.staged,true);
 h.setNative('discarded');assert.equal(await h.controller.rollback(ID,candidate.ticket),true);assert.equal(h.def.manifest.version,manifest.version);
 assert.deepEqual(h.runtime.serialize(),h.snapshot);assert.equal(h.staged,false);assert.equal(h.locked,false);assert.equal(h.frozen,false);
});
test('failed candidate activation remains held until exact native rollback and reconstitutes old factory',async()=>{
 const h=await harness({badActivation:true});assert.equal((await h.controller.stage(candidate)).state,'reconcile-required');
 assert.equal(h.locked,true);assert.equal(await h.controller.rollback(ID,candidate.ticket),false);
 h.setNative('discarded');assert.equal(await h.controller.rollback(ID,candidate.ticket),true);assert.equal(h.def.manifest.version,manifest.version);assert.deepEqual(h.runtime.serialize(),h.snapshot);
});
test('actual module runtime keeps old namespace until candidate installation and rollback restores exact original references',()=>{
 const sandbox={window:{}};vm.createContext(sandbox);vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/core/plugins/module-runtime.js'),'utf8'),sandbox);
 const modules=sandbox.window.DKDSPluginModules,host=sandbox.window.DKDSPluginModuleHost,old={},next={};
 modules.define(ID,'x',old);const draft=host.beginReplacement(ID);modules.define(ID,'x',next);
 assert.equal(modules.get(ID,'x'),old);assert.throws(()=>modules.define('other','bad',{}),/Unexpected/);assert.equal(draft.install(),true);
 assert.equal(modules.get(ID,'x'),next);assert.equal(draft.rollback(),true);assert.equal(modules.get(ID,'x'),old);
});
