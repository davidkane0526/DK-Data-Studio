'use strict';
const {element}=require('./unit-template-common');

const invalid=()=>{throw new Error('UNIT_CONTROL_CHROME_INVALID');};
function mark(node,key,value){
  if(value===null)node.removeAttribute(key);
  else node.setAttribute(key,value);
}
function setActionPresentation(action,preset){
  const node=element(action?.element,'Action presentation');
  if(node.getAttribute('data-dkds-unit-template')!=='action-v2'||
     !['choice-start','choice-center','stretch','shrink','center-text','compact-row',null].includes(preset))invalid();
  // The grouped form needs a stable marker across its renderer updates. Choice controls and
  // compact row glyphs are native direct actions, never an action-menu's inner choices.
  if(['choice-start','choice-center','compact-row'].includes(preset)&&node.tagName!=='BUTTON')invalid();
  if(preset==='compact-row'&&!['add','remove'].includes(node.getAttribute('data-dkds-row-button')))invalid();
  mark(node,'data-dkds-action-presentation',preset);
  return action;
}
function setRowActionChrome(target,part){
  const node=element(target,'Row action layout');
  if(node.getAttribute('data-dkds-unit-template')!=='layout-v2'||!['cluster','cell',null].includes(part))invalid();
  mark(node,'data-dkds-row-action-chrome',part);
  return node;
}
function setPopoverChrome(popover,spec){
  const node=element(popover?.element,'Popover chrome');
  if(node.getAttribute('data-dkds-unit-template')!=='popover-v2')invalid();
  const row=spec===null?{}:spec;
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(key=>!['stack','fixedHeader','compactBody'].includes(key)))invalid();
  const flags=[];
  if(row.stack!==undefined){
    if(row.stack!=='foreground-picker'||node.getAttribute('data-dkds-unit-variant')!=='picker')invalid();
    flags.push(row.stack);
  }
  if(row.fixedHeader!==undefined){
    if(row.fixedHeader!==true||!popover.header?.element?.classList.contains('dkds-fixed-popover-header')||
       popover.header.element.parentElement!==node)invalid();
    flags.push('fixed-header');
  }
  if(row.compactBody!==undefined){
    if(row.compactBody!==true||popover.body?.getAttribute('data-dkds-unit-popover-body')!=='true'||
       popover.body.parentElement!==node)invalid();
    flags.push('compact-body');
  }
  if(spec!==null&&!flags.length)invalid();
  mark(node,'data-dkds-popover-chrome',flags.length?flags.join(' '):null);
  return popover;
}
function setPanelFillColumn(target,enabled){
  const node=element(target,'Panel body');
  if(node.getAttribute('data-dkds-unit-panel-body')!=='true'||(enabled!==true&&enabled!==null))invalid();
  mark(node,'data-dkds-panel-fill-column',enabled===null?null:'true');
  return node;
}
function setFieldSelectFit(field,policy){
  const node=element(field?.element,'Field'),control=field.control;
  if(node.getAttribute('data-dkds-unit-template')!=='field-v2'||control?.tagName!=='SELECT'||
     !control.classList.contains('dkds-field-control')||(control!==node&&control.parentElement!==node)||
     !['bounded','unbounded',null].includes(policy))invalid();
  mark(control,'data-dkds-field-select-fit',policy);
  return field;
}
const plotHosts=new WeakMap();
function setPlotLegendChrome(view,preset){
  const node=element(view?.plot,'PlotView content'),prior=plotHosts.get(view);
  if(!['fixed-items',null].includes(preset)||!node.classList.contains('dkds-plot-view-content')||
     !view.card?.contains(node))invalid();
  if(prior&&prior!==node)mark(prior,'data-dkds-plot-legend-chrome',null);
  mark(node,'data-dkds-plot-legend-chrome',preset);
  if(preset===null)plotHosts.delete(view);else plotHosts.set(view,node);
  return view;
}
module.exports=Object.freeze({setActionPresentation,setRowActionChrome,setPopoverChrome,setPlotLegendChrome,setPanelFillColumn,setFieldSelectFit});
