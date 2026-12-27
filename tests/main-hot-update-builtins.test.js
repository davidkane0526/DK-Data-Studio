'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const owner=(id,version)=>({pluginId:id,version,projectId:'p',tabId:'t',activityId:'a',ownerId:'main',sessionId:'doc',documentGeneration:'g'});
function moduleApi(p){let api;vm.runInNewContext(read(p),{window:{DKDSPluginModules:{define(_id,_name,value){api=value;}}}});return api;}
test('audited static provider leases are scoped, single-use, no activation or teardown required',async()=>{
 for(const p of ['scientific-data-contracts','aurora-pop-theme','thin-glass-theme','pixel-theme']){
  let manifest,activate,registrations=0;
  const DKDSPlugins={define(m,fn){manifest=m;activate=fn;}};vm.runInNewContext(read('src/plugins/'+p+'/plugin.js'),{DKDSPlugins,window:{DKDSPlugins}});
  const instance=await activate({manifest,data:{types:{register(){registrations++;}}},ui:{theme:{register(){registrations++;return {dispose(){throw Error('teardown not allowed');}};}}}});
  assert.ok(registrations>0);const scope=owner(manifest.id,manifest.version);
  assert.equal(instance.prepareMainHotUpdate({...scope,version:'wrong'}).ready,false);
  const lease=instance.prepareMainHotUpdate(scope);assert.equal(lease.ready,true);assert.strictEqual(lease.owner,scope);
  assert.equal(instance.prepareMainHotUpdate(scope).ready,false);assert.equal(lease.release(),true);assert.equal(lease.release(),false);
 }
});
test('shell navigation lease suppresses queued DOM/layout work and resumes exactly once',async()=>{
 let activate;const queue=[],events={},listeners={};let reads=0;
 const document={querySelector(){reads++;return null;}};
 class Observer{observe(){}disconnect(){}}
 const window={DKDSHostRecipes:{register(_id,fn){activate=fn;}},ResizeObserver:Observer,addEventListener:(name,fn)=>listeners[name]=fn,removeEventListener(){}};
 vm.runInNewContext(read('src/core/recipes/shell-navigation.js'),{window,document,DKDSHostRecipes:window.DKDSHostRecipes,MutationObserver:Observer,ResizeObserver:Observer,requestAnimationFrame:fn=>queue.push(fn)});
 const manifest={id:'builtin.shell-navigation',version:'1.2.0'},instance=await activate({manifest,events:{on:(name,fn)=>events[name]=fn},ui:{activities:{active:()=>''}}});
 const lease=instance.prepareMainHotUpdate(owner(manifest.id,manifest.version));assert.equal(lease.ready,true);
 const before=reads;queue.shift()();events['activity:changed']();listeners['dkds:shell-navigation-reflow']();assert.equal(reads,before);assert.equal(queue.length,0);
 assert.equal(lease.release(),true);assert.equal(queue.length,1);queue.shift()();assert.ok(reads>before);
});
test('workspace safeguards defers pending import and blocks new commit without authorization prompt',async()=>{
 let activate,click,pending=true,confirmed=0;const queue=[];
 const row={querySelector:()=>({textContent:'file.csv',getAttribute:()=>'/path/file.csv'}),classList:{remove(){},add(){} }};
 const commit={addEventListener(_name,fn){click=fn;},removeEventListener(){}};
 const document={querySelectorAll:()=>pending?[row]:[],querySelector:s=>s==='#importCommitBtn'?commit:null};
 const window={DKDSHostRecipes:{register(_id,fn){activate=fn;}},confirm(){confirmed++;return true;}};
 vm.runInNewContext(read('src/core/recipes/workspace-safeguards.js'),{window,document,queueMicrotask:fn=>queue.push(fn),MutationObserver:class{observe(){}disconnect(){}}});
 const manifest={id:'builtin.workspace-safeguards',version:'1.1.0'};
 const instance=await activate({manifest,project:{create:()=>({})},events:{on(){}},status:{set(){}}});
 const scope=owner(manifest.id,manifest.version);assert.equal(instance.prepareMainHotUpdate(scope).ready,false);pending=false;
 const lease=instance.prepareMainHotUpdate(scope);assert.equal(lease.ready,true);
 let blocked=0;click({preventDefault(){blocked++;},stopImmediatePropagation(){blocked++;}});assert.equal(blocked,2);assert.equal(confirmed,0);
 queue.shift()();assert.equal(lease.release(),true);assert.equal(queue.length,1);
});
test('data center real admission rejects in-flight formula and direct mutation, resumes only exact release',async()=>{
 const manifest={id:'builtin.data-center',version:'x'},ctx={manifest,runtime:{hotUpdateStaged:false}};
 const C=moduleApi('src/plugins/data-center/controller.js'),hot=C.createHotUpdateAdmission(ctx),scope=owner(manifest.id,manifest.version);
 const commands=moduleApi('src/plugins/data-center/command-runtime.js');let handler,settle,writes=0;
 Object.assign(ctx,{data:{artifacts:{get:()=>({kind:'data.table'}),upsert(){writes++;}}},workflow:{buildSequentialRecipe:()=>({}),run:()=>new Promise(resolve=>settle=resolve)},commands:{register(_id,fn){handler=fn;}}});
 commands.register(ctx,{hot,model:{deepClone:v=>JSON.parse(JSON.stringify(v)),isArtifact:v=>!!v?.id},projectSignal:()=>({throwIfAborted(){}})});
 const running=handler({artifactId:'raw',parameters:{}});assert.equal(hot.prepare(scope,()=>true).ready,false);
 settle({outputs:{result:{id:'new-derived'}}});await running;assert.equal(writes,1);
 const lease=hot.prepare(scope,()=>true);assert.equal(lease.ready,true);assert.throws(()=>handler({artifactId:'raw',parameters:{}}),/HOT_UPDATE_PENDING/);
 assert.equal(writes,1);assert.equal(lease.release(),true);assert.equal(lease.release(),false);
 ctx.runtime.hotUpdateStaged=true;assert.throws(()=>hot.run(()=>{writes++;}),/HOT_UPDATE_PENDING/);assert.equal(writes,1);
});
test('status monitor waits for actual poll and blocks devtools/LAN operations while leased or staged',async()=>{
 let manifest,activate,interval,reads=0,opens=0,toggles=0,resolveRead=null,defer=false,resolveToggle=null,deferToggle=false,deferGetter=false,resolveGetter=null;
 vm.runInNewContext(read('src/plugins/status-monitor/plugin.js'),{window:{},DKDSStatusMonitorThemeLayout:{positionThemePanel(){}},DKDSPlugins:{define(m,fn){manifest=m;activate=fn;}}});
 const makeElement=(className='')=>{const set=new Set(className.split(/\s+/));return {classList:{add:x=>set.add(x),remove:x=>set.delete(x),contains:x=>set.has(x),toggle(x,v){if(v)set.add(x);else set.delete(x);}},querySelectorAll:()=>[],querySelector:()=>null,remove(){},setAttribute(){},contains(){return false;}};};
 const elements=new Map(),lookup=key=>{if(!elements.has(key))elements.set(key,makeElement());return elements.get(key);},actions={};
 const runtimeService={getStatus(){reads++;return defer?new Promise(resolve=>resolveRead=resolve):Promise.resolve({memory:{}});},getDevToolsState(){return deferGetter?new Promise(resolve=>resolveGetter=resolve):Promise.resolve({open:false});},toggleDevTools(){toggles++;return deferToggle?new Promise(resolve=>resolveToggle=resolve):Promise.resolve({open:true});}};
 const lanService={getStatus:async()=>({running:false}),openPanel(){opens++;return Promise.resolve(true);}};
 const runtime={isWebClient:false,hotUpdateStaged:false};
 const ctx={manifest,runtime,services:{require:id=>id==='runtime'?runtimeService:lanService},status:{set(){}},events:{on(){}},ui:{statusBar:{add(spec){actions[spec.id]=spec;return {update(){},element:makeElement()};}},dom:{create:(_tag,spec)=>makeElement(spec.className),query:(key)=>lookup(key),root:()=>lookup('root'),append(){},on(){},all:()=>[],style(){},frame:fn=>fn(),timeout:()=>()=>{},interval:fn=>{interval=fn;return()=>{};}}}};
 const instance=await activate(ctx),scope=owner(manifest.id,manifest.version);
 defer=true;interval();assert.equal(instance.prepareMainHotUpdate(scope).reason,'STATUS_POLL_INFLIGHT');resolveRead({memory:{}});await new Promise(resolve=>setImmediate(resolve));defer=false;
 deferGetter=true;interval();await new Promise(setImmediate);assert.equal(instance.prepareMainHotUpdate(scope).reason,'STATUS_POLL_INFLIGHT');resolveGetter({open:false});await new Promise(setImmediate);deferGetter=false;
 const lease=instance.prepareMainHotUpdate(scope);assert.equal(lease.ready,true);const before=reads;
 interval();actions.devtools.onClick();actions['lan-web'].onClick();assert.equal(reads,before);assert.equal(opens,0);assert.equal(toggles,0);
 assert.equal(lease.release(),true);deferToggle=true;const toggling=actions.devtools.onClick();assert.equal(instance.prepareMainHotUpdate(scope).ready,false);assert.equal(instance.prepareMainHotUpdate(scope).reason,undefined);resolveToggle({open:true});await toggling;deferToggle=false;await actions['lan-web'].onClick();assert.equal(opens,1);assert.equal(toggles,1);
 runtime.hotUpdateStaged=true;interval();actions.devtools.onClick();assert.equal(reads,before);assert.equal(toggles,1);
});
test('actual app artifact/source/history mutation entry points refuse old held and staged main before touching store',()=>{
 const module={exports:{}},state={mainHotUpdateHeld:true,artifactStore:{}};
 let writes=0;
 for(const name of ['add','upsert','publish','batch','remove','transactColumn'])state.artifactStore[name]=()=>{writes++;return true;};
 vm.runInNewContext(read('src/app/modules/data-artifact-host.js'),{module,window:{},require:id=>id==='./context'?{state}:{}});
 const api=module.exports.artifactHostApi(),sources=module.exports.dataSourceHostApi(),history=module.exports.projectHistoryHostApi();
 const denied=()=>{for(const fn of [()=>api.add({}),()=>api.upsert({}),()=>api.publish({}),()=>api.batch(()=>{}),()=>api.remove('raw'),()=>api.transactColumn({},()=>{}),()=>sources.setAssignments({},[]),()=>sources.rename({},'x'),()=>sources.setExcluded({},true),()=>sources.remove({}),()=>history.commitArtifactMutation({})])assert.throws(fn,/热更新/);};
 denied();assert.equal(writes,0);state.mainHotUpdateHeld=false;state.mainHotUpdateStaged=true;denied();assert.equal(writes,0);
});

