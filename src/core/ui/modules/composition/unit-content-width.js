'use strict';
/*
 * Content-width allocation for the opt-in `content-row` Layout Unit variant.
 *
 * Pure and DOM-free so it can be verified in Node.  The Layout Unit measures
 * the real inline size it was given, asks this module for tracks, and writes
 * only container properties (grid-template-columns, overflow-x).  Children keep
 * their own Unit geometry; nothing here touches a child's style.
 *
 * Order of work (spec §5.2):
 *   real width -> reserve fixed actions -> lay out at preferred widths
 *   -> shrink toward minReadable by shrinkPriority -> grow spare space by
 *   growWeight up to maxUseful -> if the minimum still does not fit, use the
 *   group's declared fallback (reflow to fewer aligned columns, or scroll).
 * An unknown or zero width keeps the base layout and never jumps straight to
 * the narrowest fallback.
 */

const LIMIT_PX=4000;
const OVERFLOW_POLICIES=Object.freeze(['reflow','scroll','reflow-or-scroll']);

const finite=(value,fallback)=>{const n=Number(value);return Number.isFinite(n)?n:fallback;};
const clamp=(value,lo,hi)=>Math.min(hi,Math.max(lo,value));

function normalizeItem(raw={},index=0){
  const min=clamp(finite(raw.min,0),0,LIMIT_PX);
  const preferred=clamp(finite(raw.preferred,min),min,LIMIT_PX);
  const max=clamp(raw.max==null||raw.max==='none'?LIMIT_PX:finite(raw.max,LIMIT_PX),preferred,LIMIT_PX);
  const grow=clamp(finite(raw.grow,0),0,100);
  const shrink=clamp(Math.round(finite(raw.shrink,0)),0,100);
  const fixed=raw.fixed===true;
  return Object.freeze({index,key:String(raw.key??index),min:fixed?preferred:min,preferred,max:fixed?preferred:max,grow:fixed?0:grow,shrink,fixed});
}

function normalizeOptions(options={}){
  const gap=clamp(finite(options.gap,8),0,64);
  const rowGap=clamp(finite(options.rowGap,6),0,64);
  const reserved=clamp(finite(options.reserved,0),0,LIMIT_PX);
  const overflow=OVERFLOW_POLICIES.includes(options.overflow)?options.overflow:'reflow-or-scroll';
  // Column stages for reflow, largest first, e.g. [6,4,3,2].  1 is always the
  // last resort and is added by the allocator itself.
  const stages=Array.isArray(options.stages)?[...new Set(options.stages.map(n=>Math.round(Number(n))).filter(n=>n>=2))].sort((a,b)=>b-a):null;
  return Object.freeze({gap,rowGap,reserved,overflow,stages});
}

// Widths for one row that must hold `items` in `space` px of content width.
// Returns null when even the minimum widths do not fit.
function fitRow(items,space){
  const widths=items.map(item=>item.preferred);
  let total=widths.reduce((a,b)=>a+b,0);
  if(total>space){
    // Shrink the highest shrinkPriority first, all members of one priority
    // level together and in proportion to their slack.
    const levels=[...new Set(items.map(item=>item.shrink))].sort((a,b)=>b-a);
    for(const level of levels){
      if(total<=space)break;
      const members=items.filter(item=>item.shrink===level);
      const slack=members.reduce((a,item)=>a+(widths[item.index]-item.min),0);
      if(slack<=0)continue;
      const take=Math.min(slack,total-space);
      for(const item of members){
        const own=widths[item.index]-item.min;
        widths[item.index]-=take*own/slack;
      }
      total-=take;
    }
    if(total>space+0.01)return null;
  }else if(total<space){
    // Give spare space by growWeight, capped at maxUseful; repeat while some
    // members still have room so capped members pass their share on.
    let spare=space-total;
    for(let guard=0;guard<items.length&&spare>0.01;guard++){
      const open=items.filter(item=>item.grow>0&&widths[item.index]<item.max-0.01);
      const weight=open.reduce((a,item)=>a+item.grow,0);
      if(!weight)break;
      let used=0;
      for(const item of open){
        const add=Math.min(item.max-widths[item.index],spare*item.grow/weight);
        widths[item.index]+=add;used+=add;
      }
      spare-=used;
      if(used<0.01)break;
    }
  }
  return widths;
}

const round=widths=>widths.map(w=>Math.floor(w*100)/100);
const contentSpace=(width,columns,opts)=>width-opts.reserved-opts.gap*Math.max(0,columns-1);

