'use strict';
const StyleGate=require('ui/style-ownership-gate');
const {element}=require('./unit-template-common');

const source='src/core/ui/modules/composition/unit-navigation-chrome.js';
const invalid=()=>{throw new Error('UNIT_NAVIGATION_CHROME_INVALID');};
function mark(node,key,value){
  if(value===null)node.removeAttribute(key);
  else node.setAttribute(key,value);
  return node;
}
// Composition only: the caller owns which domain node is active and when the rail changes state.
function setTreeChrome(target,part){
  const node=element(target,'Tree layout');
  if(node.getAttribute('data-dkds-unit-template')!=='layout-v2')invalid();
  if(part!==null&&!['rail','panel','viewport','scroll-tree','folding-tree'].includes(part))invalid();
  if((part==='scroll-tree'||part==='folding-tree')&&!node.classList.contains('dkds-tree'))invalid();
  return mark(node,'data-dkds-tree-chrome',part);
}
function setRailHeaderChrome(header,enabled){
  const node=element(header?.element,'Navigation Header');
  if(node.getAttribute('data-dkds-unit-template')!=='panel-header-v2'||!header.actions||
     !header.actions.classList.contains('dkds-surface-actions')||!node.contains(header.actions)||
     (enabled!==true&&enabled!==null))invalid();
  mark(node,'data-dkds-nav-rail-header',enabled===null?null:'true');
  return header;
}
// These controls retain their existing direct text, native keyboard behavior and semantics.
function setActionListEntry(action,mode){
  const node=element(action?.element,'List Action');
  if(node.tagName!=='BUTTON'||node.getAttribute('data-dkds-unit-template')!=='action-v2'||
     !['single-line',null].includes(mode))invalid();
  mark(node,'data-dkds-action-list-entry',mode);
  return action;
}
function setListLeadingIcon(target,mode){
  const node=element(target,'List item');
  if(!['mask-16',null].includes(mode)||node.getAttribute('data-dkds-unit-template')!=='list-item-v2')invalid();
  const leading=[...node.children].find(child=>child.classList.contains('dkds-list-item-leading'));
  if(!leading||leading.classList.contains('dkds-grouped-check'))invalid();
  mark(leading,'data-dkds-list-leading-icon',mode);
  return node;
}
const tabScope={owner:'core.unit-template.tabs-chrome',scope:'runtime-unit-tabs-chrome'};
const tabSlots={minHeightPx:['--dkds-tabs-chrome-min-height','min-height',128],
  focusUnderlineOffsetPx:['--dkds-tabs-chrome-underline-offset','focus-underline',16]};
const ownedTabs=new WeakMap();
function setTabsChrome(handle,spec){
  const node=element(handle?.element,'Tabs');
  if(node.getAttribute('data-dkds-unit-template')!=='tabs-v2'||!handle.tabs||
     handle.tabs.getAttribute('role')!=='tablist'||!node.contains(handle.tabs))invalid();
  if(spec!==null&&(!spec||typeof spec!=='object'||Array.isArray(spec)||!Object.keys(spec).length||
     Object.keys(spec).some(key=>!Object.hasOwn(tabSlots,key))))invalid();
  const tokens=[],slots={};
  for(const [key,[slot,token,limit]] of Object.entries(tabSlots)){
    if(!Object.hasOwn(spec||{},key))continue;
    const value=spec[key];
    if(!Number.isFinite(value)||value<0||value>limit)invalid();
    tokens.push(token);slots[slot]=value+'px';
  }
  const previous=ownedTabs.get(node)||{};
  for(const key of Object.keys(previous))if(!Object.hasOwn(slots,key))StyleGate.remove(node,key,{...tabScope,source:source});
  for(const [key,value] of Object.entries(slots))if(previous[key]!==value)StyleGate.set(node,key,value,{...tabScope,source:source});
  if(tokens.length)ownedTabs.set(node,slots);else ownedTabs.delete(node);
  mark(node,'data-dkds-tabs-chrome',tokens.length?tokens.join(' '):null);
  return handle;
}

module.exports=Object.freeze({setTreeChrome,setRailHeaderChrome,setActionListEntry,setListLeadingIcon,setTabsChrome});