test('Data Center real feature startup binds every hot callback before first UI registration and guarded CSV export preserves source',async()=>{
 const modules=new Map(),window={DKDSPluginModules:{define(_id,name,value){modules.set(name,value);},get(_id,name){return modules.get(name);}}};
 const scope={window,console};vm.createContext(scope);
 for(const file of ['controller.js','table-csv.js','artifact-catalog.js','feature-runtime.js'])vm.runInContext(read('src/plugins/data-center/'+file),scope,{filename:file});
 const feature=modules.get('feature-runtime'),saved=[],source={id:'raw-data',kind:'data.table',name:'sample',rowCount:2,
  columns:[{key:'V',name:'V',dtype:'float64',values:[-1,2]},{key:'I',name:'I',dtype:'float64',values:[3,NaN]}],metadata:{raw:true}};
 const immutable=JSON.stringify(source),manifest={id:'builtin.data-center',version:'fixture'},runtime={isAuxiliaryWindow:false,hotUpdateStaged:false},viewState={activeArtifactId:source.id};
 let firstRegistration=0,resolveSave;
 // Execute the actual mount prologue, deliberately stopping at the first UI
 // registration boundary. This detects TDZ before page construction without a
 // fake DOM or bypassing the real export/hot-admission implementations.
 const boundary=Error('fixture reached first UI registration');
 const ctx={manifest,runtime,modules:{require:name=>modules.get(name)},data:{model:{isArtifact:v=>!!v?.kind,COLUMN_BUFFER_DTYPES:['float64']},formula:{},
  artifacts:{revision:()=>1,listMetadata:()=>[{...source,artifactRevision:1}],get:id=>id===source.id?source:null}},
  ui:{dom:{},activities:{add(){firstRegistration++;throw boundary;}}},
  io:{saveCsv:(text,name)=>{saved.push({text,name});return new Promise(resolve=>resolveSave=resolve);}},status:{set(){}}};
 const gate=modules.get('controller').createHotUpdateAdmission(ctx),callbacks=new Map();
 const hot={...gate,wrap(fn){const wrapped=gate.wrap(fn);callbacks.set(fn.name,wrapped);return wrapped;}};
 const controller={hotUpdate:hot,store:{},getState:()=>viewState};
 await assert.rejects(feature.mount(ctx,controller,{},{}),error=>error===boundary);
 assert.equal(firstRegistration,1);
 const exp=callbacks.get('exportActiveTableCsvImpl');assert.equal(typeof exp,'function');
 const identity=owner(manifest.id,manifest.version),pending=exp();
 assert.equal(saved.length,1);assert.deepEqual(saved[0],{text:'V,I\n-1,3\n2,',name:'sample.csv'});
 assert.equal(gate.prepare(identity,()=>true).ready,false,'real asynchronous export blocks hot lease while in flight');
 resolveSave(true);assert.equal(await pending,true);
 const held=gate.prepare(identity,()=>true);assert.equal(held.ready,true);assert.equal(exp(),false);assert.equal(saved.length,1);assert.equal(held.release(),true);
 runtime.hotUpdateStaged=true;assert.equal(exp(),false);assert.equal(saved.length,1);assert.equal(JSON.stringify(source),immutable);
});
