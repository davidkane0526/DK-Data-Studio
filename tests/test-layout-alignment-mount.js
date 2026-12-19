'use strict';
const assert=require('node:assert/strict');
const {LAYOUT_RECIPES}=require('../src/core/ui/modules/composition/unit-template-layout-spec');
const {run}=require('./helpers/host-unit-renderer.cjs');

// Resolve expectations from the published recipes, not from the runtime's CSSOM
// operation log. A plain object pretending to be CSSStyleDeclaration misses the
// side effects of removing a shorthand after setting its longhands.
module.exports=async page=>{
  const result=await page.evaluate(async recipes=>{
    const host=document.createElement('div');
    host.style.cssText='position:fixed;left:-2500px;top:0;visibility:hidden;width:1280px';
    document.body.append(host);
    const scope=window.DKDSUI.createScope('fixture.layout-alignment',{root:host});
    const layout=scope.unitTemplates.layout, rows=[], misses=[], expectedVariants=new Set(), owned=[];
    // Browsers may serialize CSS alignment aliases differently. Compare the
    // computed value with unambiguous native CSS in this same engine.
    const reference=document.createElement('div'),canonical=new Map();host.append(reference);
    const computed=(display,value)=>{
      const key=display+'|'+value;
      if(!canonical.has(key)){
        reference.style.display=display;reference.style.alignItems=value;
        canonical.set(key,getComputedStyle(reference).alignItems);
      }
      return canonical.get(key);
    };
    let physical;
    try{
      for(const [variant,recipe] of Object.entries(recipes)){
        const content=Object.assign(document.createElement('span'),{textContent:'content'});
        const opts={variant,content,responsiveTarget:host};
        if(variant==='content-row')opts.widthPolicy={items:[{min:12,preferred:30}]};
        const node=layout.create(host,opts); rows.push({variant,recipe,node});
      }
      const adaptive=layout.create(host,{variant:'form-grid-2',responsiveTarget:host,
        geometry:{alignItems:'end'},responsiveGeometry:[
          {maxWidth:760,geometry:{display:'flex',alignItems:'flex-start'}},
          {maxWidth:520,geometry:{placeItems:'center'}}]});
      // The abstract row must have the physical geometry its declaration promises,
      // not just a CSS property or data marker with the right spelling.
      const sample=layout.create(host,{variant:'row-wrap'});
      const small=document.createElement('div'),large=document.createElement('div');
      small.style.height='12px'; large.style.height='32px'; sample.append(small,large);
      physical=small.getBoundingClientRect().top-large.getBoundingClientRect().top;
      for(const width of [1280,700,320,1280]){
        host.style.width=width+'px';
        // Let the actual ResizeObservers deliver the change, including a return
        // from a shorthand override to a longhand and to the wide recipe.
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const pick=(recipe)=>{
          let align=recipe.alignItems||'';
          const responsive=recipe.responsive||[];
          const max=responsive.filter(x=>x.maxWidth!==undefined&&width<=x.maxWidth).sort((a,b)=>b.maxWidth-a.maxWidth);
          const min=responsive.filter(x=>x.minWidth!==undefined&&width>=x.minWidth).sort((a,b)=>a.minWidth-b.minWidth);
          for(const patch of [...max,...min])if(patch.alignItems!==undefined)align=patch.alignItems;
          return align;
        };
        for(const {variant,recipe,node} of rows){
          const expected=pick(recipe),inline=node.style.alignItems,cs=getComputedStyle(node),actual=cs.alignItems;
          if(expected)expectedVariants.add(variant);
          if(inline!==expected||(expected&&actual!==computed(cs.display,expected)))misses.push({width,variant,expected,inline,actual});
        }
        const want=width<=520?'center':width<=760?'flex-start':'end',cs=getComputedStyle(adaptive);
        if(adaptive.style.alignItems!==want||cs.alignItems!==computed(cs.display,want)||
           adaptive.style.justifyItems!==(width<=520?'center':''))misses.push({width,variant:'explicit/responsive override',expected:want,inline:adaptive.style.alignItems,actual:getComputedStyle(adaptive).alignItems,justify:adaptive.style.justifyItems,observed:adaptive.dataset.dkdsUnitLayoutResponsive,hostWidth:host.clientWidth});
      }
      owned.push(...rows.map(x=>x.node),adaptive,sample);
    }finally{
      scope.dispose();
      host.remove();
    }
    const dirty=owned.filter(n=>n.style.alignItems||n.style.justifyItems).map(n=>n.dataset.dkdsUnitLayoutRecipe);
    return {recipes:rows.length,declared:expectedVariants.size,misses,physical,dirty};
  },LAYOUT_RECIPES);
  const kinds=[...new Set(result.misses.map(x=>x.variant))];
  assert.equal(result.misses.length,0,`Layout alignment failures in ${kinds.length} cases: ${kinds.join(', ')}; first: ${JSON.stringify(result.misses[0])}`);
  assert.equal(result.recipes,Object.keys(LAYOUT_RECIPES).length);
  assert.equal(result.declared,Object.values(LAYOUT_RECIPES).filter(r=>r.alignItems||r.responsive?.some(x=>x.alignItems)).length);
  assert(Math.abs(result.physical-10)<0.25,`12 px row child should center within 32 px sibling: ${result.physical}`);
  assert.deepEqual(result.dirty,[],'Disposal left inline alignment on a decorated element.');
  console.log(`Mounted Layout alignment PASS: ${result.recipes} recipes, ${result.declared} declared alignments, 1280/700/320/1280 responsive transition, geometry and disposal.`);
};
if(require.main===module)run(__filename);
