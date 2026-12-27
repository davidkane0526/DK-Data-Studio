'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
process.env.NODE_PATH=[path.join(root,'src/core'),process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
require('node:module').Module._initPaths();
global.window=global;global.document={addEventListener(){}};global.addEventListener=()=>{};global.removeEventListener=()=>{};
const events=[];
globalThis.DKDSStyleGate={
 set(el,key,value,meta){events.push([key,value,meta]);el.style.set(key,value);},
 remove(el,key,meta){events.push([key,null,meta]);el.style.delete(key);}
};
const {setTreeChrome:tree,setRailHeaderChrome:header,setActionListEntry:entry,setListLeadingIcon:icon,setTabsChrome:tabs}=
 require('../src/core/ui/modules/composition/unit-navigation-chrome');
const node=(template,{tag='DIV',classes=[],children=[],attrs={}}={})=>{
 const data=new Map(Object.entries({'data-dkds-unit-template':template,...attrs})),style=new Map();
 return {nodeType:1,tagName:tag,children,classList:{contains:k=>classes.includes(k)},style,data,contains:n=>children.includes(n),
  getAttribute:k=>data.get(k),setAttribute:(k,v)=>data.set(k,String(v)),removeAttribute:k=>data.delete(k)};
};
const normal=node('layout-v2'),rootTree=node('layout-v2',{classes:['dkds-tree']});
assert.throws(()=>tree(normal,'folding-tree'),/UNIT_NAVIGATION_CHROME_INVALID/);
assert.throws(()=>tree(normal,'unsafe'),/UNIT_NAVIGATION_CHROME_INVALID/);
tree(normal,'viewport');tree(rootTree,'folding-tree');
assert.equal(normal.data.get('data-dkds-tree-chrome'),'viewport');assert.equal(rootTree.data.get('data-dkds-tree-chrome'),'folding-tree');
tree(normal,null);assert.equal(normal.data.has('data-dkds-tree-chrome'),false);

const actions=node('layout-v2',{classes:['dkds-surface-actions']});
const h={element:node('panel-header-v2',{classes:['dkds-content-header'],children:[actions]}),actions};
assert.equal(header(h,true),h);
assert.equal(h.element.data.get('data-dkds-nav-rail-header'),'true');
assert.throws(()=>header({...h,actions:node('layout-v2')},true),/UNIT_NAVIGATION_CHROME_INVALID/);
header(h,null);assert.equal(h.element.data.has('data-dkds-nav-rail-header'),false);

const a={element:node('action-v2',{tag:'BUTTON',attrs:{'aria-label':'Full accessible name'}})};
entry(a,'single-line');assert.equal(a.element.data.get('data-dkds-action-list-entry'),'single-line');
entry(a,null);assert.equal(a.element.data.get('aria-label'),'Full accessible name');assert.equal(a.element.data.has('data-dkds-action-list-entry'),false);
assert.throws(()=>entry({element:node('action-v2')},'single-line'),/UNIT_NAVIGATION_CHROME_INVALID/);
const leading=node('',{classes:['dkds-list-item-leading']});
const item=node('list-item-v2',{children:[leading]});
icon(item,'mask-16');assert.equal(leading.data.get('data-dkds-list-leading-icon'),'mask-16');
icon(item,null);assert.equal(leading.data.has('data-dkds-list-leading-icon'),false);
const check=node('',{classes:['dkds-list-item-leading','dkds-grouped-check']});
assert.throws(()=>icon(node('list-item-v2',{children:[check]}),'mask-16'),/UNIT_NAVIGATION_CHROME_INVALID/);

const list=node('',{attrs:{role:'tablist'}}),t={element:node('tabs-v2',{children:[list]}),tabs:list};
t.element.style.set('width','auto');tabs(t,null);assert.equal(events.length,0);
assert.equal(tabs(t,{minHeightPx:37,focusUnderlineOffsetPx:4}),t);
assert.equal(t.element.style.get('--dkds-tabs-chrome-underline-offset'),'4px');
tabs(t,{minHeightPx:37,focusUnderlineOffsetPx:4});assert.equal(events.length,2);
for(const invalid of [{},{height:37},{minHeightPx:129},{focusUnderlineOffsetPx:-1},{minHeightPx:'9px'}])
 assert.throws(()=>tabs(t,invalid),/UNIT_NAVIGATION_CHROME_INVALID/);
assert.equal(events.length,2,'invalid update never mutates slots');
tabs(t,{minHeightPx:36});assert.equal(t.element.style.has('--dkds-tabs-chrome-underline-offset'),false);
assert.equal(t.element.data.get('data-dkds-tabs-chrome'),'min-height');
tabs(t,null);assert.deepEqual([...t.element.style],[['width','auto']]);assert.equal(t.element.data.has('data-dkds-tabs-chrome'),false);
assert.ok(events.every(([key,,meta])=>key.startsWith('--dkds-tabs-chrome-')&&meta.source.endsWith('/unit-navigation-chrome.js')));
const css=fs.readFileSync(path.join(root,'src/styles/unit/parts-look.css'),'utf8');
assert.match(css,/data-dkds-tree-chrome="folding-tree"\] \.dkds-tree-leaves\[hidden\]\{display:none\}/);
assert.match(css,/data-dkds-tabs-chrome~="focus-underline"\] \[role="tab"\]:focus-visible/);
assert.match(css,/data-dkds-action-list-entry="single-line"\][^}]+text-overflow:ellipsis/);
const stateCss=fs.readFileSync(path.join(root,'src/styles/unit/parts-state.css'),'utf8');
for(const rule of stateCss.matchAll(/([^{}]+)\{([^{}]+)\}/g)){
  if(rule[1].includes('.dkds-tree-row')&&rule[1].includes('.selected'))
    assert.doesNotMatch(rule[2],/margin-inline-start\s*:\s*-|padding-inline-start\s*:/,'Selection must not move a tree row');
}
console.log('Navigation styles opt in on canonical parts only; all native semantics and unowned slots remain untouched.');
