'use strict';
const StyleGate=require('ui/style-ownership-gate');
const FIELD_INLINE_OWNER=Object.freeze({owner:'core.unit-template.field-inline',scope:'runtime-unit-field-inline'});
const SOURCE='src/core/ui/modules/composition/unit-field-inline-size.js';
const FIELD_INLINE_EMPTY=Object.freeze({});
const FIELD_INLINE_SLOTS=Object.freeze(['inline-size','min-inline-size','max-inline-size']);
function fieldControlInlineSize(raw){
  const fail=()=>{throw new Error('UNIT_FIELD_CONTROL_INLINE_SIZE_INVALID');};
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return fail();
  if(Object.keys(raw).some(key=>!['fill','minPx','maxPx','capAtParent'].includes(key)))return fail();
  const px=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=4096;
  const {fill,minPx,maxPx,capAtParent}=raw;
  if((fill!==undefined&&fill!==true)||(minPx!==undefined&&!px(minPx))||(maxPx!==undefined&&maxPx!==null&&!px(maxPx))
    ||(capAtParent!==undefined&&(capAtParent!==true||!px(maxPx)))||(px(minPx)&&px(maxPx)&&minPx>maxPx)
    ||(fill===undefined&&minPx===undefined&&maxPx===undefined))return fail();
  const sizing={};
  if(fill)sizing['inline-size']='100%';
  if(minPx!==undefined)sizing['min-inline-size']=`${minPx}px`;
  if(maxPx!==undefined)sizing['max-inline-size']=maxPx===null?'none':capAtParent?`min(${maxPx}px, 100%)`:`${maxPx}px`;
  return sizing;
}
const controls=new WeakMap();
function registerFieldControl(runtime,control){
  controls.set(control,{runtime,sizing:FIELD_INLINE_EMPTY});
}
function setFieldControlInlineSize(runtime,field,spec){
  const control=field?.control,entry=controls.get(control);
  if(!entry||entry.runtime!==runtime)throw new Error('UNIT_FIELD_CONTROL_INLINE_SIZE_REQUIRES_FIELD');
  const next=spec===null?FIELD_INLINE_EMPTY:fieldControlInlineSize(spec);
  for(const slot of FIELD_INLINE_SLOTS){
    if(next[slot]!==undefined)StyleGate.set(control,slot,next[slot],{...FIELD_INLINE_OWNER,source:SOURCE});
    else if(entry.sizing[slot]!==undefined)StyleGate.remove(control,slot,{...FIELD_INLINE_OWNER,source:SOURCE});
  }
  entry.sizing=next;
  return field;
}
module.exports=Object.freeze({registerFieldControl,setFieldControlInlineSize});
