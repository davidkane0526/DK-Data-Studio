'use strict';
const fs=require('fs');const path=require('path');const vm=require('vm');const assert=require('assert');
const root=path.resolve(__dirname,'..');const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const app=read('src/generated/runtime/app.js'),main=read('desktop/main.js'),mainAux=read('desktop/main-modules/auxiliary-window-runtime.js'),preload=read('desktop/preload.js'),aux=read('src/plugin-window/runtime.js'),dc=read('src/plugins/data-center/feature-runtime.js'),sdk=read('sdk/plugin-api.d.ts');
assert(preload.includes("pushActivityArtifactDelta: payload => ipcRenderer.send('windows:ownerArtifactDelta'")&&preload.includes('onOwnerArtifactDelta: callback =>'),'Preload must expose owner/TOP Artifact delta IPC.');
assert(main.includes("ipcMain.on('windows:ownerArtifactDelta'")&&main.includes('routeArtifactDelta(event,payload)'), 'Main process must delegate live Artifact delta routing.');
assert(mainAux.includes('function routeArtifactDelta(event,payload={})')&&mainAux.includes("win.webContents.send('windows:ownerArtifactDelta'")&&mainAux.includes("owner.webContents.send('windows:activityProjectSnapshot'"),'Auxiliary-window runtime must own bidirectional live Artifact delta forwarding.');
assert(app.includes('function pushArtifactDeltaToActivityWindows(')&&app.includes("pushArtifactDeltaToActivityWindows(importDelta,'import')"),'Import commits must publish exact Artifact deltas to open TOP windows.');
assert(aux.includes('function applyOwnerArtifactDelta(')&&aux.includes("type:'owner-sync'"),'Dedicated TOP runtime must apply owner deltas locally.');
assert(!aux.includes('syncLegacyDatasetArtifacts')&&!aux.includes('project.datasets'),'Dedicated TOP runtime must not merge a second legacy dataset source.');
assert(dc.includes("ctx.data.artifacts.listMetadata({includeTransient:true})"),'Data Center must read the live Artifact Store through the current lightweight metadata contract.');
assert(sdk.includes('export interface DKDSDataModelRuntime')&&sdk.includes('rows(table:any'),'SDK must expose canonical DataTable row projection.');
const sandbox={window:{},console,structuredClone,crypto:global.crypto};sandbox.window.window=sandbox.window;vm.createContext(sandbox);vm.runInContext(read('src/core/data/artifact-store.js'),sandbox,{filename:'data-artifact-store.js'});vm.runInContext(read('src/core/data/model.js'),sandbox,{filename:'data-model.js'});const D=sandbox.window.DKDSData;
const table=D.createTable({id:'source:vth',name:'Vth transfer',semanticType:'science.transport.iv',metadata:{importedSource:true,dataAssignments:['com.dkds.transfer-vth-lab'],vg:0},source:{path:'C:/data/vth.txt'},columns:[{key:'Vd',role:'x',values:[-1,0,1]},{key:'Id',role:'y',values:[1e-12,2e-10,2e-9]},{key:'Vg',role:'group',values:[0,0,0]}]});
const store=D.createStore([table]);const rows=store.list({includeTransient:true});assert.equal(rows.length,1);assert.equal(rows[0].transient,false,'Canonical imported sources must be persistable, not transient adapters.');
const projected=D.transportDatasetsFromArtifacts(rows,{consumer:'com.dkds.transfer-vth-lab'});assert.equal(projected.length,1);assert.equal(projected[0].points.length,3);assert.equal(projected[0].points[1].i,2e-10);
assert.equal(D.transportDatasetsFromArtifacts(rows,{consumer:'builtin.resonance-workbench'}).length,0,'Assignment scoping must prevent unrelated workbench leakage.');
assert.equal(D.serializeStore(store,{includeTransient:false}).artifacts.length,1,'Canonical imported source must survive project serialization.');
console.log('v3.62 live Artifact sync PASS: persisted canonical source + scoped projection + incremental TOP delta transport.');

