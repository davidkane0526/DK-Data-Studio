'use strict';
const assert=require('node:assert/strict');
const {BASE_METRICS}=require('../src/core/ui/modules/composition/unit-template-spec');
const {run}=require('./helpers/host-unit-renderer.cjs');
async function verify({evaluate,press,size}){
  const wait=sel=>evaluate(async sel=>{for(let i=0;i<250;i++){const el=document.querySelector(sel);if(el?.getClientRects().length)return;await new Promise(r=>setTimeout(r,12));}throw Error('User entry unavailable: '+sel);},sel);
  const activate=async sel=>{await wait(sel);await evaluate(s=>document.querySelector(s).focus(),sel);await press('Enter');};
  const results=[];
  for(const width of [390,860,1280]){
    await size(width,720);
    for(const [opener,section] of [['#pluginManagerBtn','#pluginManagerPage'],['#automationTestBtn','#automationTestPage']]){
      await activate('#manageMenuBtn');await activate(opener);await wait(section);
      const rows=await evaluate(async selector=>{
        const doc=document.documentElement,original=doc.getAttribute('data-dkds-interface-density'),out=[];
        try{
          for(const density of ['compact','default','spacious']){
            doc.dataset.dkdsInterfaceDensity=density;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
            const header=document.querySelector(selector+' .analysis-page-header'),group=header.querySelector('.analysis-page-close').parentElement;
            const h=header.getBoundingClientRect(),boxes=[...group.querySelectorAll(':scope>button')].filter(e=>e.getClientRects().length).map(e=>{
              const r=e.getBoundingClientRect(),c=getComputedStyle(e);return {name:e.textContent.trim(),sem:e.dataset.dkdsComponentIdentity,h:r.height,t:r.top,b:r.bottom,l:r.left,r:r.right,p:[c.paddingTop,c.paddingRight,c.paddingBottom,c.paddingLeft].map(parseFloat),platformMin:parseFloat(c.getPropertyValue('--dkds-generic-button-min-height'))||0};
            });out.push({density,head:[h.top,h.bottom],boxes});
          }
        }finally{if(original===null)doc.removeAttribute('data-dkds-interface-density');else doc.setAttribute('data-dkds-interface-density',original);}
        return out;
      },section);results.push({width,section,rows});
      await activate(section+' .analysis-page-close');
    }
  }
  const m=BASE_METRICS.pageHeader,errs=[],near=(a,b)=>Math.abs(a-b)<=.65;
  for(const {width,section,rows} of results)for(const {density,head,boxes} of rows){
    const gap={compact:4,default:6,spacious:8}[density],tag=width+' '+section+' '+density;
    if(boxes.length<2)errs.push(tag+': no visible real peer controls');
    for(const [i,b] of boxes.entries()){
      if(b.sem!=='toolbarAction'||!near(b.h,Math.max(m.compactButtonMinHeightPx,b.platformMin)))errs.push(tag+' '+b.name+' height/semantic '+b.h+'/'+b.sem);
      if(!b.p.every((p,j)=>near(p,j%2?m.compactButtonPadInlinePx:m.compactButtonPadBlockPx)))errs.push(tag+' '+b.name+' hit-area padding '+b.p);
      if(width>=860&&!near(b.t-head[0],head[1]-b.b))errs.push(tag+' asymmetric header insets');
      const a=boxes[i-1];if(a&&near(a.t,b.t)&&(!near(a.b,b.b)||!near(b.l-a.r,gap)))errs.push(tag+' actual neighbor gap/alignment '+(b.l-a.r)+'/'+gap);
    }
  }
  assert.deepEqual(errs,[],'Same host PageHeader actions must consume the same geometry in either owning page');
  console.log('Host PageHeader: genuine navigation, two pages × three densities × three widths; actual hit sizes, pad, sibling gaps and symmetric parent insets PASS');
}
module.exports=verify;if(require.main===module)run(__filename);
