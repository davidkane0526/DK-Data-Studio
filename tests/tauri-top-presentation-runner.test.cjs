'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {outcome,cleanup}=require('../scripts/prove-tauri-top-presentation.cjs');
const pass='PASS native sealed Data Center action: exact observed target, actual visible arrival, fixed commit, no artifact mutation, role and replay refused.';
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
