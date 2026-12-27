'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');
async function beforeReady({evaluate,size,click,press}){
  await size(1280,820);
  assert.equal(await evaluate(()=>document.readyState),'loading');
  const aim=async s=>{const [x,y]=await evaluate(s=>{const b=document.querySelector(s),r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2];},s);await click(x,y);};
  const busy=id=>evaluate(s=>document.getElementById(s).getAttribute('aria-busy'),id);
  await evaluate(()=>{window.coldMenuProof={native:0,untrusted:0,leaf:0};window.addEventListener('click',e=>{
    if(e.target.closest('.topbar [data-menu-target]'))coldMenuProof[e.isTrusted?'native':'untrusted']++;
    if(e.target.closest('#automationTestBtn, #lanWebBtn, #projectSaveCurrentBtn'))coldMenuProof.leaf++;
  },true);});
  const manage='#manageMenuBtn',edit='#editMenuBtn';
  await evaluate(()=>document.querySelector('#manageMenuBtn').click());assert.equal(await busy('manageMenuBtn'),null);
  await aim(manage);assert.equal(await busy('manageMenuBtn'),'true');
  await press('Escape');assert.equal(await busy('manageMenuBtn'),null);
  await aim(manage);await aim(manage);assert.equal(await busy('manageMenuBtn'),null);
  await aim(edit);await click(3,250);assert.equal(await busy('editMenuBtn'),null);
  await aim(manage);await aim(edit);assert.equal(await busy('manageMenuBtn'),null);assert.equal(await busy('editMenuBtn'),'true');
  await press('Tab');assert.equal(await busy('editMenuBtn'),null);
  await evaluate(()=>document.querySelector('#manageMenuBtn').focus());await press('Enter');
  assert.equal(await busy('manageMenuBtn'),'true');
  assert.equal(await evaluate(()=>document.getElementById('manageMenuBtn').getAttribute('aria-expanded')),'false');
}
async function verify({evaluate,press}){
  const receipt=await evaluate(()=>({open:!!document.getElementById('manageMenu').getClientRects().length,expanded:document.getElementById('manageMenuBtn').getAttribute('aria-expanded'),busy:document.getElementById('manageMenuBtn').getAttribute('aria-busy'),proof:coldMenuProof}));
  assert.equal(receipt.open,true);assert.equal(receipt.expanded,'true');assert.equal(receipt.busy,null);
  assert.ok(receipt.proof.native>=6);assert.equal(receipt.proof.leaf,0,'never replay a leaf or file action');assert.equal(receipt.proof.untrusted,1,'no synthesized click is used to show the deferred disclosure');
  await evaluate(()=>document.getElementById('manageMenuBtn').focus());await press('Enter');
  assert.equal(await evaluate(()=>document.getElementById('manageMenuBtn').getAttribute('aria-expanded')),'false');
  console.log('Cold menu input: actual stalled kernel, physical pointer/Enter, second-click, Escape, Tab, outside, switching and no replay of a leaf/native action PASS');
}
verify.beforeReady=beforeReady;module.exports=verify;if(require.main===module)run(__filename);
