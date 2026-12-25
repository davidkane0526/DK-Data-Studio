'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('pulse sampler retains active result and async export/extraction without forced cancellation',async()=>{
  let manifest,activate,domain,resolveSave,resolveJob,sourceListener,registered,lifecycle;
  const live={create(spec){domain=spec;return {...spec,notify(){}};}};
  const ctx={runtime:{isAuxiliaryWindow:true},modules:{require(id){return id==='live-domain'?live:id==='cooperative-hot-lifecycle'?lifecycle:{mount(){return {controls:{},render(){}};}};}},project:{registerSlice(id,s){registered=s;}},status:{set(){}},data:{sources:{list:()=>[{artifactId:'a',name:'A'}]},artifacts:{get:()=>({})},model:{rows:()=>[{time:1,current:2}]}},ui:{activities:{add(){}},pages:{add:()=>({})},topWorkspace:{register(){}}},workspace:{openPage(){}},events:{on(i,f){sourceListener=f;return()=>{};}},io:{saveText:()=>new Promise(r=>resolveSave=r),clipboard:{writeText:()=>true}},tasks:{submit:()=>({promise:new Promise(r=>resolveJob=r)})}};
  const sandbox={DKDSPlugins:{define(m,f){manifest=m;activate=f;}}};sandbox.window={DKDSPluginModules:{define(_owner,_name,api){lifecycle=api;}}};
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/plugins/pulse-sampler-tool/cooperative-hot-lifecycle.js'),'utf8'),sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/plugins/pulse-sampler-tool/plugin.js'),'utf8'),sandbox);
  const plugin=await activate(ctx),owner={pluginId:manifest.id,version:manifest.version};
  assert.equal(plugin.prepareMainHotUpdate({...owner,version:'bad'}).ready,false);
  const lease=plugin.prepareMainHotUpdate(owner);assert.equal(lease.ready,true);
  assert.throws(()=>domain.actions.setParameters({voltageMax:5}),/paused/);
  sourceListener({});assert.equal(lease.release(),true);
  const saving=domain.actions.exportWave();assert.equal(plugin.prepareMainHotUpdate(owner).ready,false);resolveSave(true);await saving;
  const running=domain.actions.extract({analysis:{timeKey:'time',currentKey:'current'}});assert.equal(plugin.prepareMainHotUpdate(owner).ready,false);
  resolveJob({matched:1,totalPulse:1,readCurrent:[2],pulseCurrent:[],readVoltage:[1],pulseVoltage:[]});await running;
  assert.equal(plugin.prepareMainHotUpdate(owner).ready,false,'unserialized active result must not disappear');
  registered.reset();assert.equal(plugin.prepareMainHotUpdate(owner).ready,true);
});

