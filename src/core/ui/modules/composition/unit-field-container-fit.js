'use strict';
const StyleGate=require('ui/style-ownership-gate');
const {element}=require('./unit-template-common');
const MARK='data-dkds-field-container-fit';
const BASIS='--dkds-field-container-basis';
const SOURCE='src/core/ui/modules/composition/unit-field-container-fit.js';
const OWNER={owner:'core.unit-template.field-container-fit',scope:'runtime-unit-field-container-fit'};
const set=(target,slot,value)=>StyleGate.set(target,slot,value,{...OWNER,source:SOURCE});
const remove=(target,slot)=>StyleGate.remove(target,slot,{...OWNER,source:SOURCE});
const plans=new WeakMap();
function invalid(){throw new Error('UNIT_FIELD_CONTAINER_FIT_INVALID');}
function px(value,max){
  if(!Number.isFinite(value)||value<0||value>max)invalid();
  return value+'px';
}
function normalize(target,spec){
  if(!spec||typeof spec!=='object'||Array.isArray(spec))invalid();
  if(spec.kind==='accessory'){
    if(!target.classList.contains('dkds-field')||spec.maxEditorWidthPx!==440
      ||Object.keys(spec).some(k=>!['kind','maxEditorWidthPx','basisPx'].includes(k)))invalid();
    return {fit:'accessory-440',basis:px(spec.basisPx,512)};
  }
  if(spec.kind==='table-row'){
    if(Object.keys(spec).some(k=>!['kind','maxTableWidthPx','minEditorWidthPx'].includes(k))
      ||!(spec.maxTableWidthPx===330||spec.maxTableWidthPx===undefined)
      ||!(spec.minEditorWidthPx===600||spec.minEditorWidthPx===undefined)
      ||(spec.maxTableWidthPx===undefined&&spec.minEditorWidthPx===undefined))invalid();
    return {fit:[spec.maxTableWidthPx!==undefined?'table-330':'',spec.minEditorWidthPx!==undefined?'editor-600':''].filter(Boolean).join(' ')};
  }
  return invalid();
}
function setFieldContainerFit(host,spec){
  const target=element(host,'Field container fit'),next=spec===null?null:normalize(target,spec),prior=plans.get(target);
  if(next?.basis!==undefined)set(target,BASIS,next.basis);
  else if(prior?.basis!==undefined)remove(target,BASIS);
  if(next){target.setAttribute(MARK,next.fit);plans.set(target,next);}
  else if(prior){target.removeAttribute(MARK);plans.delete(target);}
  return target;
}
module.exports=Object.freeze({setFieldContainerFit});
