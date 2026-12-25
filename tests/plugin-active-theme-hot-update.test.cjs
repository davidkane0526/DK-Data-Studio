'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const tx=require('../src/core/plugins/kernel/modules/hot-update-transaction');
const contract=require('../sdk/theme-contract');
const adapterSource=read('src/core/plugins/kernel/modules/hot-update-adapter.js');
function fixture({fail=false,unsupported=false,inert=false}={}){
 const id='org.dkds.fixture.themehot',profile=id+':default',storage=new Map([['dkds.appearance.v1','light'],['dkds.theme-profile.v1',profile]]),values=new Map(),trace=[];
 const documentElement={dataset:{},style:{setProperty(n,v){values.set(n,String(v));},removeProperty(n){values.delete(n);}}};
 const w={document:{documentElement,body:null},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
 getComputedStyle:()=>({getPropertyValue:k=>values.get(k)||''}),matchMedia:()=>({matches:false}),CustomEvent:class{constructor(type,init={}){this.type=type;this.detail=init.detail;}},
 dispatchEvent:()=>true,addEventListener:()=>{},removeEventListener:()=>{},DKDSThemeContract:contract,DKDSStyleGate:{KINDS:{CONFIG_TOKEN:'configuration-token'},set:(e,k,v)=>e.style.setProperty(k,v),setToken:(e,k,v)=>e.style.setProperty(k,v),remove:(e,k)=>e.style.removeProperty(k)},DKDSFrameScheduler:{PRIORITY:{GENERAL:50},schedule(_id,fn){fn();return()=>{};}}};
 w.window=w;vm.runInNewContext(read('src/core/theme/runtime.js'),w);
 const T=w.DKDSTheme;
 const state={superPluginId:null},definitions=[],active=new Map(),cleanupByPlugin=new Map(),themeRegistrationCleanups=new WeakSet(),externalPackages=new Map(),projectSlices=new Map(),registries=new Map();
 const manifest=version=>({id,version,entry:'plugin.js',pluginType:inert?'extension':'theme',requiresCore:inert?['runtime']:['ui.theme'],capabilities:inert?[]:['ui.theme'],scripts:['plugin.js']});
 const old={manifest:manifest('1.2.0'),scriptBase:'old'},next={manifest:manifest('2.0.0'),scriptBase:'candidate'};
 let rawLoads=0,oldActivations=0,oldDeactivations=0,locked=false,published=old;
 const register=(owner,local,spec)=>{const h=T.registerProfile(owner+':'+local,{...spec,owner});const cleanup=()=>h.dispose();themeRegistrationCleanups.add(cleanup);cleanupByPlugin.get(owner).push(cleanup);return h;};
 const definition=(pkg,oldVersion)=>({manifest:pkg.manifest,packageSource:'external',async activate(){
   if(oldVersion)oldActivations++;
   if(inert)return null;
   const h=register(id,'default',{label:oldVersion?'old':'new',modes:{light:{tokens:{canvas:oldVersion?'#112233':'#445566'}},dark:{}}});
   if(fail&&!oldVersion)throw Error('theme validation failed');
   return {deactivate(){if(oldVersion)oldDeactivations++;h.dispose();}};
 }});
 async function activate(d){cleanupByPlugin.set(id,[()=>{}]);try{const instance=await d.activate();active.set(id,{manifest:d.manifest,instance,baseCleanupCount:1});}catch(error){for(const fn of cleanupByPlugin.get(id)||[])fn();cleanupByPlugin.delete(id);throw error;}}
 async function deactivate(){const live=active.get(id);await live?.instance?.deactivate?.();for(const fn of cleanupByPlugin.get(id)||[])fn();cleanupByPlugin.delete(id);active.delete(id);}
 const lookup=x=>definitions.find(d=>d.manifest.id===x);
 const oldDef=definition(old,true);
 definitions.push(oldDef);externalPackages.set(id,old);
 const context={state,definitions,active,cleanupByPlugin,themeRegistrationCleanups,externalPackages,projectSlices,registries,removeDefinition(x){const i=definitions.findIndex(d=>d.manifest.id===x);if(i>=0)definitions.splice(i,1);}};
 const mockRequire=p=>p==='../../../../product/native-analysis-policy'?require('../src/product/native-analysis-policy'):p==='./context'?context:p==='./bootstrap'?{definitionById:lookup,isDefinitionEnabled:()=>true}:p==='./lifecycle'?{pluginStateRow:d=>({id:d.manifest.id}),listPluginStates:()=>[]}:p==='./events/history'?{eventEmit(){}}:p==='./hot-update-transaction'?tx:p==='./algorithm-hot-owner'?require('../src/core/plugins/kernel/modules/algorithm-hot-owner'):require(p);
 w.DKDSTauriPluginStageHost={hotBegin:async args=>{trace.push(['begin',args]);return {ticket:'native-approved',package:next}},hotFinish:async args=>{trace.push(['finish',args]);published=args.keep?next:old;return true;},list:async()=>({packages:[published]})};
 const module={exports:{}};vm.runInNewContext(adapterSource,{module,require:mockRequire,window:w,Object,Array,Number,Map,Set,WeakSet,console});
 const coordinator=module.exports.create({lockPackage:()=>{if(locked)return null;locked=true;const release=()=>{locked=false};release.activate=activate;release.deactivate=deactivate;return release;},loadPackagedPlugin:async pkg=>{
   rawLoads++;trace.push(['script',pkg.manifest.version,T.profile(),T.preview().tokens.canvas]);
   const d=definition(pkg,false);definitions.push(d);externalPackages.set(id,pkg);return d;
 }});
 const ready=activate(oldDef).then(()=>{if(unsupported)projectSlices.set(id,new Map([['owned',{}]]));});
 return {ready,coordinator,id,profile,T,storage,values,trace,old,next,get current(){return externalPackages.get(id)},get rawLoads(){return rawLoads},get oldActivations(){return oldActivations},get oldDeactivations(){return oldDeactivations},get locked(){return locked}};
}
test('selected ordinary theme updates from 1.2 to 2.0 without a default profile or raw old script replay',async()=>{
 const f=fixture();await f.ready;assert.equal(f.T.profile(),f.profile);assert.equal(f.T.preview().tokens.canvas,'#112233');
 const result=await f.coordinator.stagePendingHotUpdate(f.id,'2.0.0');
 assert.equal(result.hotUpdateState,'applied');assert.equal(f.current,f.next);assert.equal(f.T.profile(),f.profile);
 assert.equal(f.T.preferredProfile(),f.profile);assert.equal(f.storage.get('dkds.theme-profile.v1'),f.profile);
 assert.equal(f.T.preview().tokens.canvas,'#445566');assert.equal(f.rawLoads,1);assert.equal(f.oldActivations,1);assert.equal(f.oldDeactivations,1);
 assert.deepEqual(f.trace.find(r=>r[0]==='script'),['script','2.0.0',f.profile,'#112233']);
 assert.equal(f.trace.filter(r=>r[0]==='finish').length,1);
});
test('failed theme activation keeps old profile and approved rollback without replaying old script',async()=>{
 const f=fixture({fail:true});await f.ready;
 const result=await f.coordinator.stagePendingHotUpdate(f.id,'2.0.0');
 assert.equal(result.hotUpdateState,'rollback');assert.equal(result.requiresRestart,false);
 assert.equal(f.current,f.old);assert.equal(f.T.profile(),f.profile);assert.equal(f.T.preferredProfile(),f.profile);
 assert.equal(f.T.preview().tokens.canvas,'#112233');assert.equal(f.rawLoads,1);assert.equal(f.oldActivations,2);
 assert.deepEqual(f.trace.filter(r=>r[0]==='finish').map(r=>r[1].keep),[false]);assert.equal(f.locked,false);
});
test('loaded inert extension is eligible, but actual project ownership is unsupported and never starts a native trial',async()=>{
 const a=fixture({inert:true});await a.ready;
 assert.equal((await a.coordinator.stagePendingHotUpdate(a.id,'2.0.0')).hotUpdateState,'applied');
 const b=fixture({unsupported:true});await b.ready;
 const status=await b.coordinator.stagePendingHotUpdate(b.id,'2.0.0');
 assert.equal(status.hotUpdateState,'deferred-unsupported');assert.equal(status.requiresRestart,true);assert.equal(b.trace.length,0);
});

