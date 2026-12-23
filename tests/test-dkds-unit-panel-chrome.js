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
const {setPanelHeaderChrome:header,setPanelBodyBox:body}=require('../src/core/ui/modules/composition/unit-panel-chrome');
function sample(attrs={},classes=[],children=[]){
 const data=new Map(Object.entries(attrs)),style=new Map();
 return {nodeType:1,classList:{contains:k=>classes.includes(k)},style,data,contains:node=>children.includes(node),
  getAttribute:k=>data.get(k),setAttribute:(k,v)=>data.set(k,String(v)),removeAttribute:k=>data.delete(k)};
}
const inline=sample({'data-dkds-unit-header-meta-placement':'inline'});
const target=sample({},['dkds-surface-header'],[inline]);
const h={element:target,meta:inline},b=sample({'data-dkds-unit-panel-body':'true'});
target.style.set('justify-content','space-between');inline.style.set('max-width','80px');b.style.set('align-content','start');
assert.equal(header(h,null),h);assert.equal(body(b,null),b);assert.equal(events.length,0);
const filter={minHeightPx:34,height:'auto',paddingPx:[2,9],gapPx:5,wrap:'always',inlineMetaGapPx:6};
header(h,filter);
assert.equal(target.data.get('data-dkds-panel-header-chrome'),'min-height height insets gap always');
assert.equal(inline.data.get('data-dkds-panel-header-meta-gap'),'inline');
assert.equal(inline.style.get('--dkds-panel-inline-meta-gap'),'6px');
assert.equal(target.style.get('--dkds-panel-header-height'),'auto');
const first=events.length;header(h,filter);assert.equal(events.length,first);
for(const invalid of [{wrap:'viewport-619'},{height:'calc(100%)'},{paddingPx:[2]},{minHeightPx:34,minBlockSizePx:34},
 {paddingPx:8,paddingBlockPx:4},{inlineMetaGapPx:10000},{marginPx:0}])assert.throws(()=>header(h,invalid),/UNIT_PANEL_CHROME_INVALID/);
assert.throws(()=>header({element:target,meta:sample({'data-dkds-unit-header-meta-placement':'inline'})},{inlineMetaGapPx:6}),/UNIT_PANEL_CHROME_INVALID/);
assert.equal(events.length,first,'invalid updates leave existing plans and exact links intact');
header(h,{minBlockSizePx:35,paddingBlockPx:4});
assert.equal(target.data.get('data-dkds-panel-header-chrome'),'min-block block-inset');
assert.equal(target.style.get('--dkds-panel-header-min-block'),'35px');
assert.equal(inline.data.has('data-dkds-panel-header-meta-gap'),false);
header(h,{minHeightPx:40,paddingPx:[6,10],wrap:'viewport-620'});
assert.equal(target.data.get('data-dkds-panel-header-chrome'),'min-height insets viewport-620');
header(h,null);
assert.equal(target.data.has('data-dkds-panel-header-chrome'),false);
assert.deepEqual([...target.style],[['justify-content','space-between']]);
assert.deepEqual([...inline.style],[['max-width','80px']]);
body(b,{paddingPx:[12,14,14],grid:2,gapPx:[8,12]});
assert.equal(b.data.get('data-dkds-panel-body-box'),'insets gap grid two-columns');
assert.equal(b.style.get('--dkds-panel-body-insets'),'12px 14px 14px');assert.equal(b.style.get('--dkds-panel-body-gap'),'8px 12px');
assert.throws(()=>body(b,{grid:3}),/UNIT_PANEL_CHROME_INVALID/);
assert.throws(()=>body(b,{gapPx:[8,10,12]}),/UNIT_PANEL_CHROME_INVALID/);
assert.throws(()=>body(sample(),{paddingPx:0}),/UNIT_PANEL_CHROME_INVALID/);
body(b,{paddingPx:0,scroll:'local'});
assert.equal(b.data.get('data-dkds-panel-body-box'),'insets local-scroll');
assert.equal(b.style.has('--dkds-panel-body-gap'),false);
body(b,null);assert.deepEqual([...b.style],[['align-content','start']]);
assert.equal(b.data.has('data-dkds-panel-body-box'),false);
assert.ok(events.every(([slot,,meta])=>slot.startsWith('--dkds-panel-')&&meta.source.endsWith('/unit-panel-chrome.js')));
const base=fs.readFileSync(path.join(root,'src/styles/unit/parts-base.css'),'utf8');
const look=fs.readFileSync(path.join(root,'src/styles/unit/parts-look.css'),'utf8');
assert.match(base,/@media\(max-width:620px\)\{\s+\.dkds-surface-header\[data-dkds-panel-header-chrome~="viewport-620"\]\{flex-wrap:wrap\}/);
assert.match(base,/data-dkds-panel-body-box~="local-scroll"\]\{position:relative;overflow:auto\}/);
assert.match(look,/data-dkds-panel-header-chrome~="block-inset"\]\{padding-block:var\(--dkds-panel-header-block-inset\)\}/);
console.log('Panel part geometry is opt-in, replaces only its own named slots, and resets to the same defaults.');
