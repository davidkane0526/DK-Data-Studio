'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
process.env.NODE_PATH=[path.join(root,'src/core'),process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
require('node:module').Module._initPaths();
global.window=global;global.document={addEventListener(){}};global.addEventListener=()=>{};global.removeEventListener=()=>{};
const changes=[];
globalThis.DKDSStyleGate={
 set(el,key,val,meta){changes.push([key,val,meta]);el.styles.set(key,val);},
 remove(el,key,meta){changes.push([key,null,meta]);el.styles.delete(key);}
};
const {setFieldShellLayout:field,setPanelBodyRowFlow:panel,setFieldGrid:grid}=require('../src/core/ui/modules/composition/unit-editor-flow');
const sample=(classes=[],initial={},dataset={})=>{
 const attrs=new Map(Object.entries(initial));
 return {nodeType:1,classList:{contains:x=>classes.includes(x)},dataset,attrs,styles:new Map(),
  getAttribute:k=>attrs.get(k),setAttribute:(k,v)=>attrs.set(k,String(v)),removeAttribute:k=>attrs.delete(k)};
};
const f=sample(['dkds-field']),body=sample([],{'data-dkds-unit-panel-body':'true'}),g=sample([],{}, {dkdsUnitLayoutRecipe:'identity'});
f.styles.set('padding','8px');f.styles.set('field-sizing','content');body.styles.set('align-items','center');g.styles.set('align-content','start');
const tagF='data-dkds-field-shell-layout',tagP='data-dkds-panel-body-row-flow',tagG='data-dkds-layout-field-grid';
assert.equal(field(f,null),f);assert.equal(changes.length,0);
const timing={inlineLabel:{controlMinPx:48,singleRow:true},track:{basisPx:180,atOrAbovePx:560,expanded:{basisPx:0}}};
field(f,timing);assert.equal(f.getAttribute(tagF),'inline-label-row flex wide-560');
assert.equal(f.styles.get('--dkds-field-shell-flex'),'1 1 180px');assert.equal(f.styles.get('--dkds-field-shell-wide-flex'),'1 1 0px');
const count=changes.length;
field(f,timing);assert.equal(changes.length,count,'same plan does not rewrite StyleGate slots');
for(const spec of [{},{track:{basisPx:0,expanded:{basisPx:3}}},{inlineLabel:{controlMinPx:'48px'}},
 {track:{basisPx:58,atOrAbovePx:671,expanded:{basisPx:48}}},{track:{basisPx:58,atOrAbovePx:670,expanded:{basisPx:48,selector:'*'}}},
 {inlineLabel:{controlMinPx:10000}},{track:{basisPx:NaN}},{inlineLabel:{singleRow:'true'}}]){
 assert.throws(()=>field(f,spec),/UNIT_EDITOR_FLOW_INVALID/);assert.equal(changes.length,count);
 assert.equal(f.getAttribute(tagF),'inline-label-row flex wide-560','invalid update leaves last good plan intact');
}
field(f,{track:{basisPx:58,atOrAbovePx:670,expanded:{basisPx:48}}});
assert.equal(f.getAttribute(tagF),'flex wide-670');assert.equal(f.styles.get('--dkds-field-shell-wide-flex'),'1 1 48px');
assert.equal(f.styles.has('--dkds-field-shell-control-min'),false);
field(f,null);assert.equal(f.attrs.has(tagF),false);assert.deepEqual(Object.fromEntries(f.styles),{padding:'8px','field-sizing':'content'});
panel(body,{gapPx:5,atOrAbovePx:560,expandedGapPx:8});
assert.equal(body.getAttribute(tagP),'wrap wide-560');assert.equal(body.styles.get('--dkds-panel-body-row-wide-gap'),'8px');
panel(body,{gapPx:6});assert.equal(body.getAttribute(tagP),'wrap');assert.equal(body.styles.has('--dkds-panel-body-row-wide-gap'),false);
assert.throws(()=>panel(body,{gapPx:5,expandedGapPx:8}),/UNIT_EDITOR_FLOW_INVALID/);
assert.throws(()=>panel(sample(),{gapPx:5}),/UNIT_EDITOR_FLOW_INVALID/);
panel(body,null);assert.equal(body.attrs.has(tagP),false);assert.deepEqual(Object.fromEntries(body.styles),{'align-items':'center'});
grid(g,{minCellPx:88,wide:{atOrAbovePx:850,columns:'four-or-five'}});
assert.equal(g.getAttribute(tagG),'auto four-or-five-850');assert.equal(g.styles.get('--dkds-layout-field-grid-min'),'88px');
assert.throws(()=>grid(g,{minCellPx:88,wide:{atOrAbovePx:850,columns:'6'}}),/UNIT_EDITOR_FLOW_INVALID/);
assert.throws(()=>grid(sample(),{minCellPx:88}),/UNIT_EDITOR_FLOW_INVALID/);
grid(g,null);assert.equal(g.attrs.has(tagG),false);assert.deepEqual(Object.fromEntries(g.styles),{'align-content':'start'});
assert(changes.every(([slot,,meta])=>slot.startsWith('--dkds-')&&meta.scope==='runtime-unit-editor-flow'&&meta.owner.startsWith('core.unit-template.')));
const css=fs.readFileSync(path.join(root,'src/styles/structure/sdk-semantic-surfaces.css'),'utf8');
for(const [name,width] of [['dkds-unit-editor-flow',560],['dkds-unit-editor-flow',670],['dkds-unit-field-grid-editor',850]])
 assert.ok(css.includes('@container '+name+' (min-width:'+width+'px)'));
console.log('Field shell, Panel body and field grid editing/release stay on their own slots.');
