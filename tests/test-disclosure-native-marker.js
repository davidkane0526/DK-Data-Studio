'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');
module.exports=async page=>{
  const start=await page.evaluate(()=>{
    const host=document.createElement('div');document.body.append(host);
    host.id='fixture-disclosure-host';
    host.style='position:fixed;z-index:99999;top:160px;left:40px;width:290px';
    const scope=DKDSUI.createScope('fixture.disclosure',{root:host});
    const unit=scope.unitTemplates.section.create(host,{variant:'disclosure',title:'Disclosure',onToggle:({open})=>window.fixtureDisclosureToggled=open});
    unit.body.textContent='Disclosure body';
    const direct=document.createElement('details');direct.className='respar-advanced';
    direct.dataset.dkdsUnitTemplate='section-v2';direct.dataset.dkdsUnitVariant='disclosure';
    const plain=document.createElement('summary');plain.textContent='Resonance-style manual disclosure';direct.append(plain);host.append(direct);
    const ordinaryHeader=document.createElement('div');ordinaryHeader.className='dkds-surface-header';host.append(ordinaryHeader);
    const marker=s=>{const r=document.createRange();r.selectNodeContents(s);const box=s.getBoundingClientRect(),t=r.getClientRects()[0]||r.getBoundingClientRect();return {h:box.height,inset:Math.round(t.left-box.left-parseFloat(getComputedStyle(s).paddingLeft)),display:getComputedStyle(s).display};};
    unit.header.focus();
    window.keyFixture=[];unit.header.addEventListener('keydown',e=>keyFixture.push([e.key,e.isTrusted,e.defaultPrevented]));
    const canonical=marker(unit.header),manual=marker(plain),ordinary=getComputedStyle(ordinaryHeader).display;
    // Reproduce the 15px Windows run's natural line box without conditioning
    // the gate on a particular OS font or the provider panel's ancestry.
    host.style.font='12px/15px Arial,sans-serif';
    const compact=marker(unit.header);
    const controlHeight=parseFloat(getComputedStyle(unit.header).getPropertyValue('--ui-control-h'));
    return {open:unit.element.open,focused:document.activeElement===unit.header,bodyHidden:unit.body.checkVisibility({contentVisibilityAuto:true})===false||!unit.element.open,canonical,compact,manual,compactManual:marker(plain),ordinary,controlHeight};
  });
  console.log('Disclosure measurement '+JSON.stringify(start));
  assert(start.focused&&!start.open&&start.bodyHidden);
  assert.equal(start.ordinary,'flex');assert.equal(start.manual.display,'list-item');assert(start.manual.inset>4);
  assert.equal(start.canonical.display,'list-item','Factory summary must render the browser disclosure marker');
  assert(start.compactManual.display==='list-item'&&start.compactManual.inset>4&&start.compactManual.h<30,JSON.stringify(start));
  assert(Number.isFinite(start.controlHeight)&&start.controlHeight>=30,JSON.stringify(start));
  for(const header of [start.canonical,start.compact]){
    assert(header.display==='list-item'&&header.inset>=10&&header.h>=start.controlHeight,JSON.stringify(start));
  }
  const snap=async()=>page.evaluate(async()=>{await new Promise(r=>setTimeout(r,60));const d=document.querySelector('#fixture-disclosure-host details');return {keys:window.keyFixture,open:d.open,event:window.fixtureDisclosureToggled,body:d.querySelector('div').checkVisibility({contentVisibilityAuto:true})};});
  await page.press('Enter'); assert.deepEqual(await snap(),{keys:[['Enter',true,false]],open:true,event:true,body:true});
  await page.press('Space'); assert.equal((await snap()).open,false);
  await page.size(320,340);
  const hit=await page.evaluate(()=>{
    const host=document.querySelector('#fixture-disclosure-host');host.style.left='18px';host.style.width='calc(100vw - 36px)';
    const summary=host.querySelector('details>summary'),box=summary.getBoundingClientRect();
    const x=box.left+12,y=box.bottom-3;
    summary.addEventListener('click',event=>{window.disclosureTrustedTap=event.isTrusted;},{once:true});
    return {x,y,h:box.height,hit:summary.contains(document.elementFromPoint(x,y))};
  });
  assert(hit.hit&&hit.h>=start.controlHeight,JSON.stringify(hit));
  await page.tap(hit.x,hit.y);
  const touched=await page.evaluate(async()=>{await new Promise(r=>setTimeout(r,60));return {trusted:window.disclosureTrustedTap,open:document.querySelector('#fixture-disclosure-host details').open};});
  assert.deepEqual(touched,{trusted:true,open:true});
  console.log('Disclosure marker, keyboard, and short/narrow trusted touch PASS '+JSON.stringify({start,touchHeight:hit.h}));
};
if(require.main===module)run(__filename);
