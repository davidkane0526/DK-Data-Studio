'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
test('recovery identity transaction preserves the original tab on exceptions and refuses dirty tabs',()=>{
 const checkpoint=Object.freeze({sections:'unchanged',data:Object.freeze({revision:4})});
 const tab={id:'tab',projectId:'project-original',savedCheckpoint:checkpoint,dirty:false},state={projectTabs:[tab],activeProjectTabId:'tab'};
 const module={exports:{}},window={DKDSRecovery:{validProjectId:id=>id==='project-restored'}};
 const load=id=>id==='./context'?{state}:id==='./foundation'?{}:id==='./lan-owner-projection'?Object.freeze({}):assert.fail(id);
 const file=path.join(__dirname,'../src/app/modules/project-tabs-history.js');
 vm.runInNewContext('(function(module,require,window){'+fs.readFileSync(file,'utf8')+'\n})')(module,load,window);
 const apply=module.exports.withRestoredProjectIdentity;
 assert.throws(()=>apply('project-restored','tab',()=>{
  assert.equal(tab.projectId,'project-restored');throw Error('injected artifact failure');
 }),/injected artifact failure/);
 assert.equal(tab.projectId,'project-original');assert.equal(tab.identityRestored,undefined);
 assert.equal(tab.savedCheckpoint,checkpoint);assert.equal(tab.savedCheckpoint.sections,'unchanged');assert.equal(tab.dirty,false);
 tab.dirty=true;
 assert.equal(apply('project-restored','tab',()=>assert.fail('dirty workspace was overwritten')),false);
 tab.dirty=false;
 assert.equal(apply('project-restored','wrong-tab',()=>assert.fail('wrong workspace accepted')),false);
 assert.equal(apply('project-restored','tab',()=>true),true);
 assert.equal(tab.projectId,'project-restored');assert.equal(tab.identityRestored,true);
});

test('injected failure after first real artifact append restores exact persisted checkpoint',async()=>{
 const tab={id:'tab',projectId:'project-original',dirty:false};
 const state={projectTabs:[tab],activeProjectTabId:'tab'};
 const module={exports:{}},window={DKDSRecovery:{validProjectId:id=>id==='project-restored'}};
 const load=id=>id==='./context'?{state}:id==='./foundation'?{}:id==='./lan-owner-projection'?Object.freeze({}):assert.fail(id);
 const source=name=>fs.readFileSync(path.join(__dirname,'../src/',name),'utf8');
 const modelContext=vm.createContext({window});
 for(const file of ['core/data/edit-memory.js','core/data/artifact-store.js','core/data/model.js'])vm.runInContext(source(file),modelContext);
 vm.runInNewContext('(function(module,require,window){'+source('app/modules/project-tabs-history.js')+'\n})')(module,load,window);
 const api=module.exports.configure({projects:{projectSections:()=>({plugins:{fixed:{value:1}},host:{projectId:tab.projectId}})}});
 const live=state.artifactStore=window.DKDSData.createStore();
 const checkpoint=tab.savedCheckpoint=api.captureProjectCheckpoint(tab);
 const originalCheckpoint=checkpoint.sections;
 const artifact=window.DKDSData.createTable({id:'synthetic-new-id',columns:[{key:'x',values:[1]}]});
 assert.throws(()=>live.batch(store=>api.withRestoredProjectIdentity('project-restored','tab',()=>{
  store.add(artifact,{replace:false});
  assert.ok(store.has(artifact.id));assert.equal(tab.projectId,'project-restored');
  try{throw Error('injected second append failure');}finally{store.remove(artifact.id);}
 })),/injected second append failure/);
 assert.equal(tab.projectId,'project-original');
 assert.equal(tab.savedCheckpoint,checkpoint);
 assert.equal(checkpoint.sections,originalCheckpoint);
 assert.equal(live.has(artifact.id),false);
 assert.ok(live.matchesPersistedData(checkpoint.data));
 assert.equal(await api.refreshProjectDirty(tab),false);
 assert.equal(tab.dirty,false);
});
