'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
process.env.NODE_PATH=[path.join(root,'src/core'),process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
require('node:module').Module._initPaths();
global.window=global;global.document={addEventListener(){}};global.addEventListener=()=>{};global.removeEventListener=()=>{};
const events=[];
globalThis.DKDSStyleGate={
 set(el,key,val,owner){events.push([key,owner]);el.styles.set(key,val);},
 remove(el,key,owner){events.push([key,owner]);el.styles.delete(key);}
};
const {setFieldContainerFit:set}=require('../src/core/ui/modules/composition/unit-field-container-fit');
const make=classes=>{const attrs=new Map();return {nodeType:1,classList:{contains:x=>classes.includes(x)},
 attrs,styles:new Map(),setAttribute:(k,v)=>attrs.set(k,String(v)),removeAttribute:k=>attrs.delete(k)};};
const attr='data-dkds-field-container-fit',field=make(['dkds-field']),row=make([]);
field.styles.set('--unrelated','true');field.styles.set('margin-block-start','8px');
assert.equal(set(field,null),field);assert.equal(events.length,0);
assert.equal(set(field,{kind:'accessory',maxEditorWidthPx:440,basisPx:118}),field);
assert.equal(field.attrs.get(attr),'accessory-440');
assert.deepEqual(Object.fromEntries(field.styles),{'--unrelated':'true','margin-block-start':'8px','--dkds-field-container-basis':'118px'});
for(const invalid of [{kind:'accessory',maxEditorWidthPx:441,basisPx:118},{kind:'accessory',maxEditorWidthPx:440,basisPx:'118px'},
 {kind:'accessory',maxEditorWidthPx:440,basisPx:513},{kind:'accessory',maxEditorWidthPx:440,basisPx:118,marginStartPx:null},
 {kind:'table-row',maxTableWidthPx:331},{kind:'table-row',minEditorWidthPx:0},{kind:'table-row'},{kind:'table-row',minEditorWidthPx:600,selector:'#root'},null,false,undefined]){
 if(invalid===null)continue;
 const n=events.length;assert.throws(()=>set(field,invalid),/UNIT_FIELD_CONTAINER_FIT_INVALID/);
 assert.equal(field.attrs.get(attr),'accessory-440');assert.equal(events.length,n);
}
assert.throws(()=>set(row,{kind:'accessory',maxEditorWidthPx:440,basisPx:118}),/UNIT_FIELD_CONTAINER_FIT_INVALID/);
set(field,null);assert.equal(field.attrs.has(attr),false);assert.deepEqual(Object.fromEntries(field.styles),{'--unrelated':'true','margin-block-start':'8px'});
const initial=events.length;
for(const [spec,tokens] of [[{maxTableWidthPx:330},'table-330'],[{minEditorWidthPx:600},'editor-600'],
 [{maxTableWidthPx:330,minEditorWidthPx:600},'table-330 editor-600']]){
 set(row,{kind:'table-row',...spec});assert.equal(row.attrs.get(attr),tokens);
}
set(row,null);assert.equal(row.attrs.has(attr),false);assert.equal(events.length,initial,'table rows only carry semantic conditional markers');
assert(events.every(([key,owner])=>key.startsWith('--dkds-field-container-')&&owner.owner==='core.unit-template.field-container-fit'));
const css=fs.readFileSync(path.join(root,'src/styles/structure/sdk-semantic-surfaces.css'),'utf8');
for(const [name,dir,width] of [['editor','max',440],['table','max',330],['editor','min',600]])
 assert.ok(css.includes('@container dkds-field-fit-'+name+' ('+dir+'-width:'+width+'px)'));
console.log('Named Field container sizing owns only requested slots, and can be cleared without touching defaults');
