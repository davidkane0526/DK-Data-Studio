'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');
const part='.dkds-context-menu[data-owner="fixture.context-menu-target"]';
module.exports=async({evaluate,size,coarse,click,loadHost})=>{
  // Use the actual exported ContextMenu factory, not test-created button DOM.
  // This isolates the shared geometry contract from unrelated menu navigation.
  // Each occurrence of this factory is covered (dropdown, context action, etc.).
  const probe=async(kind,expected,theme='builtin.default')=>{
    const snapshot=await evaluate(async({theme,kind,part})=>{
      const pointer=matchMedia('(pointer:coarse)').matches;
      const roles=kind==='option'?'listbox':'menu';
      window.DKDSTheme.setProfile(theme);
      const scope=window.DKDSUI.createScope('fixture.context-menu-target',{root:document.body});
      const menu=scope.menus.open({x:22,y:84,role:roles,minWidth:180,maxHeight:180,items:Array.from({length:12},(_,i)=>({id:''+i,label:'Option '+(i+1),onInvoke(){window.__contextHit=i}}))});
      window.__targetMenu={menu,scope};window.__contextHit=null;
      const node=document.querySelector(part),rect=node.getBoundingClientRect();
      const rows=[...node.querySelectorAll(':scope>.dkds-context-item')].map(e=>{const r=e.getBoundingClientRect(),s=e.querySelector('span').getBoundingClientRect();return {h:r.height,up:s.y-r.y,down:r.bottom-s.bottom,role:e.getAttribute('role'),sem:e.dataset.dkdsComponentIdentity}});
      return {host:document.documentElement.dataset.dkdsHost,pointer,rows,scroll:node.scrollHeight-node.clientHeight,box:[rect.x,rect.y,rect.right,rect.bottom],width:innerWidth,height:innerHeight};
    },{theme,kind,part});
    try{
      assert.equal(snapshot.rows.length,12);
      assert.ok(snapshot.rows.every(r=>r.h===expected&&Math.abs(r.up-r.down)<.75&&r.sem==='menuItem'&&r.role===(kind==='option'?'option':'menuitem')),`${snapshot.host}/${snapshot.pointer}/${kind}/${theme}: expected ${expected}px and aligned labels, found ${JSON.stringify(snapshot.rows)}`);
      assert.ok(snapshot.scroll>0&&snapshot.box[0]>=0&&snapshot.box[1]>=0&&snapshot.box[2]<=snapshot.width+.5&&snapshot.box[3]<=snapshot.height+.5,'Menu must scroll within viewport '+JSON.stringify(snapshot));
      const last=await evaluate(s=>{const e=document.querySelector(s+' > .dkds-context-item:last-child');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};},part);
      assert.ok(last.hit,'Last visible after scroll must be hit-testable');
      await click(last.x,last.y);
      assert.equal(await evaluate(()=>window.__contextHit),11,'Physical click invokes exact focused option');
      return snapshot;
    }finally{await evaluate(()=>{window.__targetMenu?.scope?.dispose?.();window.__targetMenu?.menu?.dispose?.();delete window.__targetMenu;delete window.__contextHit;});}
  };
  await size(1280,800);
  await evaluate(async()=>{for(let i=0;i<300;i++){if(document.querySelector('#projectTabs [role=tab]'))return;await new Promise(r=>setTimeout(r,15));}throw Error('Project host not ready');});
  assert.equal((await probe('option',32)).pointer,false);
  await coarse(true);assert.equal((await probe('menu',32)).pointer,true);await coarse(false);
  await size(390,844);await coarse(true);await loadHost('mobile');await size(390,844);await coarse(true);
  for(const theme of ['builtin.default','com.dkds.theme.pixel:default']){
    for(const kind of ['menu','option']){
      const proof=await probe(kind,44,theme);assert.equal(proof.host,'mobile');assert.equal(proof.pointer,true);
    }
  }
  console.log('Shared ContextMenu geometry: desktop fine/coarse 32px; mobile contextual and option rows 44px in default/Pixel; centered labels and exact hit after scrolling all PASS');
};
if(require.main===module)run(__filename);
