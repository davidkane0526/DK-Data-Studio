'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');

// Real host, real keyboard, isolated persistence sink. Never write a project.
async function verify(page){
  const {evaluate,press}=page;
  const openSave=()=>evaluate(()=>{const b=document.getElementById('saveProjectBtn');b.focus();b.click();});
  const active=()=>evaluate(()=>document.activeElement.id||document.activeElement.dataset.dialogAction||document.activeElement.tagName);
  const saved=()=>evaluate(()=>window.proof.saves.slice());
  const results=()=>evaluate(()=>window.proof.results.slice());
  const general=spec=>evaluate(spec=>{DKDSUI.dialogs.show(spec).then(x=>proof.results.push(x));},spec);
  const action=(id)=>evaluate(id=>document.querySelector('[data-dkds-modal-keyboard] [data-dialog-action="'+id+'"]').focus(),id);
  await evaluate(()=>{
    const proof=window.proof={saves:[],results:[],trusted:[],background:0};
    window.electronAPI.saveProject=async ({mode})=>{proof.saves.push(mode);return null;};
    document.addEventListener('click',e=>{const b=e.target.closest('[data-dkds-modal-keyboard] [data-dkds-native-save]');if(b)proof.trusted.push([b.id||b.dataset.dialogAction,e.isTrusted]);},true);
    DKDSUI.shortcuts.register('dialog-test','undo',{chord:'Ctrl+Z',priority:999999,handler:()=>{proof.background++;}});
  });
  await openSave();assert.equal(await active(),'projectSaveCurrentBtn');
  await press('Tab');await press('Tab');assert.equal(await active(),'projectSaveCancelBtn');
  await press('Enter');assert.deepEqual(await saved(),[]);assert.equal(await active(),'saveProjectBtn');
  await openSave();await press('Tab');await press('Enter');assert.deepEqual(await saved(),['saveAs']);
  await openSave();await press('Enter');assert.deepEqual(await saved(),['saveAs','current']);
  assert.deepEqual(await evaluate(()=>proof.trusted),[['projectSaveAsBtn',true],['projectSaveCurrentBtn',true]]);
  await openSave();await press('Tab',8);await press('Tab',8);assert.equal(await active(),'projectSaveCancelBtn');
  await press('Tab');assert.equal(await active(),'projectSaveCloseBtn');
  await press('KeyZ',2);assert.equal(await evaluate(()=>proof.background),0);
  await press('Escape');assert.equal(await active(),'saveProjectBtn');assert.deepEqual(await saved(),['saveAs','current']);
  await press('KeyZ',2);assert.equal(await evaluate(()=>proof.background),1);

  const confirm={title:'Confirm fixture',actions:[{id:'back',label:'Back'},{id:'go',label:'Commit',kind:'danger',autofocus:true}],defaultAction:'go',cancelAction:'back'};
  await general(confirm);await press('Tab',8);assert.equal(await active(),'back');await press('Enter');
  assert.deepEqual(await results(),['back']);
  // Test nested services over the real Save dialog, including disabled actions.
  await openSave();await press('Tab');await general({...confirm,title:'Outer'});await action('back');
  await general({title:'Inner',actions:[{id:'off',label:'Disabled',disabled:true,autofocus:true},{id:'done',label:'Done',kind:'primary'}],cancelAction:'dismiss'});
  assert.equal(await active(),'done');await press('Tab',8);assert.equal(await active(),'BUTTON');
  await press('Escape');assert.equal(await active(),'back');await press('Enter');
  assert.equal(await active(),'projectSaveAsBtn');await press('Escape');assert.equal(await active(),'saveProjectBtn');
  assert.deepEqual(await results(),['back','dismiss','back']);
  await openSave();await general(confirm);await general(confirm);
  await evaluate(()=>DKDSUI.dialogs.closeAll());assert.equal(await active(),'projectSaveCurrentBtn');await press('Escape');

  const form={title:'Name',input:{type:'text',value:'sample'},actions:[{id:'cancel',label:'Cancel'},{id:'apply',label:'Apply',kind:'primary'}],defaultAction:'apply',cancelAction:'cancel'};
  await general(form);assert.equal(await active(),'INPUT');await press('Enter');
  assert.deepEqual((await results()).at(-1),{action:'apply',value:'sample'});
  for(const override of [{disabled:true},{nativeSave:'export'},{kind:'danger'}]){
    await general({...form,actions:[form.actions[0],{...form.actions[1],...override}]});await press('Enter');
    assert.equal(await active(),'INPUT'); // No implicit native, disabled, or destructive submit.
    await press('Escape');assert.deepEqual((await results()).at(-1),{action:'cancel',value:'sample'});
  }
  await general(form);await evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true})));
  assert.equal(await active(),'INPUT');await press('Escape');
  assert.deepEqual(await saved(),['saveAs','current']);
  console.log('Project Save, focused actions/trusted activation, shared prompts, disabled actions, scoped shortcuts, Tab trap, nested Escape and opener restoration PASS');
}
module.exports=verify;if(require.main===module)run(__filename);
