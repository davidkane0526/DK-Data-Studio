'use strict';
const StyleGate=require('ui/style-ownership-gate');
const {element}=require('./unit-template-common');

const source='src/core/ui/modules/composition/unit-field-presentation.js';
const owner='core.unit-template.field-presentation',scope='runtime-unit-field-presentation';
const mark='data-dkds-field-presentation',owned=new WeakMap();
function bad(){throw Error('UNIT_FIELD_PRESENTATION_INVALID');}
function options(spec,keys){
  if(!spec||typeof spec!=='object'||Array.isArray(spec)||!Object.keys(spec).length||
     Object.keys(spec).some(key=>!keys.includes(key)))bad();
}
function px(n,max=512){
  if(!Number.isFinite(n)||n<0||n>max)bad();
  return n+'px';
}

// Every option changes visual slots on the existing Field anatomy only. No model state,
// label association, control value, selection, event wiring, readonly or disabled state is written.
function setFieldPresentation(field,spec){
  const node=element(field?.element,'Field presentation'),control=field.control,label=field.labelRow;
  if(node.getAttribute('data-dkds-unit-template')!=='field-v2'||!control?.classList.contains('dkds-field-control')||
     (node!==control&&control.parentElement!==node))bad();
  const tokens=[],slots={};
  const put=(key,val)=>{tokens.push(key);slots['--dkds-field-presentation-'+key]=val;};
  const flag=(value,key)=>{if(value!==true)bad();tokens.push(key);};
  if(spec!==null){
    options(spec,['label','readonlyAppearance','sharedRows','inlineSizePx','minWidthPx','controlWidth','contentTrack','leadingInset']);
    const {label:labelSpec,readonlyAppearance,sharedRows,inlineSizePx,minWidthPx,controlWidth,contentTrack,leadingInset}=spec;
    if(labelSpec!==undefined){
      options(labelSpec,['visibility','marginBottomPx','resetMargin','fixedChildren','fillAfterLabel']);
      if(!label?.classList.contains('dkds-field-label-row')||label.parentElement!==node)bad();
      const {visibility,marginBottomPx,resetMargin,fixedChildren,fillAfterLabel}=labelSpec;
      if(visibility!==undefined){
        if(!['viewport-below-621','container-below-621'].includes(visibility))bad();
        tokens.push(visibility);
      }
      if(marginBottomPx!==undefined)put('label-bottom',px(marginBottomPx,48));
      if(resetMargin!==undefined)flag(resetMargin,'label-reset');
      if(fixedChildren!==undefined)flag(fixedChildren,'label-fixed-children');
      if(fillAfterLabel!==undefined)flag(fillAfterLabel,'label-spacer');
    }
    if(readonlyAppearance!==undefined){
      if(readonlyAppearance!=='muted-plain'||control.tagName!=='INPUT')bad();
      tokens.push('readonly-muted');
    }
    if(sharedRows!==undefined){
      if(sharedRows!=='two-stack-through-620'||node===control)bad();
      tokens.push('shared-rows');
    }
    if(inlineSizePx!==undefined){if(node===control)bad();put('inline-size',px(inlineSizePx));}
    if(minWidthPx!==undefined){if(node===control)bad();put('min-width',px(minWidthPx));}
    if(controlWidth!==undefined){
      if(node===control||!['native-unbounded','native-fill'].includes(controlWidth)||!['INPUT','SELECT'].includes(control.tagName))bad();
      tokens.push(controlWidth);
    }
    if(contentTrack!==undefined){
      if(contentTrack!=='last-fills'||node===control)bad();
      tokens.push('last-fills');
    }
    if(leadingInset!==undefined){
      if(!label?.classList.contains('dkds-field-label-row')||label.parentElement!==node||node===control)bad();
      options(leadingInset,['blockPx','paddingPx','textIndentPx']);
      const {blockPx,paddingPx,textIndentPx}=leadingInset;
      if(!Array.isArray(paddingPx)||paddingPx.length!==2)bad();
      // Indent follows the text direction; padding and overlay placement stay logical.
      tokens.push('leading-inset');
      slots['--dkds-field-presentation-inset-block']=px(blockPx,64);
      slots['--dkds-field-presentation-inset-padding']=paddingPx.map(n=>px(n,64)).join(' ');
      slots['--dkds-field-presentation-inset-indent']=px(textIndentPx,128);
    }
    if(!tokens.length)bad();
  }
  const previous=owned.get(node)||{};
  for(const key of Object.keys(previous))if(!Object.hasOwn(slots,key))StyleGate.remove(node,key,{owner,scope,source:source});
  for(const [key,value] of Object.entries(slots))if(previous[key]!==value)StyleGate.set(node,key,value,{owner,scope,source:source});
  if(tokens.length){
    node.setAttribute(mark,tokens.join(' '));owned.set(node,slots);
  }else{
    node.removeAttribute(mark);owned.delete(node);
  }
  return field;
}
module.exports=Object.freeze({setFieldPresentation});
