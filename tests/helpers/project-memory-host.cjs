'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
module.exports=function host(root=path.resolve(__dirname,'../..'),columns=[]){
  const runtime={console,structuredClone,ArrayBuffer,DataView,Float64Array,Float32Array,Int32Array,Uint32Array,Int16Array,Uint16Array,Int8Array,Uint8Array,Date,Math,JSON,Number,String,Array,Object,Map,Set,WeakMap,Promise};
  runtime.window=runtime;runtime.globalThis=runtime;vm.createContext(runtime);
  const read=p=>fs.readFileSync(path.join(root,p),'utf8');
  const scripts=['src/core/data/artifact-store.js','src/core/data/model.js','src/core/project/history.js'];
  if(fs.existsSync(path.join(root,'src/core/data/edit-memory.js')))scripts.unshift('src/core/data/edit-memory.js'); // Baseline benchmark supports older releases.
  for(const file of scripts)vm.runInContext(read(file),runtime,{filename:file});
  const D=runtime.DKDSData,fixture={plugin:{ui:{scale:1}},writes:[],events:[]};
  global.DKDSStyleGate={KINDS:{RUNTIME_INLINE:'runtime-inline',CONFIG_TOKEN:'config-token'},set(){},remove(){},setToken(){}};
  const status={textContent:''};global.document={querySelector(sel){return sel==='#statusBarMessage'?status:null;}};
  global.d3={select(){return {};}};
  global.CustomEvent=class{constructor(type,init){this.type=type;this.detail=init?.detail;}};
  global.window={DKDSData:D,DKDSProjectHistory:runtime.DKDSProjectHistory,DKDSProjectFormat:require(path.join(root,'src/core/project/format.js')),
    DKDSPlugins:{events:{emit:(name,payload)=>fixture.events.push(payload.type)},project:{serialize:()=>fixture.plugin,restore(value){fixture.plugin=structuredClone(value);}}},
    electronAPI:{async saveProject(request){fixture.writes.push(JSON.parse(JSON.stringify(request.project)));if(fixture.awaitSave)await fixture.awaitSave;return 'file:///test.dkds.json';}},
    dispatchEvent(){},addEventListener(){},removeEventListener(){}};
  const app=n=>require(path.join(root,'src/app/modules',n));
  const {state}=app('context'),foundation=app('foundation'),tabs=app('project-tabs-history'),projects=app('project-persistence'),hostModule=app('data-artifact-host');
  const deps={projectTabs:tabs,projects,workspace:{renderAll(){},refreshOpenAnalysisPage(){},clearMainView(){},scheduleMainPlotRelayout(){}},
    imports:{dataConsumerTargets:()=>[],ensureImportTargets:()=>[],openImportWorkbench(){}},docks:{},windows:{publishCapabilitySnapshot(){},prewarmDedicatedPluginWindows(){}}};
  foundation.configure(deps);tabs.configure(deps);projects.configure(deps);hostModule.configure(deps);
  const table=D.createTable({id:'table:measurement',columns});
  const tab=tabs.blankProjectTab('Measurement');tab.projectId='project:memory';tab.artifactStore=D.createStore([table]);
  state.projectTabs=[tab];state.activeProjectTabId=tab.id;state.artifactStore=tab.artifactStore;
  state.projectPath=tab.projectPath='file:///test.dkds.json';state.mainView={};
  tab.savedProject=JSON.parse(JSON.stringify(projects.makeProject()));tabs.markProjectClean(tab,projects.makeProject());
  const api=hostModule.artifactHostApi();
  return Object.assign(fixture,{D,state,tab,tabs,projects,api,id:table.id,dispose(){for(const timer of tabs.projectDirtyTimers.values())clearTimeout(timer);tabs.projectDirtyTimers.clear();}});
};
