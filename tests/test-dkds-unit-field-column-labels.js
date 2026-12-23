'use strict';
// Public, opt-in API on a row. No observer, no text/control replacement, no viewport breakpoints.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
process.env.NODE_PATH=[path.join(root,'src/core'),process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
require('node:module').Module._initPaths();
global.window=global;global.document={addEventListener(){}};global.addEventListener=()=>{};global.removeEventListener=()=>{};
global.DKDSStyleGate={KINDS:{RUNTIME_INLINE:'runtime',CONFIG_TOKEN:'token'},set(){},remove(){},setToken(){},snapshot(){return{};}};
const {FoundationUnitRuntime}=require('../src/core/ui/modules/composition/unit-template-foundation.js');
const call=FoundationUnitRuntime.prototype.setFieldColumnLabels.bind({});
const attrs=new Map(),row={nodeType:1,setAttribute(k,v){attrs.set(k,v)},removeAttribute(k){attrs.delete(k)}};
const name='data-dkds-field-column-labels';assert.equal(attrs.size,0);
for(const width of [300,330,420])for(const scope of [undefined,'nearest','table']){
 const spec=scope===undefined?{revealAtOrBelowPx:width}:{revealAtOrBelowPx:width,scope};
 assert.equal(call(row,spec),row);assert.equal(attrs.get(name),(scope==='table'?'table-':'')+width);
 for(const invalid of [{...spec,foo:1},{...spec,scope:'.private-selector'},{revealAtOrBelowPx:331},{revealAtOrBelowPx:'330'},{},{scope:'table'},false,undefined]){
  assert.throws(()=>call(row,invalid),/UNIT_FIELD_COLUMN_LABEL_POLICY_INVALID/);
  assert.equal(attrs.get(name),(scope==='table'?'table-':'')+width);
 }
}
assert.equal(call(row,null),row);assert.equal(attrs.size,0);
const css=fs.readFileSync(path.join(root,'src/styles/structure/sdk-semantic-surfaces.css'),'utf8');
for(const width of [300,330,420])for(const named of [false,true])assert.ok(css.includes('@container '+(named?'dkds-field-label-table ':'')+'(max-width:'+width+'px){[data-dkds-field-column-labels="'+(named?'table-':'')+width+'"] > .dkds-field > .dkds-field-label-row{position:static;inline-size:auto;block-size:auto;overflow:visible;clip-path:none}}'));
console.log('responsive field label contract ok');
