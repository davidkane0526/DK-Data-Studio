'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {create,createOwnerIdentity,generation,canonicalizeStoredPackage}=require('../desktop/main-modules/plugin-hot-runtime');
const {create:transaction}=require('../src/core/plugins/kernel/modules/hot-update-transaction');
function fixture(){
 const pkg=version=>({manifest:{id:'example.extension',version,pluginType:'extension',enabled:false},files:{'index.js':version}});
 let selected=pkg('1'),commits=0,document='doc-a',windowOpen=false,active=false,locked=false,loadFails=false;
 let observed={manifest:selected.manifest,package:{...selected,packageGeneration:generation(selected)}},owner={};
 const event={owner};
 const planFor=next=>({manifest:next.manifest,pkg:next,previousPackage:selected,previousVersion:selected.manifest.version,installationKind:'external'});
 const native=create({canonicalize:p=>p,identify:e=>e?.owner===owner?{owner,document}:null,lookup:()=>selected,planFor,commit:plan=>{selected=plan.pkg;commits++;return selected;},hasWindow:()=>windowOpen});
 let removed=0;
 const core=transaction({inspect:()=>observed&&({...observed,active}),eligible:row=>!row.active&&row.manifest.pluginType==='extension'&&!row.manifest.window,
  lock:()=>{assert.equal(locked,false);locked=true;return()=>{locked=false;};},begin:args=>native.begin(event,args),
  finish:args=>native.finish(event,args),published:()=>({...selected,packageGeneration:generation(selected)}),
  remove:()=>{observed=null;removed++;},load:async next=>{if(next.manifest.version==='2'&&loadFails)throw Error('bad registration');observed={manifest:next.manifest,package:next};},changed:()=>{}});
 return {native,core,event,owner,pkg,planFor,get selected(){return selected;},get commits(){return commits;},get removed(){return removed;},get observed(){return observed;},
  stage(){const p=planFor(pkg('2'));const r=native.stage(event,p,p);core.stage('example.extension','2');return r;},
  active(){active=true;},window(){windowOpen=true;},navigate(){document='doc-b';native.revoke(owner);},fail(){loadFails=true;},otherVersion(){selected=pkg('3');},compete(next){selected=next;}};
}
test('inactive ordinary package activates exact validated generation without application restart',async()=>{
 const f=fixture();f.stage();assert.equal(f.selected.manifest.version,'1');assert.equal(f.commits,0);
 assert.equal((await f.core.apply('example.extension')).hotUpdateState,'applied');assert.equal(f.commits,1);
 assert.equal(f.selected.manifest.version,'2');assert.equal(f.observed.package.packageGeneration,generation(f.selected));
});
test('active renderer defers without changing disk or removing old definition',async()=>{
 const f=fixture();f.stage();f.active();assert.equal((await f.core.apply('example.extension')).hotUpdateState,'deferred-active');
 assert.equal(f.removed,0);assert.equal(f.commits,0);
});
test('candidate load failure rolls back old definition and never writes selection',async()=>{
 const f=fixture();f.stage();f.fail();assert.equal((await f.core.apply('example.extension')).hotUpdateState,'rollback');
 assert.equal(f.observed.manifest.version,'1');assert.equal(f.selected.manifest.version,'1');assert.equal(f.commits,0);
});
test('native compare-and-swap rejects wrong sender, stale digest and new window',()=>{
 const f=fixture();const r=f.stage(),args={id:'example.extension',version:'2',expectedPackageGeneration:generation(f.selected)};
 assert.equal(f.native.begin({owner:{}},args),null);assert.equal(f.native.begin(f.event,{...args,expectedPackageGeneration:'bad'}),null);
 f.window();assert.equal(f.native.begin(f.event,args),null);assert.equal(f.commits,0);
 assert.equal(r.stagedHotUpdate,true);
});
test('navigation invalidates exact owner-document trial and one-use ticket',()=>{
 const f=fixture();f.stage();const args={id:'example.extension',version:'2',expectedPackageGeneration:generation(f.selected)};
 const trial=f.native.begin(f.event,args);assert.ok(trial.ticket);assert.equal(f.native.begin(f.event,args),null);f.navigate();
 assert.equal(f.native.finish(f.event,{ticket:trial.ticket,keep:true}),false);assert.equal(f.commits,0);
});
test('external selection changed during trial never commits over newer generation',()=>{
 const f=fixture();f.stage();const trial=f.native.begin(f.event,{id:'example.extension',version:'2',expectedPackageGeneration:generation(f.selected)});f.otherVersion();
 assert.equal(f.native.finish(f.event,{ticket:trial.ticket,keep:true}),false);
 assert.equal(f.native.finish(f.event,{ticket:trial.ticket,keep:false}),true);assert.equal(f.native.finish(f.event,{ticket:trial.ticket,keep:false}),false);
 assert.equal(f.selected.manifest.version,'3');assert.equal(f.commits,0);
});
test('unsupported TOP or system package never obtains native staging transaction',()=>{
 const f=fixture();const p=f.planFor({...f.pkg('2'),manifest:{...f.pkg('2').manifest,window:{activity:'x'}}});
 assert.equal(f.native.stage(f.event,p,p),null);assert.equal(f.commits,0);
});

