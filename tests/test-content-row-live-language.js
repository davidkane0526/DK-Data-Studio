'use strict';
const assert=require('node:assert/strict');
const {run}=require('./helpers/host-unit-renderer.cjs');

module.exports=async({evaluate,size})=>{
  await size(1280,800);
  const result=await evaluate(async()=>{
    const wait=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    // A real Core content-row, real Unit actions, and registered bilingual labels.
    // Hold the outer width constant so ResizeObserver cannot conceal stale content measurement.
    const outer=document.createElement('div');outer.style.cssText='position:fixed;left:-1200px;top:100px;width:284px;visibility:hidden';document.body.appendChild(outer);
    const scope=DKDSUI.createScope('fixture.content-row-language',{root:outer});
    const lang=DKDSLanguage.current(),snapshots=[];
    try{
      DKDSLanguage.set('zh-CN');
      const definitions=[['all','全选'],['none','全不选'],['remove','从脉冲分析移除']];
      const row=scope.unitTemplates.layout.create(outer,{variant:'content-row',widthPolicy:{gap:7,rowGap:7,overflow:'reflow',stages:[2],items:definitions.map(([key])=>({key,min:'content',preferred:'content',max:'none',grow:1}))}});
      const buttons=definitions.map(([id,label])=>scope.unitTemplates.action.create(row,{id,label,direct:true}).button);
      function capture(name){const values=buttons.map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e),range=document.createRange();range.selectNodeContents(e);const t=range.getBoundingClientRect();return {text:e.textContent,width:r.width,height:r.height,left:t.left-r.left,right:r.right-t.right,requiredLeft:parseFloat(s.paddingLeft)+parseFloat(s.borderLeftWidth),requiredRight:parseFloat(s.paddingRight)+parseFloat(s.borderRightWidth),y:r.top};});snapshots.push({name,lang:DKDSLanguage.current(),width:row.clientWidth,outerWidth:outer.clientWidth,mode:row.dataset.dkdsUnitContentWidth,values});}
      await wait();capture('zh');
      const original=buttons[2].getBoundingClientRect.bind(buttons[2]);let measures=0;
      buttons[2].getBoundingClientRect=()=>{measures++;return original();};
      DKDSLanguage.set('en');await wait();const enMeasures=measures;capture('en');
      measures=0;DKDSLanguage.set('zh-CN');await wait();const zhMeasures=measures;capture('zhAgain');
      // Existing text node changes are a separate natural-width trigger, with no
      // new child, explicit input/change, viewport resize or locale notification.
      measures=0;buttons[2].firstChild.data='Natural label';buttons[2].firstChild.data='Natural label grows';buttons[2].firstChild.data='Natural label grows at the same outer width';await wait();const textMeasures=measures;capture('textChanged');
      return {snapshots,measures:[enMeasures,zhMeasures,textMeasures]};
    }finally{scope.dispose?.();outer.remove();DKDSLanguage.set(lang);}
  });
  const proof=result.snapshots;assert.deepEqual(result.measures,[1,1,1],'Each language transition or text mutation burst must produce exactly one natural-width measurement frame');
  assert.equal(proof.length,4);
  assert.equal(proof[0].values[0].text,'全选');assert.equal(proof[1].values[0].text,'Select all');assert.equal(proof[2].values[0].text,'全选');assert.equal(proof[3].values[2].text,'Natural label grows at the same outer width');
  assert.ok(proof.every(x=>x.width===proof[0].width&&x.outerWidth===284),'Real content measurement must happen without relying on parent resize');
  for(const s of proof)for(const r of s.values){assert.ok(r.left>=r.requiredLeft-.75&&r.right>=r.requiredRight-.75,`${s.name} content must be contained by the canonical action hit area: ${JSON.stringify(r)}`);}
  assert.deepEqual(proof[2].values.map(x=>x.width),proof[0].values.map(x=>x.width),'Locale round-trip must restore original columns');
  assert.notDeepEqual(proof[1].values.map(x=>x.width),proof[0].values.map(x=>x.width),'English must remeasure native labels at fixed host width');
  assert.notDeepEqual(proof[3].values.map(x=>x.width),proof[2].values.map(x=>x.width),'A direct text update must recompute natural tracks at fixed width');
  console.log('Content-row live language and text: fixed host, zh→en→zh + characterData, real Unit actions with preserved padding PASS');
};
if(require.main===module)run(__filename);
