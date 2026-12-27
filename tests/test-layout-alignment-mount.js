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
      // The static identity recipe must not trigger a synchronous layout
      // read, while responsive and content-width recipes still measure.
      let reads=0;const wd=Object.getOwnPropertyDescriptor(Element.prototype,'clientWidth');
      if(!wd?.get)throw Error('Missing browser clientWidth getter');
      Object.defineProperty(Element.prototype,'clientWidth',{...wd,get(){reads++;return wd.get.call(this);}});
      try{layout.create(host,{variant:'identity',geometry:{display:'grid'}});}
      finally{Object.defineProperty(Element.prototype,'clientWidth',wd);}
      if(reads)throw Error('Static identity recipe measured width '+reads+' times');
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
  const startup=await page.evaluate(async()=>{
    const root=document.documentElement,property='--dkui-text',original=root.style.getPropertyValue(property),priority=root.style.getPropertyPriority(property);
    const tokens=()=>window.DKDSTheme.tokens().text;
    const first=tokens(),revision=window.DKDSTheme.revision();
    const style=document.createElement('style');document.head.append(style);
    let inline,cssom,changed,restored;
    try{
      root.style.setProperty(property,'#123456');inline=tokens()==='#123456';
      root.style.removeProperty(property);style.sheet.insertRule(':root{--dkui-text:#234567}',0);cssom=tokens()==='#234567';
      style.sheet.deleteRule(0);style.sheet.insertRule(':root{--dkui-text:#345678}',0);changed=tokens()==='#345678';
    }finally{style.remove();if(original)root.style.setProperty(property,original,priority);else root.style.removeProperty(property);}
    restored=tokens()===first&&window.DKDSTheme.revision()===revision;
    const manager=document.querySelector('#pluginManagerPage'),list=document.querySelector('#pluginManagerList');
    if(!manager||!list)throw Error('Missing plugin manager');
    manager.classList.add('hidden');let mutations=0;
    const observer=new MutationObserver(rows=>{mutations+=rows.filter(r=>r.type==='childList').length;});observer.observe(list,{childList:true});
    try{
      window.DKDSPluginManagerUI.render();
      for(let i=0;i<4;i++)window.DKDSPlugins.events.emit('plugin:manager-changed',{});
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    }finally{observer.disconnect();}
    window.DKDSPluginManagerUI.open();
    for(let i=0;i<100&&!list.querySelector('.plugin-manager-card');i++)await new Promise(r=>setTimeout(r,25));
    return {inline,cssom,changed,restored,hiddenMutations:mutations,visibleCards:list.querySelectorAll('.plugin-manager-card').length};
  });
  assert.deepEqual([startup.inline,startup.cssom,startup.changed,startup.restored],[true,true,true,true],'Computed token handles must remain live at the same theme revision');
  assert.equal(startup.hiddenMutations,0,'Hidden manager must not rebuild its catalogue');
  assert.ok(startup.visibleCards>0,'Opening manager must populate its actual plugin catalogue');
  // Exercise the actual catalog produced by manager-ui, not a fixture with matching class names.
  // Compare physical peer edges and parent insets, rather than just computed CSS gap:
  // a duplicate child margin, offset, or alternate density rule must be caught.
  for(const width of [1280,860]) {
    await page.size(width,740);
    const issues=await page.evaluate(async()=>{
      const doc=document.documentElement,old=doc.getAttribute('data-dkds-interface-density'),issues=[];
      const error=(label,actual,expected)=>{if(Math.abs(actual-expected)>.6)issues.push({label,actual,expected})};
      const visible=el=>el.getClientRects().length>0;
      try {
        for(const [density,action,stack] of [['compact',4,6],['default',6,8],['spacious',8,10]]) {
          doc.dataset.dkdsInterfaceDensity=density;
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          const card=[...document.querySelectorAll('.plugin-manager-card')].find(c=>visible(c)&&c.querySelector('.plugin-theme-profile-actions'));
          if(!card)throw Error('No rendered theme profile card');
          for(const row of [document.querySelector('.plugin-manager-header-actions'),card.querySelector('.plugin-theme-profile-actions'),card.querySelector('.plugin-card-actions')]) {
            const parts=[...row.children].filter(visible).map(n=>n.getBoundingClientRect());
            let pairs=0;for(let i=1;i<parts.length;i++) {
              const a=parts[i-1],b=parts[i],dy=(a.y+a.height/2)-(b.y+b.height/2);
              if(Math.abs(dy)>Math.max(a.height,b.height)/2)continue; // legitimately wrapped line
              pairs++;error(density+' peer gap',b.left-a.right,action);error(density+' peer center',dy,0);
            }
            if(!pairs)throw Error('No visible peer buttons: '+row.className);
          }
          // A refresh action on just one metric must not displace its count or
          // change its baseline / parent insets relative to the other metrics.
          const metrics=[...document.querySelectorAll('.plugin-manager-summary .plugin-manager-stat')].filter(visible).map(el=>{
            const b=el.getBoundingClientRect(),v=el.querySelector('strong').getBoundingClientRect();
            return [b.height,v.top-b.top,b.bottom-v.bottom];
          });
          if(metrics.length!==8)throw Error('Missing the actual eight summary metrics');
          for(const row of metrics.slice(1))row.forEach((n,i)=>error(density+' shared KPI height/count inset '+i,n,metrics[0][i]));
          const body=card.querySelector('.plugin-card-body');
          const children=[...body.children].filter(visible).map(n=>n.getBoundingClientRect());
          for(let i=1;i<children.length;i++)error(density+' vertical stack',children[i].top-children[i-1].bottom,stack);
          const head=card.querySelector('.plugin-card-head'),hKids=[...head.children].filter(visible);
          // A header can have additional top padding; only its body-facing seam is shared.
          error(density+' top seam',children[0].top-Math.max(...hKids.map(n=>n.getBoundingClientRect().bottom)),stack);
          error(density+' bottom seam',body.getBoundingClientRect().bottom-children.at(-1).bottom,stack);
        }
      } finally {if(old===null)doc.removeAttribute('data-dkds-interface-density');else doc.setAttribute('data-dkds-interface-density',old);}
      return issues;
    });
    assert.deepEqual(issues,[],width+'px: real manager control rhythm');
  }

};
if(require.main===module)run(__filename);