test('native owner identity rejects subframes/untrusted URL and revokes on navigation',()=>{
 const {EventEmitter}=require('node:events');
 const wc=new EventEmitter(),frame={url:'file:///studio/src/index.html?x=1'};wc.mainFrame=frame;wc.isDestroyed=()=>false;
 const revoked=[];let sequence=0;
 const identify=createOwnerIdentity({primary:()=>({webContents:wc}),expectedUrl:'file:///studio/src/index.html',
   revoke:owner=>revoked.push(owner),nonce:()=>String(++sequence)});
 assert.equal(identify({sender:wc,senderFrame:{...frame}}),null);
 assert.equal(identify({sender:new EventEmitter(),senderFrame:frame}),null);
 const before=identify({sender:wc,senderFrame:frame});
 assert.equal(before.owner,wc);wc.emit('did-start-navigation');
 const after=identify({sender:wc,senderFrame:frame});assert.notEqual(after.document,before.document);assert.deepEqual(revoked,[wc]);
 frame.url='https://untrusted.example/';assert.equal(identify({sender:wc,senderFrame:frame}),null);
});

test('Core adapter routes only disabled ordinary package through real native stage and commit',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(process.cwd(),'src/core/plugins/kernel/modules/hot-update-adapter.js'),'utf8');
 const f=fixture(),pkg=f.selected,id=pkg.manifest.id,externalPackages=new Map([[id,{...pkg,packageGeneration:generation(pkg)}]]);
 let definition={manifest:pkg.manifest,packageSource:'external'},enabled=false,lock=false;
 const context={state:{},definitions:[],active:new Map(),registries:new Map(),projectSlices:new Map(),cleanupByPlugin:new Map(),externalPackages,removeDefinition:()=>{definition=null;}};
 const bootstrap={definitionById:()=>definition,isDefinitionEnabled:()=>enabled};
 const lifecycle={pluginStateRow:d=>({...d.manifest}),listPluginStates:()=>definition?[definition.manifest]:[]};
 const host={pluginHotBegin:args=>f.native.begin(f.event,args),pluginHotFinish:args=>f.native.finish(f.event,args),pluginExternalList:async()=>({packages:[{...f.selected,packageGeneration:generation(f.selected)}]})};
 const stubs={'./context':context,'./bootstrap':bootstrap,'./lifecycle':lifecycle,'./events/history':{eventEmit(){}},'./hot-update-transaction':{create:transaction},'./algorithm-hot-owner':require('../src/core/plugins/kernel/modules/algorithm-hot-owner')};
 const mod={exports:{}};vm.runInNewContext(source,{module:mod,require:id=>stubs[id],window:{electronAPI:host},console});
 const adapter=mod.exports.create({loadPackagedPlugin:async(candidate,kind,{hot})=>{
   assert.equal(kind,'external');assert.equal(hot,true);definition={manifest:candidate.manifest,packageSource:'external'};externalPackages.set(id,candidate);
 },lockPackage:()=>{assert.equal(lock,false);lock=true;return()=>{lock=false;};}});
 f.stage();enabled=true;assert.equal((await adapter.stagePendingHotUpdate(id,'2')).hotUpdateState,'deferred-unsupported');assert.equal(f.commits,0);
 enabled=false;assert.equal((await adapter.applyPendingHotUpdate(id)).hotUpdateState,'applied');assert.equal(f.commits,1);assert.equal(adapter.managedPluginState(definition).version,'2');
});