// Use the actual capability descriptor + owner + dedicated-window functions.
// A descriptor's revision is metadata, not the callable store revision.
const reconcileTimeout=setTimeout(()=>{console.error("Owner reconcile timed out");process.exitCode=1;},5000);
(async()=>{
  const {strict:check}=require('assert');
  global.document={querySelector:()=>null};global.localStorage={getItem:()=>null};global.d3={select:()=>({})};
  global.DKDSStyleGate={KINDS:{RUNTIME_INLINE:'runtime-inline',CONFIG_TOKEN:'config-token'},set(){},remove(){},setToken(){}};
  global.window={DKDSData:D};
  const {state}=require(path.join(root,'src/app/modules/context'));
  const tabs=require(path.join(root,'src/app/modules/project-tabs-history'));
  const host=require(path.join(root,'src/app/modules/data-artifact-host')).configure({projectTabs:tabs});
  const a=tabs.blankProjectTab('A'),b=tabs.blankProjectTab('B');
  state.projectTabs=[a,b];a.projectId='project-a';b.projectId='project-b';
  function mount(t){state.activeProjectTabId=t.id;tabs.mountProjectTab(t);}
  mount(a);
  a.artifactStore.upsert(table);b.artifactStore.upsert({...table,name:'other project'});
  const windows=require(path.join(root,'src/app/modules/dedicated-plugin-windows')).configure({projectTabs:tabs});
  const opened=[];
  global.window.electronAPI={
    listPluginWindows:async()=>{mount(b);mount(a);return [{activity:'test-live',artifactHydration:'live'}];},
    openActivityWindow:payload=>opened.push(payload)
  };
  check.equal(await windows.openPluginActivityWindow('test-live'),false,'stale live-window open during manifest preflight');
  check.equal(opened.length,0);
  const rt=require(path.join(root,'desktop/main-modules/auxiliary-window-runtime')).createAuxiliaryWindowRuntime({resolveConfiguredPluginWindow:()=>({pluginId:'test'})});
  const cached={activityId:'test-live',projectTabId:a.id,project:{},artifactRevision:1};
  const messages=[],child={isDestroyed:()=>false,isMinimized:()=>false,webContents:{id:2,send:channel=>messages.push(channel)}};
  rt.auxiliaryWindows.set(rt.auxiliaryWindowKey(1,a.id,cached.activityId),child);
  rt.auxiliaryBootstrap.set(2,rt.makeAuxiliaryBootstrap(1,cached,{pluginId:'test'}));
  rt.createOrFocusAuxiliaryWindow({webContents:{id:1}},{...cached,projectTabId:b.id});
  check.deepEqual(messages,['windows:activityBootstrapChanged'],'equal snapshots on different tabs must rebind a reusable window');
  const api=host.projectArtifactSnapshotApi();
  const requested={projectTabId:a.id,projectId:a.projectId};
  const version=api.revision(requested);
  mount(b);check.equal(api.list({scope:requested,version}),null);
  mount(a);check.equal(api.list({scope:requested,version}),null);
  check.equal(api.list({scope:requested,version:api.revision(requested)})[0].name,table.name);
  check.equal(api.revision({...requested,projectId:b.projectId}),null);

  check.equal(typeof api.revision(),'number');check.equal(api.list()[0].name,table.name);
  const cap=read('src/core/host/capability-runtime.js');
  const owner=vm.createContext({window:{},structuredClone,console});vm.runInContext(cap,owner);
  const broker=owner.window.DKDSCapabilities,key='core.project-artifacts';
  broker.register('core',key,{remote:true,methods:api});
  const events=[],calls=[],warnings=[],handlers={},shell={DKDSData:D,DKDSPlugins:{events:{emit:(...args)=>events.push(args)}}};
  const ctx=vm.createContext({window:shell,document:{addEventListener(){},querySelector(){return null;}},performance,structuredClone,console:{warn:(...args)=>warnings.push(args)}});
  shell.addEventListener=(name,fn)=>{handlers[name]=fn;};
  vm.runInContext(cap,ctx);vm.runInContext(read('src/plugin-window/lifecycle.js'),ctx);vm.runInContext(read('src/plugin-window/package-loader.js'),ctx);
  const bridge=shell.DKDSCapabilities;
  let afterRead=null,fail=false;
  bridge.importRemote(broker.snapshot(),async({id,method,args})=>{
    calls.push(method);if(fail)throw Error('offline');
    const result=await broker.invoke(id,method,...args);
    if(method==='list'&&afterRead)await afterRead();
    return structuredClone(result);
  });
  check.equal(typeof bridge.proxy(key).revision,'number');
  const cut=aux.slice(aux.indexOf('  function restoreArtifactStore()'),aux.indexOf('  function pluginWindowDiagnosticSnapshot()'));
  const vars=aux.slice(aux.indexOf('  const STARTUP_PROFILE_VERSION='),aux.indexOf('  function isTypingTarget'));
  const status=aux.slice(aux.indexOf('  function setStatus('),aux.indexOf('  let hostDevToolsButton='));
  vm.runInContext(vars+status+cut+`
    window.t={boot(next){bootstrap=next;project=next.project;projectHydrated=true;return primeArtifactStoreForRuntime();},
      pull:reconcileOwnerArtifactStore,rows:()=>artifactStore.list({includeTransient:true}),
      add:v=>artifactStore.upsert(v),restore:restoreArtifactStore};
  `,ctx);
  const t=shell.t;
  const boot=tab=>({projectTabId:tab.id,project:{host:{projectId:tab.projectId}},pluginWindow:{artifactHydration:'live'},artifactSnapshot:[]});
  await t.boot(boot(a));check.equal(t.rows()[0]?.name,table.name,'empty live snapshot must backfill from its owner');
  check.equal(warnings.length,0);check.equal(calls.filter(x=>x==='list').length,1);
  const update=name=>a.artifactStore.upsert({...table,name});
  const current=()=>t.rows()[0].name;
  update('focus missed delta');
  shell.DKDSPluginWindowLifecycle.install({electronAPI:{},isProjectHydrated:()=>true,reconcileOwnerArtifacts:t.pull});
  handlers.focus();await t.pull();check.equal(current(),'focus missed delta');
  const start=calls.length;check.equal(await t.pull(),false);check.equal(calls.length-start,1,'unchanged focus does not refetch the table');
  update('restored after failure');fail=true;check.equal(await t.pull(),false);fail=false;
  check.equal(await t.pull(),true);check.equal(current(),'restored after failure');
  const syncThrow=shell.DKDSCapabilities;
  shell.DKDSCapabilities={...syncThrow,invoke:()=>{throw Error('synchronous failure');}};
  update('second retry');check.equal(await t.pull(),false);shell.DKDSCapabilities=syncThrow;
  check.equal(await t.pull(),true);check.equal(current(),'second retry');
  check.equal(warnings.length,2);
  mount(b);check.equal(await t.pull({force:true}),false);check.equal(current(),'second retry');
  mount(a);update('A after reactivation');
  afterRead=()=>{mount(b);mount(a);};
  check.equal(await t.pull(),false,'stale reply after A→B→A');check.equal(current(),'second retry');
  afterRead=null;check.equal(await t.pull(),true);check.equal(current(),'A after reactivation');
  update('will be superseded');afterRead=()=>t.add({...table,name:'newer local row'});
  check.equal(await t.pull(),false);check.equal(current(),'newer local row');
  afterRead=null;
  let release,started;
  const gate=new Promise(resolve=>{release=resolve;}),waiting=new Promise(resolve=>{started=resolve;});
  afterRead=async()=>{afterRead=null;started();await gate;};
  const old=t.pull({force:true});await waiting;
  mount(b);await t.boot(boot(b));check.equal(current(),'other project');
  release();check.equal(await old,false);check.equal(current(),'other project');
  check.equal(warnings.length,2);
  check(events.every(([name,e])=>name==='data:artifacts-changed'&&e.type==='owner-live-reconcile'));
  console.log('Live owner reconcile PASS: empty snapshot, focus, coalescing, rejection + sync retry, inactive tab, A/B/A, local writes, replaced Store.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>clearTimeout(reconcileTimeout));
