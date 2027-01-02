// Core geometry owner for ordinary, content-labelled actions. Paint, assigned widths,
// min hit targets and compact/icon/list/tab chrome remain with their existing owners.
(() => {
  'use strict';
  if (globalThis.DKDSActionOptics || !globalThis.document) return;
  const source='src/core/ui/action-optics.js', owner='core-action-optics';
  const spec={owner,component:'action',source,scope:'action-optical-geometry'};
  const selector='button.dkds-action-button,.plugin-manager-action-group>button,.plugin-card-actions button';
  const excluded='.topbar,.floating-header,.dkds-portable-header,[data-dkds-action-presentation^="choice-"],[data-dkds-action-presentation="compact-row"],.dkds-icon-button,.dkds-choice-button,[data-dkds-row-button],[data-dkds-action-list-entry],[data-dkds-list-entry],.dkds-portable-icon-action,.dkds-plot-view-action,[role=menu],[role=tablist],[role=tab],[data-dkds-floating-chrome],.dkds-portable-controls,.panel-header-actions,.dkds-plot-view-actions,.dkds-segmented-command-group';
  const keys=['top','end','bottom','start','gap','icon-shift','caret-shift','caret-gap-adjust'];
  const tracked=new Set(),pending=new Set(),applied=new WeakMap(),parents=new WeakMap(),cache=new Map();
  const n=v=>Number.parseFloat(v), px=v=>Math.round(v*64)/64+'px';
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  let ctx,subscribed=false,scheduled=false,observer,localChanges,pruneQueued=false;
  function measure(el,text){
    const s=getComputedStyle(el),fontSize=n(s.fontSize);
    if(!fontSize||!text||s.direction!=='ltr'||s.writingMode!=='horizontal-tb')return null;
    ctx ||= document.createElement('canvas').getContext('2d');if(!ctx)return null;
    const font=[s.fontStyle,s.fontWeight,s.fontSize,s.fontFamily].join(' ');
    const key=[font,s.fontStretch,s.fontVariantCaps,s.fontKerning,s.letterSpacing,s.wordSpacing,s.direction,s.lineHeight,text].join('\u0001');
    if(cache.has(key))return cache.get(key);
    ctx.font=font;ctx.direction=s.direction;ctx.textAlign='left';ctx.textBaseline='alphabetic';
    for(const name of ['fontStretch','fontVariantCaps','fontKerning','letterSpacing','wordSpacing'])
      if(name in ctx)ctx[name]=(s[name]==='normal'&&/Spacing$/.test(name))?'0px':s[name];
    const m=ctx.measureText(text);
    if(![m.actualBoundingBoxAscent,m.actualBoundingBoxDescent,m.actualBoundingBoxLeft,m.actualBoundingBoxRight,m.fontBoundingBoxAscent,m.fontBoundingBoxDescent,m.width].every(Number.isFinite))return null;
    const a=m.fontBoundingBoxAscent,d=m.fontBoundingBoxDescent,h=n(s.lineHeight)||a+d;
    if(h<=0||m.width<=0)return null;
    // Offsets are from the actual line box, not an assumed alphabet's cap height.
    const top=(h-a-d)/2+a-m.actualBoundingBoxAscent, bottom=(h-a-d)/2+d-m.actualBoundingBoxDescent;
    const result={fontSize,h,top,bottom,left:-m.actualBoundingBoxLeft,right:m.width-m.actualBoundingBoxRight};
    if(cache.size>=512)cache.delete(cache.keys().next().value);cache.set(key,result);return result;
  }
  function svgInk(svg,wrapper){
    const vb=svg.viewBox?.baseVal;
    if(!vb||!vb.width||!vb.height||!svg.getBBox)return null;
    const box=svg.getBoundingClientRect(),outer=wrapper.getBoundingClientRect();
    if(!box.width||!box.height||!outer.height)return null;
    // Limit to simple authored glyphs: never approximate external assets, masks or
    // filters as measured contours. Fractional and non-square viewBoxes use CTM.
    if(svg.querySelector('filter,mask,clipPath,image,foreignObject,text,use'))return null;
    const parts=svg.querySelectorAll('path,circle,rect,line,polyline,polygon,ellipse');
    if(!parts.length||parts.length>32)return null;
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for(const shape of parts){
      const st=getComputedStyle(shape),mat=shape.getScreenCTM();
      if(st.filter!=='none'||st.clipPath!=='none'||st.maskImage!=='none')return null;
      if(!mat||st.display==='none'||st.visibility==='hidden'||Number(st.opacity)===0||(st.fill==='none'&&st.stroke==='none'))continue;
      if(Math.abs(mat.b)>1e-5||Math.abs(mat.c)>1e-5)return null; // no bounding-rectangle substitute for a rotated shape's contour
      const b=shape.getBBox(),stroke=st.stroke==='none'?0:(n(st.strokeWidth)||0)/2;
      for(const x of [b.x-stroke,b.x+b.width+stroke])for(const y of [b.y-stroke,b.y+b.height+stroke]){
        const xx=mat.a*x+mat.c*y+mat.e,yy=mat.b*x+mat.d*y+mat.f;
        x0=Math.min(x0,xx);x1=Math.max(x1,xx);y0=Math.min(y0,yy);y1=Math.max(y1,yy);
      }
    }
    if(!Number.isFinite(x0))return null;
    return {h:outer.height,top:y0-outer.top,bottom:outer.bottom-y1,left:x0-outer.left,right:outer.right-x1};
  }
  function read(button){
    if(!button.matches(selector)||button.closest(excluded))return null;
    const group=button.closest('.dkds-integrated-action-group');
    if(group&&!(group.dataset.dkdsUnitTemplate==='action-v2'&&group.childElementCount===1))return null;
    if(button.dataset.dkdsComponentIdentity&&button.dataset.dkdsComponentIdentity!=='toolbarAction')return null;
    const children=Array.from(button.children),icon=children.find(e=>e.matches('.dkds-action-icon,svg'));
    const label=children.find(e=>e.matches('.dkds-action-label'));
    const caret=children.find(e=>e.matches('.dkds-action-caret'));
    if(children.some(e=>e!==icon&&e!==label&&e!==caret)||label?.children.length||caret?.children.length||(icon&&button.firstElementChild!==icon)||(caret&&button.lastElementChild!==caret))return null;
    const direct=[...button.childNodes].filter(x=>x.nodeType===3).map(x=>x.data).join('').trim();
    if(label&&direct)return null;
    const text=(label?label.textContent:direct).trim();
    if(!/[\p{L}\p{N}]/u.test(text)||text.length>256)return null;
    // CSSOM is read in a single read phase, before any StyleGate token writes.
    const s=getComputedStyle(button);
    if(s.display==='none'||!button.clientHeight||s.textTransform!=='none')return null;
    const ink=measure(label||button,text);if(!ink)return null;
    const base=n(s.getPropertyValue('--dkds-action-inline-base'))||10;
    const block=n(s.getPropertyValue('--dkds-action-block-base'))||0;
    const oldGap=6*(Number(!!icon)+Number(!!caret));
    // Fixed-width/full-width owners still allocate the button. We only change
    // internal geometry and never replace the native button or its focus target.
    let gi;
    if(icon){
      const svg=icon.tagName.toLowerCase()==='svg'?icon:icon.querySelector(':scope>svg:only-child');
      if(!svg&&icon.children.length)return null;
      try{gi=svg?svgInk(svg,icon):measure(icon,icon.textContent.trim());}catch{return null;}
      if(!gi)return null;
    }
    const tail=caret?measure(caret,caret.textContent.trim()):null;if(caret&&!tail)return null;
    const fontBase=Math.max(base*.7,base*ink.fontSize/12);
    const inner=Math.max(0,(ink.top+ink.bottom)/2),textEdge=fontBase+inner;
    let start=Math.max(0,gi?fontBase-gi.left-(n(s.borderLeftWidth)||0):textEdge-ink.left);
    let end=Math.max(0,tail?fontBase-tail.right-(n(s.borderRightWidth)||0):textEdge-ink.right);
    let leadingGap=gi?Math.max(0,fontBase-gi.right-ink.left):0;
    let trailingGap=tail?Math.max(0,fontBase-ink.right-tail.left):0;
    // Keep the prior padding+gap budget, independently of which glyph is used.
    const extra=Math.max(0,2*base+oldGap-start-end-leadingGap-trailingGap);
    // Keep the visual icon-to-outer-edge equal to the inter-ink gap. When the
    // minimum click budget binds, reserve its surplus on the text side instead.
    if(gi&&tail){start+=extra/4;end+=extra/4;leadingGap+=extra/4;trailingGap+=extra/4;}
    else if(gi)end+=extra;else if(tail)start+=extra;else{start+=extra/2;end+=extra/2;}
    const center=(ink.top-ink.bottom)/2;
    const shift=gi?clamp(center-(gi.top-gi.bottom)/2,-gi.h/3,gi.h/3):0;
    const tailShift=tail?clamp(center-(tail.top-tail.bottom)/2,-tail.h/3,tail.h/3):0;
    const line=Math.max(ink.h,gi?.h||0,tail?.h||0);
    const above=Math.min((line-ink.h)/2+ink.top,gi?(line-gi.h)/2+gi.top+shift:Infinity,tail?(line-tail.h)/2+tail.top+tailShift:Infinity);
    const below=Math.min((line-ink.h)/2+ink.bottom,gi?(line-gi.h)/2+gi.bottom-shift:Infinity,tail?(line-tail.h)/2+tail.bottom-tailShift:Infinity);
    const innerHeight=line-above-below;
    const min=(n(s.minHeight)||0)-(n(s.borderTopWidth)||0)-(n(s.borderBottomWidth)||0);
    const target=Math.max(block+(above+below)/2,(min-innerHeight)/2);
    return [Math.max(0,target-above),end,Math.max(0,target-below),start,gi?leadingGap:tail?trailingGap:null,gi?shift:null,tail?tailShift:null,gi&&tail?trailingGap-leadingGap:null].map(v=>v===null?null:px(v));
  }
  function apply(button,values){
    if(!button.isConnected)return;
    const gate=globalThis.DKDSStyleGate,prev=applied.get(button);
    if(!gate||(!prev&&!values))return;
    keys.forEach((key,i)=>{
      if(prev?.[i]===values?.[i])return;
      const prop='--dkds-action-optic-'+key;
      if(values?.[i]!=null)gate.setToken(button,prop,values[i],spec);
      else if(prev?.[i]!=null)gate.remove(button,prop,{...spec,kind:gate.KINDS.CONFIG_TOKEN});
    });
    if(values){applied.set(button,values);if(!prev)button.dataset.dkdsActionOptics='ink';}
    else{applied.delete(button);delete button.dataset.dkdsActionOptics;}
  }
  function flush(){
    scheduled=false;const batch=[...pending];pending.clear();
    const rows=batch.map(b=>[b,b.isConnected?read(b):null]);
    for(const [b,v] of rows)apply(b,v);
  }
  function queue(button){
    if(!button?.matches?.(selector)&&!tracked.has(button))return;
    pending.add(button);if(scheduled)return;scheduled=true;
    if(globalThis.DKDSFrameScheduler)DKDSFrameScheduler.schedule('core.action-optics',flush,{priority:35});
    else requestAnimationFrame(flush);
  }
  const localOptions={subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:[
    'class','style','role','data-dkds-row-button','data-dkds-action-list-entry','d','points','r','rx','ry','cx','cy','x','y','x1','x2','y1','y2','width','height','viewBox','transform','stroke-width','fill','stroke'
  ]};
  const ownStyle=new WeakMap();
  function authorStyle(el){return el.style.cssText.split(';').filter(x=>!x.trimStart().startsWith('--dkds-action-optic-')).join(';');}
  function prune(){
    if(pruneQueued||!tracked.size)return;pruneQueued=true;
    // No selector walk through a chart or removed dataset. A pooled local observer
    // is reattached only if an observed action was actually detached.
    queueMicrotask(()=>{pruneQueued=false;let changed=false;
      for(const button of tracked)if(!button.isConnected){tracked.delete(button);pending.delete(button);observer?.unobserve(button);changed=true;}
      if(changed&&localChanges){localChanges.disconnect();for(const button of tracked)localChanges.observe(button,localOptions);}
    });
  }
  function invalidate(){cache.clear();for(const b of tracked)if(b.isConnected)queue(b);else prune();}
  function start(){
    if(subscribed)return;subscribed=true;
    if(globalThis.ResizeObserver)observer=new ResizeObserver(entries=>{for(const e of entries)queue(e.target);});
    document.fonts?.addEventListener?.('loadingdone',invalidate);
    window.addEventListener('dkds:theme-changed',invalidate);
    window.addEventListener('dkds:language-changed',invalidate);
    // Observe glyph/label mutations only within known controls. A global SVG "d"
    // observer would make scientific traces pay for an unrelated button feature.
    if(globalThis.MutationObserver)localChanges=new MutationObserver(records=>{
      for(const r of records){const e=r.target.nodeType===1?r.target:r.target.parentElement;
        let b=e;while(b&&!tracked.has(b))b=b.parentElement;if(!b)continue;
        if(r.type==='attributes'&&r.attributeName==='style'&&e===b){
          const signature=authorStyle(b);if(ownStyle.get(b)===signature)continue;ownStyle.set(b,signature);
        }
        queue(b);
      }
    });
    globalThis.DKDSDOMMutationHub?.subscribe('core.action-optics.profile',invalidate,
      {root:document.documentElement,subtree:false,childList:false,attributes:true,attributeFilter:['data-dkds-interface-density','data-dkds-theme','lang']});
  }
  function register(button){
    if(!button?.isConnected)return;
    if(tracked.has(button)){
      if(parents.get(button)!==button.parentElement){parents.set(button,button.parentElement);queue(button);}
      return;
    }
    if(!button.matches(selector)||button.closest(excluded)){if(applied.has(button))apply(button,null);return;}
    const group=button.closest('.dkds-integrated-action-group');
    if(group&&!(group.dataset.dkdsUnitTemplate==='action-v2'&&group.childElementCount===1)){if(applied.has(button))apply(button,null);return;}
    start();tracked.add(button);parents.set(button,button.parentElement);ownStyle.set(button,authorStyle(button));observer?.observe(button);localChanges?.observe(button,localOptions);queue(button);
  }
  function beforeNaturalMeasure(children){
    // A content row may be the first to measure after a language mutation.
    // Commit its direct actions in this same frame, before caching track widths.
    const buttons=children.map(e=>e.matches?.(selector)?e:
      e.dataset?.dkdsUnitTemplate==='action-v2'?e.querySelector(':scope>button'):null)
      .filter(b=>b?.isConnected&&(pending.has(b)||!applied.has(b)));
    const rows=buttons.map(b=>[b,read(b)]);for(const [b,v] of rows){pending.delete(b);apply(b,v);}
  }
  globalThis.DKDSActionOptics=Object.freeze({register,prune,beforeNaturalMeasure});
})();