test('real format2 ZIP projection pins each persisted generation across repeat updates and rollback',async()=>{
 const {normalizePluginPackage}=require('../desktop/plugin-package');
 const {writePluginPackage,readValidatedPluginPackageBytes}=require('../desktop/plugin-package-reader');
 const id='com.example.zip-hot';
 function pkg(version,requiresCore){
  return normalizePluginPackage({schema:1,manifest:{id,name:'ZIP hot proof',version,apiVersion:'1.19.0',entry:'plugin.js',pluginType:'extension',enabled:false,...(requiresCore===undefined?{}:{requiresCore})},
   files:{'plugin.js':'DKDSPlugins.define('+JSON.stringify({id,name:'ZIP hot proof',version,apiVersion:'1.19.0',pluginType:'extension',enabled:false})+',async()=>({}));'}});
 }
 const persisted=p=>readValidatedPluginPackageBytes(writePluginPackage(p));
 let selected=persisted(pkg('1.0.0')),commits=0,failedVersion=null,observed={manifest:selected.manifest,package:{...selected,packageGeneration:generation(selected)}};
 const owner={},event={};
 const planFor=p=>({pkg:p,manifest:p.manifest,installationKind:'external',previousPackage:selected,previousVersion:selected.manifest.version});
 const native=create({identify:()=>({owner,document:'doc'}),lookup:()=>selected,planFor,
  commit:plan=>{selected=persisted(plan.pkg);commits++;return plan.pkg;},hasWindow:()=>false});
 const core=transaction({inspect:()=>observed,eligible:()=>true,lock:()=>()=>{},begin:args=>native.begin(event,args),finish:args=>native.finish(event,args),
  published:()=>({...selected,packageGeneration:generation(selected)}),remove:()=>{observed=null;},
  load:async p=>{if(p.manifest.version===failedVersion)throw Error('fixture failure');observed={manifest:p.manifest,package:p};},changed:()=>{}});
 async function update(candidate){
  const plan=planFor(candidate),staged=native.stage(event,plan,plan);
  assert.equal(staged.package.packageGeneration,generation(persisted(candidate)));
  core.stage(id,candidate.manifest.version);return core.apply(id);
 }
 const second=pkg('2.0.0');assert.equal(Object.hasOwn(second.manifest,'requiresCore'),false);
 assert.deepEqual(canonicalizeStoredPackage(second).manifest.requiresCore,[]);
 assert.notEqual(generation(second),generation(persisted(second)));
 assert.equal((await update(second)).hotUpdateState,'applied');
 assert.equal(observed.package.packageGeneration,generation(selected));assert.equal(commits,1);
 failedVersion='3.0.0';const third=pkg(failedVersion,[]);
 assert.equal(Object.hasOwn(third.manifest,'requiresCore'),true);
 assert.equal((await update(third)).hotUpdateState,'rollback');
 assert.equal(selected.manifest.version,'2.0.0');assert.equal(commits,1);
 assert.equal(observed.package.packageGeneration,generation(selected));
 assert.equal((await update(pkg('4.0.0',[]))).hotUpdateState,'applied');
 assert.equal(selected.manifest.version,'4.0.0');assert.equal(observed.package.packageGeneration,generation(selected));assert.equal(commits,2);
});

test('native dormant stage reports exact install-confirmation conflict for competing same/different-version package, never writes',()=>{
 for(const version of ['1','3']){
  const f=fixture(),candidate=f.pkg('2'),confirmed=f.planFor(candidate);
  f.compete({...f.pkg(version),files:{'index.js':'competing bytes'}});
  const competing=f.selected,current=f.planFor(candidate);
  assert.throws(()=>f.native.stage(f.event,current,confirmed),{code:'PLUGIN_INSTALL_STATE_CHANGED',title:'插件版本已变更'});
  assert.equal(f.selected,competing);assert.equal(f.commits,0);
  assert.equal(f.native.begin(f.event,{id:'example.extension',version:'2',expectedPackageGeneration:generation(competing)}),null);
 }
});
