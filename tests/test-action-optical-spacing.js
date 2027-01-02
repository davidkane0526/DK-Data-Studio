'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');

// Pixel-level oracle: locate painted blue text and red icon, not DOM text boxes
// or the Canvas metrics being tested. Zero paint is an error, not a skip.
function ink(image,which){
  let x0=image.width,y0=image.height,x1=-1,y1=-1,count=0;
  for(let y=0;y<image.height;y++)for(let x=0;x<image.width;x++){
    const i=4*(y*image.width+x),b=image.bgra[i],g=image.bgra[i+1],r=image.bgra[i+2];
    if(!(which==='icon'?r>g+80&&r>b+80:b>g+80&&b>r+80))continue;
    x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);count++;
  }
  assert.ok(count>3,'no '+which+' pixels in native capture');
  return {x0,y0,x1,y1,left:x0,right:image.width-1-x1,top:y0,bottom:image.height-1-y1};
}
module.exports=async({evaluate,size,click,press,pixels,coarse})=>{
  await size(1280,800);
  await evaluate(()=>{
    const host=document.createElement('section');host.id='action-optic-proof';host.style.cssText='position:fixed;inset:8px 8px auto;z-index:2147483647;background:white;display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:8px';
    document.body.append(host);
    const scope=DKDSUI.createScope('fixture.action-optics',{root:host});
    const direct=(id,label)=>scope.unitTemplates.action.create(host,{id,label,direct:true,onInvoke(){hit++;}}).button;
    let hit=0;
    const plain=direct('plain','Hgj'),chinese=direct('cjk','采集数据'),full=direct('wide','Save'),svg=direct('vector','Apply'),fixed=direct('fixed','Go');
    const group=scope.unitTemplates.action.create(host,{id:'with-icon',label:'Apply',icon:'●'}).element;
    const g=group.querySelector('button');
    Object.assign(full.style,{width:'100%'});fixed.style.width='90px';
    svg.innerHTML='<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7"/></svg><span class="dkds-action-label">Apply</span>';
    const fused=document.createElement('div');fused.className='dkds-integrated-action-group';host.append(fused);
    const special=scope.unitTemplates.action.create(fused,{id:'special',label:'Keep',direct:true}).button;
    function own(el,color){const meta={owner:'fixture.action-optics',source:'tests/test-action-optical-spacing.js',scope:'fixture'};DKDSStyleGate.set(el,'color',color,{...meta,kind:DKDSStyleGate.KINDS.RUNTIME_INLINE});}
    for(const b of [plain,chinese,full,svg,fixed,g])own(b,'rgb(0,0,255)');
    svg.querySelector('svg').setAttribute('fill','#f00');own(g.querySelector('.dkds-action-icon'),'rgb(255,0,0)');
    window.__opt={host,scope,plain,chinese,full,svg,fixed,g,special,getHit:()=>hit};
  });
  const snap=key=>evaluate(async key=>{
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const e=__opt[key],s=getComputedStyle(e),r=e.getBoundingClientRect(),x=Math.floor(r.x),y=Math.floor(r.y);
    return {x,y,width:Math.ceil(r.right)-x,height:Math.ceil(r.bottom)-y,boxWidth:r.width,boxHeight:r.height,optic:s.getPropertyValue('--dkds-action-optic-start'),gap:s.columnGap,
      actual:['Top','Right','Bottom','Left'].map(k=>parseFloat(s['padding'+k])),hit:document.elementFromPoint(r.left+1,r.top+r.height/2)?.closest('button')===e};
  },key);
  async function capture(key){
    const box=await snap(key);assert.ok(box.optic,'ordinary action not measured: '+key);
    return {box,screen:await pixels({x:box.x,y:box.y,width:box.width,height:box.height})};
  }
  const result={};
  for(const key of ['plain','chinese']){
    const {box,screen}=await capture(key),m=ink(screen,'text');
    assert.ok(Math.abs(m.top-m.bottom)<=2,key+' unbalanced painted top/bottom '+JSON.stringify(m));
    assert.ok(Math.abs(m.left-m.right)<=2,key+' unbalanced painted sides '+JSON.stringify(m));
    result[key]={size:[box.boxWidth,box.boxHeight],ink:[m.top,m.bottom,m.left,m.right]};
  }
  const small=await capture('plain');await evaluate(()=>{__opt.plain.style.fontSize='18px';});
  const large=await capture('plain');assert.ok(large.box.actual[1]>small.box.actual[1]+2,'sides must track actual font size');
  const lm=ink(large.screen,'text');assert.ok(Math.abs(lm.top-lm.bottom)<=2);result.large={size:[large.box.boxWidth,large.box.boxHeight],ink:[lm.top,lm.bottom,lm.left,lm.right]};
  const before=await capture('svg'),vi=ink(before.screen,'icon'),vt=ink(before.screen,'text');
  assert.ok(Math.abs(vi.left-(vt.x0-vi.x1-1))<=2,'outside icon and ink-to-ink gap differ');
  assert.ok(Math.abs((vi.y0+vi.y1)-(vt.y0+vt.y1))<=4,'icon/text not aligned');
  await click(before.box.x+2,before.box.y+Math.floor(before.box.height/2));assert.equal(await evaluate(()=>__opt.getHit()),1);
  await evaluate(()=>{__opt.svg.querySelector('circle').setAttribute('r','4');__opt.svg.querySelector('circle').setAttribute('cx','5');});
  const after=await capture('svg'),ai=ink(after.screen,'icon'),at=ink(after.screen,'text');
  assert.ok(Math.abs(ai.left-(at.x0-ai.x1-1))<=2,'swapped contour not respected '+JSON.stringify({before:before.box,vi,vt,after:after.box,ai,at}));
  assert.notEqual(before.box.gap,after.box.gap,'icon change cannot reuse the old envelope');
  await click(after.box.x+after.box.width-3,after.box.y+Math.floor(after.box.height/2));
  await evaluate(()=>__opt.svg.focus());await press('Enter');assert.equal(await evaluate(()=>__opt.getHit()),3);
  const glyph=await capture('g'),gi=ink(glyph.screen,'icon'),gt=ink(glyph.screen,'text');
  assert.ok(Math.abs(gi.left-(gt.x0-gi.x1-1))<=2,'text-glyph icon independently measured');
  result.svg={before:[vi.left,vt.x0-vi.x1-1,vt.right],after:[ai.left,at.x0-ai.x1-1,at.right],gaps:[before.box.gap,after.box.gap],nativeClicks:3};
  assert.equal((await snap('fixed')).boxWidth,90);assert.equal((await snap('special')).optic,'');
  const narrow=[];
  for(const w of [860,390]){
    await size(w,640);for(const density of ['compact','default','spacious']){
      await evaluate(d=>document.documentElement.setAttribute('data-dkds-interface-density',d),density);
      const r=await snap('full'),available=await evaluate(()=>__opt.host.clientWidth-16);
      assert.ok(Math.abs(r.boxWidth-available)<=1);assert.ok(r.hit);
      assert.ok(await evaluate(()=>__opt.host.scrollWidth<=__opt.host.clientWidth+1));
      narrow.push([w,density,r.boxWidth,r.boxHeight]);
    }
  }
  result.responsive=narrow;
  await coarse(true);const touch=await snap('plain');assert.ok(touch.hit&&touch.boxHeight>=30);await coarse(false);
  await evaluate(()=>{__opt.scope.dispose();__opt.host.remove();delete window.__opt;});
  await size(1280,800);
  result.manager=await evaluate(async()=>{
    document.getElementById('pluginManagerBtn').click();
    for(let i=0;i<50;i++){
      const b=document.getElementById('pluginManagerInstallBtn');
      if(b?.offsetWidth&&b.getAttribute('data-dkds-action-optics')==='ink'){
        const group=b.closest('.plugin-manager-action-group'),rect=b.getBoundingClientRect();
        const cells=[...group.querySelectorAll(':scope>button')].filter(e=>e.offsetWidth>0);
        return {width:rect.width,height:rect.height,group:group.clientWidth,text:b.textContent.trim(),
          measured:cells.map(e=>{const r=document.createRange();r.selectNodeContents(e);const c=getComputedStyle(e);
            const required=r.getBoundingClientRect().width+['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth'].reduce((sum,x)=>sum+parseFloat(c[x]),0);
            return [e.textContent.trim(),e.getAttribute('data-dkds-action-optics'),e.getBoundingClientRect().width,required];}),
          chrome:[...document.querySelectorAll('.dkds-portable-controls button,.dkds-plot-view-actions button,.dkds-icon-button')].filter(e=>e.getAttribute('data-dkds-action-optics')).length};
      }
      await new Promise(r=>setTimeout(r,20));
    } throw Error('Plugin Manager did not mount measured ordinary controls');
  });
  assert.equal(result.manager.chrome,0);assert.ok(result.manager.measured.length);
  assert.ok(result.manager.measured.every(pair=>pair[1]==='ink'&&Math.abs(pair[2]-pair[3])<=2),JSON.stringify(result.manager));
  // Re-scan real Unit products twice: a factory's quiet/destructive intent must
  // survive shell mutations. A lone Action is not a second painted control.
  const families=await evaluate(()=>{
    const h=document.createElement('section');document.body.append(h);
    const u=DKDSUI.createScope('fixture.pixel-actions',{root:h}).unitTemplates;
    const solitary=u.action.create(h,{id:'single',label:'Page',menu:()=>[]}).element;
    const grouped=u.toolbar.create(h,{variant:'segmented'}).element;
    const ordinary=u.toolbar.create(h,{variant:'ordinary'}).element;
    const factory=document.createElement('button');factory.className='dkds-plot-view-action';
    factory.dataset.dkdsComponentVariant='quiet';factory.dataset.dkdsComponentVariantOwner='core-plot-view';h.append(factory);
    const row=u.action.create(h,{id:'remove',label:'−',direct:true}).button;
    DKDSUIParts.markRowButton(row,'remove');
    for(let i=0;i<3;i++)DKDSSemanticUI.assign(h);
    const data=[solitary.classList.contains('dkds-integrated-action-group'),grouped.matches('.dkds-segmented-command-group'),ordinary.matches('.dkds-segmented-command-group'),
      factory.dataset.dkdsComponentVariant,factory.dataset.dkdsComponentVariantOwner,row.dataset.dkdsComponentVariant,row.dataset.dkdsRowButton];
    h.remove();return data;
  });
  assert.deepEqual(families,[false,true,false,'quiet','core-plot-view','destructive','remove']);
  console.log('Native Action optical geometry PASS',JSON.stringify(result));
};
if(require.main===module)run(__filename);
