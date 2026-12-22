'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
test('recovery identity transaction preserves the original tab on exceptions and refuses dirty tabs',()=>{
 const tab={id:'tab',projectId:'project-original'},state={projectTabs:[tab],activeProjectTabId:'tab'};
 const module={exports:{}},window={DKDSRecovery:{validProjectId:id=>id==='project-restored'}};
 const load=id=>id==='./context'?{state}:id==='./foundation'?{}:assert.fail(id);
 const file=path.join(__dirname,'../src/app/modules/project-tabs-history.js');
 vm.runInNewContext('(function(module,require,window){'+fs.readFileSync(file,'utf8')+'\n})')(module,load,window);
 const apply=module.exports.withRestoredProjectIdentity;
 assert.throws(()=>apply('project-restored','tab',()=>{
  assert.equal(tab.projectId,'project-restored');throw Error('injected artifact failure');
 }),/injected artifact failure/);
 assert.equal(tab.projectId,'project-original');assert.equal(tab.identityRestored,undefined);
 tab.dirty=true;
 assert.equal(apply('project-restored','tab',()=>assert.fail('dirty workspace was overwritten')),false);
 tab.dirty=false;
 assert.equal(apply('project-restored','wrong-tab',()=>assert.fail('wrong workspace accepted')),false);
 assert.equal(apply('project-restored','tab',()=>true),true);
 assert.equal(tab.projectId,'project-restored');assert.equal(tab.identityRestored,true);
});
