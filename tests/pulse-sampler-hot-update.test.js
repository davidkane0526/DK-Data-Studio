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

test('integer Pulse cycle count grows by one exact base cycle and preserves old short-wave boundaries',async()=>{
 const realm=toolRealm(false);await realm.plugin;
 const digest=x=>require('node:crypto').createHash('sha256').update(JSON.stringify([x.time,x.voltage])).digest('hex');
 // Digests from the actual released 1.9.33 bundled implementation.
 const cases=[
  [4,.5,1,['fd3fd55ac3cbbe623842b696280783d104b6d1bbda678617e8eff6a44f0fafe9','f21ce6a3ed55e94da9e42de4951850edb131ae45c3d7f27b330c21a8619caecf','45da5e9a1d3c7a23b541a0a8633d80f07e31a869d28b5b0260914ae694204dfa','bc9840bcc099f936f4213b5cbbbe0ef5c9c003a4e298244e5a6d8c7cc52f2643']],
  [-4,.5,2,['9c6f9c7203af241b5643c345b4bd4c17921136318c421eb9f8245df5d2fc1005','4cc594f6608d3d9747f44b0e0540f026fe7c492df6a111e5d79cc70dc1a9a791','ebbd4ae72712d43cdcf8034d0a89d779beaf2cb6c0d457e2a9edd7388dfafa8e','bcdcca09518ef85e04ff209a52a6a824906f0666f41786b7d77648a292bb740c']],
  [4,-.5,3,['b4e9257f5445f0e9e791c494a01c775c13419cee8e95f6edb361d73ee430deab','40604f810f91d4334346f7e36e5c6f8e54473af87fb47df3da28fd7248118980','d172e507a1930fa07088e79221109b74169e3b61c74b6eac8e8d56c21226682c','51550519129d6f9f75c7eaf47f1733582c709b5bb65bed68aa0e8164b493b76d']],
  [-4,-.5,4,['b2e73c50ccefcd8495a774f8bc458434d734dd5f2446e6f7919a31e3bba9531f','cb995563aa134ae25632abf7c03dc44b3fd6711502a84a348f43bf0d5c49feda','18e7bc0933f049b8c312cb03cf7490387076ed32f2c1baf2bac2a000c825eb66','d2df8db539629a4f868f248b33688a48a151db45e37f9761514537a2aaa7a2a0']],
  [2,4,5,['fdc10b56345646a488a3735ad79e3a49b3f339c6e3e5165e6b7d5dcbe95eaf86','83af929dc139c0d171213c688a757d8886da7e5d982ae96090e9c30968cdc39b','a3ec5f53fb88f702f9013065ce0c3b0d3beaa23a933d64cf2a65af1f05c940ff','c004f009224f31744ba92151d18cf9ca5515ec1be5fb4e4e4206283d81db6042']]
 ];
 for(const [voltageMax,voltageStep,sign,golden] of cases){
  const base={voltageMax,voltageStep,voltageRead:0,pulseTime:.05,readTime:.05,timeShift:0,ratio:1};
  const generate=cycle=>realm.domain.actions.generate({parameters:{...base,cycle}});
  [.25,.5,1,2].forEach((cycle,i)=>assert.equal(digest(generate(cycle)),golden[i],'legacy waveform '+sign+'/'+cycle));
  const one=generate(1),two=generate(2),growth=two.time.length-one.time.length,period=two.time.at(-1)-one.time.at(-1);
  for(const cycle of [3,4,128]){
    const out=generate(cycle);
    assert.equal(out.typeSign,sign);assert.equal(out.time.length,out.voltage.length);
    assert.equal(out.time.length,one.time.length+(cycle-1)*growth,'exact cycle count '+sign+'/'+cycle);
    assert.ok(Math.abs(out.time.at(-1)-(one.time.at(-1)+(cycle-1)*period))<1e-7,'exact duration');
    assert.ok(out.time.every((t,i)=>Number.isFinite(t)&&(!i||t>=out.time[i-1])));
    assert.ok(out.voltage.every(Number.isFinite));
  }
 }
});

test('corrected repetition preserves zero-read and shifted nonzero-read pulse counts; oversized new input cannot change saved segments',async()=>{
 const realm=toolRealm(false);await realm.plugin;
 for(const readTime of [0,.03])for(const [voltageMax,voltageStep] of [[4,.5],[-4,.5],[4,-.5],[-4,-.5]]){
   const parameters={voltageMax,voltageStep,voltageRead:-.2,pulseTime:.07,readTime,timeShift:.4,ratio:1.5};
   const generate=cycle=>realm.domain.actions.generate({parameters:{...parameters,cycle}});
   const one=generate(1),two=generate(2),twenty=generate(20);
   assert.equal(twenty.time.length,one.time.length+19*(two.time.length-one.time.length));
   assert.equal(twenty.time.length,twenty.voltage.length);
   assert.ok(twenty.time.every((t,i)=>Number.isFinite(t)&&(!i||t>=twenty.time[i-1])));
 }
 // A legacy saved segment can contain four actual cycles despite its
 // parameter saying three. Restoration keeps those exact arrays, never
 // regenerating or silently editing existing data.
 realm.domain.actions.clearChannel();
 realm.domain.actions.generate({parameters:{voltageMax:4,voltageStep:.5,voltageRead:0,pulseTime:.05,readTime:.05,timeShift:0,ratio:1,cycle:4}});
 realm.domain.actions.addSegment();
 const legacy=plain(realm.slice.serialize());
 legacy.channels.Vd.segments[0].params.cycle=3;
 realm.restore(legacy);
 assert.deepEqual(plain(realm.slice.serialize()),legacy);
 for(const parameters of [{cycle:1000000000},{voltageMax:2,voltageStep:1000000000,cycle:1}]){
   assert.throws(()=>realm.domain.actions.generate({parameters}),/脉冲边界点过多/);
   assert.deepEqual(plain(realm.slice.serialize()),legacy);
 }
 realm.domain.actions.generate({parameters:{cycle:3}});
 assert.deepEqual(plain(realm.slice.serialize()).channels.Vd.segments,legacy.channels.Vd.segments);
});