// Same-column alignment across rows: one track per column, sized for the
// widest requirement among the items that land in that column.
function fitColumns(items,columns,width,opts){
  const tracks=[];
  for(let c=0;c<columns;c++){
    const members=items.filter((_,i)=>i%columns===c);
    if(!members.length)continue;
    tracks.push(normalizeItem({key:'col'+c,
      min:Math.max(...members.map(m=>m.min)),
      preferred:Math.max(...members.map(m=>m.preferred)),
      max:Math.max(...members.map(m=>m.max)),
      grow:Math.max(...members.map(m=>m.grow)),
      shrink:Math.min(...members.map(m=>m.shrink))},c));
  }
  const widths=fitRow(tracks,contentSpace(width,tracks.length,opts));
  return widths&&{columns:tracks.length,widths:round(widths)};
}

function allocateContentRow(width,rawItems=[],rawOptions={}){
  const items=rawItems.map(normalizeItem),opts=normalizeOptions(rawOptions);
  const w=finite(width,0);
  if(!items.length)return Object.freeze({mode:'base',reason:'no-items'});
  if(!(w>0))return Object.freeze({mode:'base',reason:'unknown-width'});
  const single=fitRow(items,contentSpace(w,items.length,opts));
  if(single)return Object.freeze({mode:'single-row',columns:items.length,widths:round(single)});
  const reflow=opts.overflow==='reflow'||opts.overflow==='reflow-or-scroll';
  if(reflow){
    const n=items.length;
    const stages=(opts.stages||[...Array(Math.max(0,n-2)).keys()].map(k=>n-1-k)).filter(c=>c<n&&c>=2);
    for(const columns of stages){
      const fit=fitColumns(items,columns,w,opts);
      if(fit)return Object.freeze({mode:'reflow',...fit});
    }
    if(opts.overflow==='reflow'){
      const fit=fitColumns(items,1,w,opts);
      // The one-column state is the last resort: if even that cannot fit,
      // keep the minimum readable width and let the container scroll.
      return Object.freeze(fit?{mode:'reflow',...fit}:{mode:'scroll',columns:1,widths:[Math.max(...items.map(i=>i.min))]});
    }
  }
  return Object.freeze({mode:'scroll',columns:items.length,widths:round(items.map(i=>i.min))});
}

// Smallest real inline size that keeps every item on one row; published to
// the Presenter as the layout's density constraint.
function singleRowMinimum(rawItems=[],rawOptions={}){
  const items=rawItems.map(normalizeItem),opts=normalizeOptions(rawOptions);
  if(!items.length)return 0;
  return Math.ceil(items.reduce((a,i)=>a+i.min,0)+opts.reserved+opts.gap*(items.length-1));
}

function tracksFor(result){
  if(!result||result.mode==='base')return null;
  return result.widths.map(w=>`${w}px`).join(' ');
}

// widthPolicy for a Field (opt-in).  The control is as wide as what it shows
// (CSS field-sizing:content), held between min and max.  Bounds are CSS px
// (bare numbers) or font-relative lengths ('6ch', '4em').  Sharing space with
// neighbours (grow/shrink/preferred) belongs to the Layout content-row policy.
const FIELD_WIDTH_BOUND=/^\d+(?:\.\d+)?(?:px|ch|em)?$/;
const FIELD_WIDTH_KEYS=Object.freeze(['mode','min','max']);
function fieldWidthPolicy(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('UNIT_FIELD_WIDTH_POLICY_INVALID: object required');
  for(const key of Object.keys(raw))if(!FIELD_WIDTH_KEYS.includes(key))throw new Error(`UNIT_FIELD_WIDTH_POLICY_INVALID: ${key}${['grow','shrink','preferred'].includes(key)?' belongs to Layout content-row widthPolicy.items':''}`);
  const mode=raw.mode===undefined?'content':raw.mode;
  if(mode!=='content')throw new Error(`UNIT_FIELD_WIDTH_POLICY_INVALID: mode:${mode}`);
  const length=(value,label)=>{
    if(value===undefined||value===null)return undefined;
    const text=String(value).trim();
    if(!FIELD_WIDTH_BOUND.test(text)||parseFloat(text)>LIMIT_PX)throw new Error(`UNIT_FIELD_WIDTH_POLICY_INVALID: ${label}:${text}`);
    return /\d$/.test(text)?text+'px':text;
  };
  const min=length(raw.min,'min'),max=length(raw.max,'max');
  const unitOf=text=>text.replace(/^[\d.]+/,'');
  if(min&&max&&unitOf(min)===unitOf(max)&&parseFloat(min)>parseFloat(max))throw new Error(`UNIT_FIELD_WIDTH_POLICY_INVALID: min:${min}>max:${max}`);
  return Object.freeze({mode,min,max});
}

module.exports=Object.freeze({allocateContentRow,singleRowMinimum,tracksFor,normalizeItem,normalizeOptions,fieldWidthPolicy,OVERFLOW_POLICIES});
