'use strict';
const StyleGate=require('ui/style-ownership-gate');
const {element}=require('./unit-template-common');
const SOURCE='src/core/ui/modules/composition/unit-panel-chrome.js';
const invalid=()=>{throw new Error('UNIT_PANEL_CHROME_INVALID');};
function options(spec,keys){
  if(!spec||typeof spec!=='object'||Array.isArray(spec)||Object.keys(spec).some(key=>!keys.includes(key)))invalid();
  return spec;
}
function px(value,max=64){if(!Number.isFinite(value)||value<0||value>max)invalid();return value+'px';}
function spacing(value,tupleLimit){
  if(!Array.isArray(value))return px(value);
  if(value.length<2||value.length>tupleLimit)invalid();
  return value.map(n=>px(n)).join(' ');
}
function writer(mark,owner){
  const previous=new WeakMap(),scope='runtime-unit-panel-chrome';
  return (node,tokens,slots)=>{
    const prior=previous.get(node);
    for(const key of Object.keys(prior||{}))if(!Object.hasOwn(slots,key))StyleGate.remove(node,key,{owner,scope,source:SOURCE});
    for(const [key,value] of Object.entries(slots))if(prior?.[key]!==value)StyleGate.set(node,key,value,{owner,scope,source:SOURCE});
    if(tokens.length){node.setAttribute(mark,tokens.join(' '));previous.set(node,slots);}
    else if(prior){node.removeAttribute(mark);previous.delete(node);}
    return node;
  };
}
const bar=writer('data-dkds-panel-header-chrome','core.unit-template.panel-header-chrome');
const meta=writer('data-dkds-panel-header-meta-gap','core.unit-template.panel-header-meta-gap');
const body=writer('data-dkds-panel-body-box','core.unit-template.panel-body-box');
function setPanelHeaderChrome(header,spec){
  const node=element(header?.element,'Panel Header'),inline=header.meta;
  if(!node.classList.contains('dkds-surface-header'))invalid();
  const row=spec===null?{}:options(spec,['minHeightPx','height','minBlockSizePx','paddingPx','paddingBlockPx','gapPx','wrap','inlineMetaGapPx']);
  if(row.paddingPx!==undefined&&row.paddingBlockPx!==undefined)invalid();
  if(row.minHeightPx!==undefined&&row.minBlockSizePx!==undefined)invalid();
  const tokens=[],slots={},metaSlots={};
  const put=(tag,value)=>{tokens.push(tag);slots['--dkds-panel-header-'+tag]=value;};
  if(row.minHeightPx!==undefined)put('min-height',px(row.minHeightPx,160));
  if(row.minBlockSizePx!==undefined)put('min-block',px(row.minBlockSizePx,160));
  if(row.height!==undefined)put('height',row.height==='auto'?'auto':px(row.height,160));
  if(row.paddingPx!==undefined)put('insets',spacing(row.paddingPx,3));
  if(row.paddingBlockPx!==undefined)put('block-inset',px(row.paddingBlockPx));
  if(row.gapPx!==undefined)put('gap',px(row.gapPx));
  if(row.wrap!==undefined){if(!['always','viewport-620'].includes(row.wrap))invalid();tokens.push(row.wrap);}
  if(row.inlineMetaGapPx!==undefined){
    if(inline?.getAttribute('data-dkds-unit-header-meta-placement')!=='inline'||!node.contains(inline))invalid();
    metaSlots['--dkds-panel-inline-meta-gap']=px(row.inlineMetaGapPx);
  }
  if(spec!==null&&!tokens.length&&row.inlineMetaGapPx===undefined)invalid();
  bar(node,tokens,slots);
  if(inline?.getAttribute('data-dkds-unit-header-meta-placement')==='inline'&&node.contains(inline))
    meta(inline,row.inlineMetaGapPx===undefined?[]:['inline'],metaSlots);
  return header;
}
function setPanelBodyBox(target,spec){
  const node=element(target,'Panel body');
  if(node.getAttribute('data-dkds-unit-panel-body')!=='true')invalid();
  const row=spec===null?{}:options(spec,['paddingPx','gapPx','grid','scroll']);
  const tokens=[],slots={};
  const put=(tag,value)=>{tokens.push(tag);slots['--dkds-panel-body-'+tag]=value;};
  if(row.paddingPx!==undefined)put('insets',spacing(row.paddingPx,3));
  if(row.gapPx!==undefined)put('gap',spacing(row.gapPx,2));
  if(row.grid!==undefined){if(row.grid!=='auto'&&row.grid!==2)invalid();tokens.push('grid');if(row.grid===2)tokens.push('two-columns');}
  if(row.scroll!==undefined){if(row.scroll!=='local')invalid();tokens.push('local-scroll');}
  if(spec!==null&&!tokens.length)invalid();
  return body(node,tokens,slots);
}
module.exports=Object.freeze({setPanelHeaderChrome,setPanelBodyBox});
