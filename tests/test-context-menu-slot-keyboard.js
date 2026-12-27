'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');
module.exports=async({evaluate,press,click,size})=>{
  await size(1280,800);
  await evaluate(async()=>{for(let i=0;i<300;i++){if(document.querySelector('#projectTabs [role=tab]'))return;await new Promise(r=>setTimeout(r,15));}throw Error('Host workspace not ready');});
  await evaluate(()=>{
    const root=document.createElement('div');root.style.cssText='position:fixed;left:20px;top:200px;z-index:3901';document.body.appendChild(root);
    const scope=DKDSUI.createScope('fixture.menu-slots',{root}),opener=scope.unitTemplates.action.create(root,{id:'opener',label:'Menu opener',direct:true}).button;
    const menu=scope.menus.create({anchor:opener}),second=scope.menus.create({anchor:opener});let hits=0,escapes=0;
    const listener=e=>{if(e.key==='Escape')escapes++;};window.addEventListener('keydown',listener);
    window.__menuSlots={root,scope,opener,menu,second,hits:()=>hits,escapes:()=>escapes,cleanup(){window.removeEventListener('keydown',listener);scope.dispose?.();root.remove();delete window.__menuSlots;},invoke:()=>{hits++;}};
  });
  const open=async(type='mixed',layer='menu')=>evaluate(({type,layer})=>{
    const a=window.__menuSlots;a.opener.focus({preventScroll:true});const inv=a.invoke;
    const items=type==='mixed'?[{id:'ascending',label:'Ascending',icon:'↑',onInvoke:inv},{id:'automatic',label:'Auto size',onInvoke:inv},{id:'copy',label:'Copy',icon:'⧉',shortcut:'Ctrl+C',onInvoke:inv},{id:'hidden',label:'Do not show',icon:'×',visible:false}]:type==='plain'?[{id:'one',label:'One',onInvoke:inv},{id:'two',label:'Two',onInvoke:inv},{id:'hiddenIcon',label:'Hidden icon',icon:'×',visible:false}]:[{id:'disabled',label:'Disabled',enabled:false,onInvoke:inv}];
    return !!a[layer].open({x:200+(layer==='second'?200:0),y:200,items,role:type==='plain'?'listbox':'menu'});
  },{type,layer});
  const measure=()=>evaluate(()=>{
    const menu=window.__menuSlots.menu.element,rows=[...menu.querySelectorAll('.dkds-context-item')];return rows.map(e=>{const r=e.getBoundingClientRect(),sp=[...e.querySelectorAll('span')],label=sp.at(-1),t=label.getBoundingClientRect(),kbd=e.querySelector('kbd'),k=kbd?.getBoundingClientRect();return {id:e.dataset.value,role:e.getAttribute('role'),left:t.left-r.left,height:r.height,iconSlot:sp.length>1?{width:sp[0].getBoundingClientRect().width,aria:sp[0].getAttribute('aria-hidden')}:null,shortcutEnd:k?r.right-k.right:null};});
  });
  try{
    assert.equal(await open(),true);const mixed=await measure();assert.equal(await evaluate(()=>document.activeElement===window.__menuSlots.opener),true,'Pointer-style menu opening may preserve opener focus');
    await press('Escape');const outsideClosed=await evaluate(()=>window.__menuSlots.menu.element===null);
    // Both independently visible defects must be diagnosed; no forced focus into menu.
    assert.deepEqual({aligned:mixed.every(r=>Math.abs(r.left-mixed[0].left)<.75),outsideClosed},{aligned:true,outsideClosed:true},JSON.stringify(mixed));
    assert.ok(mixed.every(r=>r.height===32&&r.iconSlot?.width===16&&r.iconSlot.aria==='true'),'Mixed menu must reserve real accessible decorative icon slots for all visible peer commands');
    assert.equal(await evaluate(()=>document.activeElement===window.__menuSlots.opener),true);
    assert.equal(await open('plain'),true);const plain=await measure();assert.ok(plain.every(r=>r.role==='option'&&!r.iconSlot&&r.left<=10),'Plain listboxes must retain their compact leading edge, even if a hidden icon item exists');
    await evaluate(()=>window.__menuSlots.menu.element.querySelector('button').focus());await press('Escape');assert.equal(await evaluate(()=>!window.__menuSlots.menu.element&&document.activeElement===window.__menuSlots.opener),true,'Keyboard dismissal returns focus to valid opener');
    await open('disabled');await press('Escape');assert.equal(await evaluate(()=>!window.__menuSlots.menu.element),true,'Disabled-only menus also dismiss');
    await open();await open('plain','second');await press('Escape');assert.equal(await evaluate(()=>!!window.__menuSlots.menu.element&&!window.__menuSlots.second.element),true,'Escape consumes only the topmost open ContextMenu');await press('Escape');
    assert.equal(await evaluate(()=>!window.__menuSlots.menu.element&&window.__menuSlots.escapes()===0&&window.__menuSlots.hits()===0),true,'Background shortcut and action callbacks cannot run on Escape');
    await open();const target=await evaluate(()=>{const e=window.__menuSlots.menu.element.querySelector('[data-value="automatic"]'),r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:e.contains(document.elementFromPoint(x,y))};});assert.ok(target.hit);await click(target.x,target.y);assert.equal(await evaluate(()=>window.__menuSlots.hits()===1&&!window.__menuSlots.menu.element),true,'Real menu selection still invokes once and dismisses');
  }finally{await evaluate(()=>window.__menuSlots?.cleanup());}
  console.log('ContextMenu slots and Escape: mixed icon columns aligned, iconless listboxes unindented, topmost keyboard ownership and exact physical leaf activation PASS');
};
if(require.main===module)run(__filename);