// Each renderer has a separate realm and real source/candidate plugin instance.
function toolRealm(staged){
  let manifest,activate,lifecycle,domain,slice,activity,opened=[];
  const runtime={isAuxiliaryWindow:true,hotUpdateStaged:staged};
  let started=0,writes=0,sourceReads=0;
  const controls=Object.fromEntries(['voltageMax','voltageStep','voltageRead','pulseTime','readTime','timeShift','cycle','ratio'].map(k=>[k,{value:''}]));
  const ctx={runtime,modules:{require(id){if(id==='cooperative-hot-lifecycle')return lifecycle;if(id==='live-domain')return {create(spec){domain=spec;return {...spec,notify(){}};}};return {mount(){return {controls,render(snapshot){for(const k of Object.keys(controls))controls[k].value=String(snapshot.active.params[k]);}};}};}},
    project:{registerSlice(_id,hooks){slice=hooks;}},status:{set(){}},data:{sources:{list:()=>{sourceReads++;return [{artifactId:'fixture-source',name:'Fixture'}];}},artifacts:{get:()=>({})},model:{rows:()=>[{time:1,current:2}]}},
    ui:{activities:{add(row){activity=row;}},pages:{add:()=>({})},topWorkspace:{register(){}}},workspace:{openPage(id){opened.push(id);}},events:{on(){return()=>{};}},io:{saveText:async()=>{writes++;return true;},clipboard:{writeText:()=>{writes++;return true;}}},tasks:{submit(){started++;return {promise:Promise.resolve({matched:1,totalPulse:1,readCurrent:[2],pulseCurrent:[],readVoltage:[1],pulseVoltage:[]})};}}};
  const sandbox={DKDSPlugins:{define(m,f){manifest=m;activate=f;}}};sandbox.window={DKDSPluginModules:{define(_owner,_name,api){lifecycle=api;}}};vm.createContext(sandbox);
  for(const file of ['cooperative-hot-lifecycle.js','plugin.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/plugins/pulse-sampler-tool',file),'utf8'),sandbox);
  return {runtime,manifest,get plugin(){return activate(ctx);},get domain(){return domain;},get slice(){return slice;},restore(value){slice.restore(vm.runInContext('JSON.parse('+JSON.stringify(JSON.stringify(value))+')',sandbox));},get started(){return started;},get writes(){return writes;},get sourceReads(){return sourceReads;},get opened(){return opened.slice();},open(){return activity.onActivate();}};
}
const exactOwner=(manifest,session,version=manifest.version)=>({pluginId:manifest.id,version,activityId:'pulse-sampler-tool',ownerId:'owner-fixture',projectId:'project-fixture',tabId:'tab-fixture',sessionId:session,documentGeneration:'doc-'+session});
const plain=x=>JSON.parse(JSON.stringify(x));
test('Pulse independent owner/candidate preserve exact checkpoint, inhibit actual operations until publication and do not cancel or rewrite original data',async()=>{
 const old=toolRealm(false),oldPlugin=await old.plugin;
 old.domain.actions.setParameters({voltageMax:6});old.domain.actions.generate();assert.equal(old.domain.actions.addSegment(),true);
 const expected=plain(old.slice.serialize());
 const previous=exactOwner(old.manifest,'old');
 assert.equal(oldPlugin.prepareHotUpdate({...previous,activityId:'other'}).ready,false);
 const lease=oldPlugin.prepareHotUpdate(previous);assert.equal(lease.ready,true);assert.equal(lease.verify(),true);
 assert.throws(()=>old.domain.actions.setParameters({voltageMax:9}),/paused/);assert.deepEqual(plain(old.slice.serialize()),expected);
 const next=toolRealm(true),candidate=await next.plugin;
 // Restore into the actual plugin realm; host isolation is represented by the
 // real runtime.hotUpdateStaged bit, no data/task operation is allowed until host release.
 next.restore(expected);
 const owner=exactOwner(next.manifest,'next'),request={owner,checkpointReceipt:'receipt-fixture'};
 assert.deepEqual(plain(next.slice.serialize()),expected);
 assert.equal(candidate.hotUpdateReady({...request,owner:{...owner,pluginId:'wrong'}}),false);
 assert.equal(candidate.hotUpdateReady(request),true);assert.equal(candidate.commitHotUpdate({...request,checkpointReceipt:'wrong'}),false);
 assert.equal(candidate.commitHotUpdate(request),true);assert.throws(()=>next.domain.actions.setParameters({voltageMax:12}),/paused/);
 assert.equal(candidate.publishHotUpdate(request),true);assert.throws(()=>next.domain.actions.setParameters({voltageMax:12}),/paused/);
 assert.equal(next.started,0);assert.equal(next.writes,0);assert.deepEqual(plain(next.slice.serialize()),expected);
 assert.deepEqual(plain(old.slice.serialize()),expected);assert.equal(old.started,0);assert.equal(old.writes,0);
 // Only the host may release the staged barrier. Candidate then accepts a new
 // ordinary edit, and the source lease remains held until exact retirement.
 next.runtime.hotUpdateStaged=false;next.domain.actions.setParameters({voltageMax:7.5});assert.notDeepEqual(plain(next.slice.serialize()),expected);
 assert.equal(lease.verify(),true);assert.equal(lease.release(),true);
 assert.deepEqual(plain(old.slice.serialize()),expected);
});
test('candidate rollback stays blocked and stale or mutated checkpoint cannot publish',async()=>{
 const next=toolRealm(true),candidate=await next.plugin,owner=exactOwner(next.manifest,'rollback'),r={owner,checkpointReceipt:'receipt'};
 assert.equal(candidate.hotUpdateReady(r),true);assert.equal(candidate.commitHotUpdate(r),true);
 const bad=plain(next.slice.serialize());bad.channels.Vd.params.voltageMax=12;next.restore(bad);
 assert.equal(candidate.publishHotUpdate(r),false);assert.equal(candidate.rollbackHotUpdate(r),true);
 next.runtime.hotUpdateStaged=false;assert.throws(()=>next.domain.actions.setParameters({voltageMax:13}),/paused/);
 assert.equal(next.started,0);assert.equal(next.writes,0);
});

test('actual hidden candidate mounts its own presentation before Ready without refreshing or changing checkpoint',async()=>{
 const old=toolRealm(false),source=await old.plugin;
 const checkpoint=plain(old.slice.serialize()),lease=source.prepareHotUpdate(exactOwner(old.manifest,'source'));
 assert.equal(lease.ready,true);old.open();assert.deepEqual(old.opened,[],'leased original must remain inhibited');
 const next=toolRealm(true),candidate=await next.plugin;next.restore(checkpoint);
 const reads=next.sourceReads;
 next.open();
 assert.deepEqual(next.opened,['pulseSamplerToolPage'],'native Ready requires the owned visible page inside the hidden candidate');
 assert.equal(next.sourceReads,reads,'staged mount must not refresh or mutate selected sources');
 assert.deepEqual(plain(next.slice.serialize()),checkpoint);
 assert.throws(()=>next.domain.actions.setParameters({voltageMax:12}),/paused/);
 const request={owner:exactOwner(next.manifest,'candidate'),checkpointReceipt:'receipt'};
 assert.equal(candidate.hotUpdateReady(request),true);assert.equal(candidate.commitHotUpdate(request),true);assert.equal(candidate.publishHotUpdate(request),true);
 assert.equal(next.started,0);assert.equal(next.writes,0);assert.deepEqual(plain(next.slice.serialize()),checkpoint);
 assert.equal(lease.verify(),true);assert.equal(lease.release(),true);
});
