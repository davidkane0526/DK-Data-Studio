'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {outcome,cleanup,buildLaunch}=require('../scripts/prove-tauri-top-presentation.cjs');
const pass='PASS native sealed Data Center actions: exact observed target, actual visible arrival, enable/disable idempotent commit, no artifact mutation, role and replay refused.';
test('proof evidence requires exact sentinel plus normal closed process, independent of cleanup',()=>{
 assert.equal(outcome({status:0,stdout:pass},'standard-owner').ok,true);
 assert.equal(outcome({status:2,stdout:pass},'standard-owner').ok,false);
 assert.equal(outcome({status:0,stdout:pass+'not-a-receipt'},'standard-owner').ok,false);
 const failure=outcome({status:1,stderr:'DKDS_PRESENTATION_FAILED observe\nsecret C:\\profile'},'lan-witness');
 assert.equal(failure.reported,'observe');
 assert.ok(!JSON.stringify(failure).includes('secret'));
 assert.equal(outcome({error:{code:'ETIMEDOUT'},stdout:pass},'standard-owner').ok,false);
});
test('locked files never hide proof result and unclosed or foreign profiles are not touched',()=>{
 const parent=path.resolve('temp'),root=path.join(parent,'dkds-top-presentation-Test43');
 let calls=0;
 const remover=(_root,opts)=>{calls++;assert.equal(opts.maxRetries,4);throw Object.assign(Error('private path'),{code:'EPERM'});};
 assert.equal(cleanup(root,parent,false,remover),'left-for-runner-process-not-closed');
 assert.equal(cleanup(path.join(parent,'other-root'),parent,true,remover),'left-for-runner-scope-check');
 assert.equal(calls,0);
 assert.equal(cleanup(root,parent,true,remover),'left-for-runner-locked');
 assert.equal(calls,1);
 assert.equal(cleanup(root,parent,true,()=>{}),'removed');
});

test('construct actual launch command, no flags for both normal owners, and owned profiles for each mode',()=>{
 const fs=require('node:fs'),os=require('node:os');
 const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-top-presentation-test-'));
 try{
  for(const [mode,expected,standard] of [
   ['standard-owner',[],'1'],
   ['production-owner',[],'0'],
   ['lan-witness',['--experimental-lan-current-project','--experimental-top-presentation-action'],'0']
  ]){
   const root=fs.mkdtempSync(path.join(fixture,'dkds-top-presentation-'));
   const executable=path.join(fixture,'dkds-tauri-desktop.exe');
   const env={APPDATA:'not selected',LOCALAPPDATA:'not selected',WEBVIEW2_USER_DATA_FOLDER:'not selected',DKDS_TOP_FOCUS_RUNNER:'github-hosted'};
   const [target,args,options]=buildLaunch(root,executable,mode,env);
   assert.equal(target,executable);assert.deepEqual(args,expected);
   for(const [name,dir] of [['APPDATA','roaming'],['LOCALAPPDATA','local'],['WEBVIEW2_USER_DATA_FOLDER','webview'],['DKDS_TOP_QA_DIR','native-zip-fixture']]){
    assert.equal(options.env[name],path.join(root,dir));assert.equal(fs.lstatSync(options.env[name]).isDirectory(),true);
   }
   assert.equal(options.env.DKDS_PRESENTATION_STANDARD,standard);
   assert.equal(options.env.RUNNER_ENVIRONMENT,'github-hosted');
   assert.equal(options.env.DKDS_TOP_QA_PHASE,'top-presentation');
   assert.equal(env.APPDATA,'not selected');assert.equal(options.timeout,115000);
  }
 }finally{fs.rmSync(fixture,{recursive:true,force:true});}
});

test('the native fixture exercises automated source; protected products still deny generic UI actions',()=>{
 const vm=require('node:vm'),fs=require('node:fs');
 const read=rel=>fs.readFileSync(path.resolve(__dirname,'..',rel),'utf8');
 const fixture=read('tests/fixtures/native-renderers/smoke-tauri-top-fixture.js');
 assert.match(fixture,/source:id==='ui\.action\.invoke'\?'mcp':'view'/);
 const policySource=read('src/core/host/automation-data-policy.js');
 const window={DKDSProduct:{protectExistingData:true}};
 vm.runInNewContext(policySource,{window});
 const policy=window.DKDSAutomationDataPolicy,descriptor={id:'ui.action.invoke',readOnly:false};
 for(const action of [
  {id:'data-center.selection.multi',itemId:'enable',activityId:'data-center',controlRef:'c1',windowId:'renderer-tauri-read-only-observation'},
  {id:'data-center.selection.multi',itemId:'disable',activityId:'data-center',controlRef:'c1',windowId:'renderer-tauri-read-only-observation'},
  {id:'data.artifacts.remove',itemId:'delete'},
  {id:'other.presentation',itemId:'open'}
 ]){
  assert.throws(()=>policy.check(null,descriptor.id,action,descriptor),err=>err.code==='EXISTING_DATA_PROTECTED');
 }
 assert.doesNotThrow(()=>policy.check(null,'ui.controls.tree',{}, {readOnly:true}));
 window.DKDSProduct.protectExistingData=false;
 assert.doesNotThrow(()=>policy.check(null,descriptor.id,{},descriptor));
});
