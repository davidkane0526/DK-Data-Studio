'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');
async function verify({evaluate,press,size,click:pointerClick}){
  const state=()=>evaluate(()=>{const m=document.getElementById('manageMenu'),a=document.getElementById('manageMenuBtn');return [m.classList.contains('hidden'),a.getAttribute('aria-expanded'),m.classList.contains('dkds-command-menu-portal')];});
  const open=async()=>{await evaluate(()=>document.getElementById('manageMenuBtn').focus());await press('Enter');assert.equal((await state())[0],false);};
  const point=id=>evaluate(s=>{const b=document.querySelector(s),r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2];},id);
  const click=s=>point(s).then(([x,y])=>pointerClick(x,y));
  const wait=(selector,visible)=>evaluate(async({selector,visible})=>{for(let i=0;i<500;i++){const e=document.querySelector(selector);if(e&&!!e.getClientRects().length===visible)return;await new Promise(r=>setTimeout(r,10));}throw Error('Unexpected visibility for '+selector+'; expected '+visible);},{selector,visible});
  const tick=()=>evaluate(()=>new Promise(r=>setTimeout(r,25)));
  await size(1280,820);await evaluate(()=>DKDSTheme.setProfile('com.dkds.theme.pixel:default'));
  await open();
  // Cold lazy-open exclusively handles its first trusted click, preventing bubbling.
  assert.equal(await evaluate(()=>!!window.DKDSAutomationTests),false);
  await evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await evaluate(()=>document.getElementById('automationTestBtn').focus());await press('Enter');
  await wait('#automationTestPage',true);await tick();
  assert.deepEqual(await state(),[true,'false',false],'old menu must never cover the newly opened page');
  const hit=await evaluate(()=>{const b=document.querySelector('#automationTestPage .analysis-page-close'),r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});assert.equal(hit,true);
  await click('#automationTestPage .analysis-page-close');await wait('#automationTestPage',false);
  // Exercise menu activation, not this page's implementation: a dynamically contributed command
  // consumes its own click even in capture phase, including with a body-portaled menu.
  const glass=await evaluate(()=>{for(const p of DKDSTheme.listProfiles()){DKDSTheme.setProfile(p.id);if(['soft-glass','thin-glass','liquid-glass'].includes(DKDSTheme.recipePolicy().popover))return p.id;}return null;});
  assert.ok(glass,'real translucent theme available');await open();assert.equal((await state())[2],true);
  await evaluate(()=>{const m=document.getElementById('manageMenu'),b=document.createElement('button');b.id='menuFixture';b.type='button';b.textContent='test action';m.append(b);window.menuProof={events:[]};b.addEventListener('click',e=>{menuProof.events.push(e.isTrusted);e.stopImmediatePropagation();},true);b.focus();});
  await press('Enter');await tick();assert.deepEqual(await state(),[true,'false',false]);assert.deepEqual(await evaluate(()=>menuProof.events),[true]);
  await open();
  await evaluate(()=>{const b=document.getElementById('menuFixture');b.disabled=true;b.dispatchEvent(new MouseEvent('click',{bubbles:true}));});
  await tick();assert.equal((await state())[0],false,'disabled action must not dismiss');
  await evaluate(()=>{const m=document.getElementById('manageMenu'),b=document.getElementById('menuFixture');b.disabled=false;b.setAttribute('aria-disabled','true');b.dispatchEvent(new MouseEvent('click',{bubbles:true}));});
  await tick();assert.equal((await state())[0],false,'disabled semantic action must not dismiss');
  await evaluate(()=>{const t=document.getElementById('manageMenuBtn'),b=document.getElementById('menuFixture');b.removeAttribute('aria-disabled');// Use a fresh command for immediate dismissal/reopening.
    const alt=document.createElement('button');alt.id='menuReopenFixture';alt.textContent='second command';document.getElementById('manageMenu').append(alt);alt.addEventListener('click',()=>{t.click();t.click();});alt.focus();});
  await press('Enter');await tick();assert.deepEqual(await state(),[false,'true',true],'old deferred dismissal must not close a reopened menu');
  await evaluate(()=>document.getElementById('manageMenuBtn').click());assert.deepEqual(await state(),[true,'false',false]);
  console.log('Shell command dismissal: genuine cold open / Return, keyboard, trusted leaf action, disabling, reopened generation, body portal PASS');
}
module.exports=verify;if(require.main===module)run(__filename);
