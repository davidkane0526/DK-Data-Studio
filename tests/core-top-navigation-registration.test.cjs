'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const base='src/core/plugins/kernel/modules';
const uiSource=fs.readFileSync(`${base}/contributions/ui.js`,'utf8');
const topSource=fs.readFileSync(`${base}/workspace/top.js`,'utf8');
const {PresentationModel}=require('../src/core/ui/modules/presentation/model.js');
function fixture(){
 const state={activeActivityId:'old'},rows=[],contracts=[],renders=[],cleanup=[],events=[];
 const definition={manifest:{workspace:{role:'top',activity:'pulse'},name:'Pulse'}};
 const moduleLoad=(source,mods)=>{const module={exports:{}};vm.runInNewContext(source,{module,require:n=>mods[n]||{},document:{},performance,console,queueMicrotask});return module.exports;};
 const model=new PresentationModel();
 const previousWindow=global.window;
 global.window={DKDSPlugins:{activities:{list:()=>rows},workspace:{top:()=>contracts}}};
 function renderActivityBar(){renders.push(model.workspaces().map(r=>r.activityId));}
 const shared={
  '../context':{state},'../bootstrap':{definitionById:id=>id==='pulse-plugin'?definition:{manifest:{}},workspaceMeta:manifest=>manifest.workspace||{},defaultPluginIcon:()=>'',topWorkspaceForPlugin:id=>contracts.find(row=>row.pluginId===id),topWorkspaceRows:()=>contracts.map(value=>({pluginId:value.pluginId,value})),isTopDefinition:d=>d.manifest.workspace?.role==='top'},
  '../registry':{addCleanup:(_id,fn)=>cleanup.push(fn)},'../activity/shell':{renderActivityBar,refreshActivityVisibility(){},chooseFallbackActivity(){}},
  '../events/history':{eventEmit:(name,payload)=>events.push({name,payload})},
  './typed':{registerTypedContribution},'../contributions/typed':{registerTypedContribution},
  '../../../../contracts/presentation':require('../src/core/contracts/presentation.js')
 };
 function registerTypedContribution(pluginId,kind,_id,value){if(kind==='ui.activities')rows.push(value);else if(kind==='ui.topWorkspaces')contracts.push(value);}
 const ui=moduleLoad(uiSource,shared),top=moduleLoad(topSource,shared);
 return {state,model,renders,rows,contracts,cleanup,events,ui,top,done(){global.window=previousWindow}};
}
const contract={activity:'pulse',layout:{mode:'native',root:{selector:'#pulse'},primary:{id:'main',presentationRole:'scientific-primary'}}};
test('partial TOP registration does not redraw navigation, real contract registration publishes exactly once',()=>{
 const f=fixture();try{
  const activity=f.ui.registerActivity('pulse-plugin','pulse',{});
  assert.equal(activity.primary,true);assert.equal(activity.role,'top');assert.equal(f.rows.length,1);
  assert.equal(f.model.workspaces().length,0,'actual PresentationModel omits an incomplete TOP');
  assert.equal(f.renders.length,0,'no redundant navigation rebuild');
  f.top.registerTopWorkspace('pulse-plugin',contract);
  assert.equal(f.model.workspaces().length,1);assert.equal(f.model.workspaces()[0].activityId,'pulse');
  assert.equal(f.model.workspaces()[0].presentationComplete,true);assert.equal(JSON.stringify(f.renders),'[["pulse"]]');
  assert.equal(f.events[0].name,'workspace:top-registered');
 }finally{f.done()}
});
test('contract-first, system, auxiliary activity, and current-root registrations keep eager render',()=>{
 const f=fixture();try{
  f.top.registerTopWorkspace('pulse-plugin',contract);assert.equal(f.renders.length,1);
  f.ui.registerActivity('pulse-plugin','pulse',{});assert.equal(f.renders.length,2);
  f.ui.registerActivity('ordinary-plugin','ordinary',{navigation:'system'});assert.equal(f.renders.length,3);
 }finally{f.done()}
 const g=fixture();try{
  g.ui.registerActivity('pulse-plugin','secondary',{});assert.equal(g.renders.length,1);
  g.ui.registerActivity('pulse-plugin','pulse',{navigation:'system'});assert.equal(g.renders.length,2);
  g.state.activeActivityId='pulse';g.ui.registerActivity('pulse-plugin','pulse',{});assert.equal(g.renders.length,3);
 }finally{g.done()}
});
test('unregistering an incomplete TOP retains the existing cleanup path',()=>{
 const f=fixture();try{
  f.ui.registerActivity('pulse-plugin','pulse',{});assert.equal(f.renders.length,0);
  f.rows.length=0;f.cleanup[0]();assert.equal(f.renders.length,1);assert.equal(JSON.stringify(f.renders),'[[]]');
 }finally{f.done()}
});

test('foreign contract matching the activity ID is already visible to the real projection',()=>{
 const f=fixture();try{
  f.contracts.push({...contract,id:'foreign',pluginId:'another-plugin'});
  f.ui.registerActivity('pulse-plugin','pulse',{});assert.equal(f.model.workspaces().length,1);assert.equal(f.renders.length,1);
 }finally{f.done()}
});