test('approved Pulse full main factory uses exact dedicated coordinator without pretending unopened tool updated',async()=>{
 const id='com.dkds.tools.pulse-sampler',digest='b'.repeat(64),seen=[],old={manifest:{id,version:'1.9.33'}},next={manifest:{id,version:'1.9.34'}};
 let current=old,open=false;
 const module={exports:{}},context={active:new Map([[id,{registrationOnly:false}]]),state:{},definitions:[old],registries:new Map(),projectSlices:new Map(),cleanupByPlugin:new Map(),themeRegistrationCleanups:new WeakSet(),externalPackages:new Map(),removeDefinition:()=>assert.fail('generic removal used')};
 const w={DKDSTauriPluginStageHost:{signedPulse:{productAvailable:true}},DKDSTauriActivityHost:{async updateDedicatedPlugin(i,p){seen.push([i,JSON.parse(JSON.stringify(p))]);if(!open)return {state:'deferred-unsupported',reason:'no-open-owner'};current=next;return {state:'applied'};}}};
 const req=p=>p==='../../../../product/native-analysis-policy'?require('../src/product/native-analysis-policy'):p==='./context'?context:p==='./bootstrap'?{definitionById:()=>current,isDefinitionEnabled:()=>true}:p==='./lifecycle'?{pluginStateRow:d=>({id,version:d.manifest.version}),listPluginStates:()=>[]}:p==='./events/history'?{eventEmit(){}}:p==='./hot-update-transaction'?tx:p==='./algorithm-hot-owner'?require('../src/core/plugins/kernel/modules/algorithm-hot-owner'):require(p);
 vm.runInNewContext(adapterSource,{module,require:req,window:w,Object,Array,Number,Map,Set,WeakSet,console});
 const adapter=module.exports.create({loadPackagedPlugin:()=>assert.fail('generic load used'),lockPackage:()=>assert.fail('generic lease used')});
 const pending=await adapter.stagePendingHotUpdate(id,'1.9.34',digest);
 assert.equal(pending.version,'1.9.33');assert.equal(pending.hotUpdateReason,'no-open-owner');
 open=true;
 const applied=await adapter.applyPendingHotUpdate(id);assert.equal(applied.hotUpdateState,'applied');assert.equal(applied.version,'1.9.34');
 assert.deepEqual(seen,[[id,{version:'1.9.34',packageDigest:digest}],[id,{version:'1.9.34',packageDigest:digest}]]);
});
