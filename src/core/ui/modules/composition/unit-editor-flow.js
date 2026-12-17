'use strict';
const StyleGate=require('ui/style-ownership-gate');
const {element}=require('./unit-template-common');

const SOURCE='src/core/ui/modules/composition/unit-editor-flow.js';
const SCOPE='runtime-unit-editor-flow';
const invalid=()=>{throw new Error('UNIT_EDITOR_FLOW_INVALID');};
function options(spec,keys){
  if(!spec||typeof spec!=='object'||Array.isArray(spec)||Object.keys(spec).some(key=>!keys.includes(key)))invalid();
  return spec;
}
function number(value,max){if(!Number.isFinite(value)||value<0||value>max)invalid();return value;}
const px=(value,max=512)=>number(value,max)+'px';
function decorator(mark,owner,normalize,accept){
  const owned=new WeakMap();
  return (input,spec)=>{
    const node=element(input,'editor flow target');
    if(!accept(node))invalid();
    const plan=spec===null?null:normalize(spec),prior=owned.get(node);
    for(const name of Object.keys(prior||{}))if(!plan||!Object.hasOwn(plan.slots,name))StyleGate.remove(node,name,{owner,scope:SCOPE,source:SOURCE});
    if(plan){
      for(const [key,value] of Object.entries(plan.slots))if(prior?.[key]!==value)StyleGate.set(node,key,value,{owner,scope:SCOPE,source:SOURCE});
      node.setAttribute(mark,plan.tokens.join(' '));owned.set(node,plan.slots);
    }else if(prior){node.removeAttribute(mark);owned.delete(node);}
    return node;
  };
}
function flex(grow,basisPx){return number(grow,8)+' 1 '+px(basisPx);}
const setFieldShellLayout=decorator('data-dkds-field-shell-layout','core.unit-template.field-shell-layout',spec=>{
  const {inlineLabel,track}=options(spec,['inlineLabel','track']),tokens=[],slots={};
  if(inlineLabel!==undefined){
    const {controlMinPx=0,singleRow=false}=options(inlineLabel,['controlMinPx','singleRow']);
    if(typeof singleRow!=='boolean')invalid();
    tokens.push(singleRow?'inline-label-row':'inline-label');
    slots['--dkds-field-shell-control-min']=px(controlMinPx);
  }
  if(track!==undefined){
    const {basisPx,grow=1,atOrAbovePx,expanded}=options(track,['basisPx','grow','atOrAbovePx','expanded']);
    tokens.push('flex');
    slots['--dkds-field-shell-flex']=flex(grow,basisPx);
    if(atOrAbovePx!==undefined||expanded!==undefined){
      if(atOrAbovePx!==560&&atOrAbovePx!==670)invalid();
      const wide=options(expanded,['basisPx','grow']);
      tokens.push('wide-'+atOrAbovePx);
      slots['--dkds-field-shell-wide-flex']=flex(wide.grow??grow,wide.basisPx);
    }
  }
  if(!tokens.length)invalid();
  return {slots,tokens};
},node=>node.classList.contains('dkds-field'));

const setPanelBodyRowFlow=decorator('data-dkds-panel-body-row-flow','core.unit-template.panel-body-row-flow',spec=>{
  const {gapPx,atOrAbovePx,expandedGapPx}=options(spec,['gapPx','atOrAbovePx','expandedGapPx']);
  const tokens=['wrap'],slots={'--dkds-panel-body-row-gap':px(gapPx,64)};
  if(atOrAbovePx!==undefined||expandedGapPx!==undefined){
    if(atOrAbovePx!==560)invalid();
    tokens.push('wide-560');
    slots['--dkds-panel-body-row-wide-gap']=px(expandedGapPx??gapPx,64);
  }
  return {slots,tokens};
},node=>node.getAttribute('data-dkds-unit-panel-body')==='true');

const setFieldGrid=decorator('data-dkds-layout-field-grid','core.unit-template.layout-field-grid',spec=>{
  const {minCellPx,wide}=options(spec,['minCellPx','wide']);
  const tokens=['auto'],slots={'--dkds-layout-field-grid-min':px(minCellPx)};
  if(wide!==undefined){
    const {atOrAbovePx,columns}=options(wide,['atOrAbovePx','columns']);
    if(atOrAbovePx!==850||columns!=='four-or-five')invalid();
    tokens.push('four-or-five-850');
  }
  return {slots,tokens};
},node=>node.dataset?.dkdsUnitLayoutRecipe==='identity');

module.exports=Object.freeze({setFieldShellLayout,setPanelBodyRowFlow,setFieldGrid});
