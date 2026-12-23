'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
process.env.NODE_PATH=[path.join(root,'src/core'),process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
require('node:module').Module._initPaths();
global.document={addEventListener(){}};global.window=global;
global.addEventListener=()=>{};global.removeEventListener=()=>{};
const events=[];
global.DKDSStyleGate={
 set(n,k,v,m){n.style.set(k,v);events.push([k,v,m]);},
 remove(n,k,m){n.style.delete(k);events.push([k,null,m]);}
};
const {setFieldPresentation:set}=require('../src/core/ui/modules/composition/unit-field-presentation');
function el(tag,classes,attr={}){
 const a=new Map(Object.entries(attr));
 return {nodeType:1,tagName:tag,classList:{contains:k=>classes.includes(k)},attrs:a,
  style:new Map(),getAttribute:k=>a.get(k),setAttribute:(k,v)=>a.set(k,v),removeAttribute:k=>a.delete(k)};
}
const make=(tag='INPUT',controlOnly=false)=>{
 const control=el(tag,['dkds-field-control'],controlOnly?{'data-dkds-unit-template':'field-v2'}:{});
 const element=controlOnly?control:el('DIV',['dkds-field'],{'data-dkds-unit-template':'field-v2'});
 const labelRow=controlOnly?null:el('SPAN',['dkds-field-label-row']);
 if(labelRow)labelRow.parentElement=element;
 if(!controlOnly)control.parentElement=element;
 control.value='0.12345678901234567';control.readOnly=true;control.disabled=false;
 return {control,element,labelRow};
};
const f=make();f.element.style.set('align-content','start');
set(f,null);assert.equal(events.length,0);
const plan={label:{visibility:'container-below-621',marginBottomPx:3,resetMargin:true,fixedChildren:true},readonlyAppearance:'muted-plain',
 sharedRows:'two-stack-through-620',inlineSizePx:85,minWidthPx:0,contentTrack:'last-fills'};
assert.equal(set(f,plan),f);
const mark='data-dkds-field-presentation';
assert.match(f.element.attrs.get(mark),/container-below-621.*shared-rows.*last-fills/);
assert.equal(f.element.style.get('--dkds-field-presentation-inline-size'),'85px');
assert.equal(f.element.style.get('--dkds-field-presentation-min-width'),'0px');
assert.equal(f.element.style.get('--dkds-field-presentation-label-bottom'),'3px');
assert.equal(f.control.value,'0.12345678901234567');
assert.equal(f.control.readOnly,true);assert.equal(f.control.disabled,false);
const writes=events.length;set(f,plan);assert.equal(events.length,writes);
for(const p of [{},{scope:'unsafe'},{inlineSizePx:-1},{minWidthPx:'0'},{label:{visibility:'viewport-620'}},
 {label:{resetMargin:false}},{label:{marginBottomPx:80}},{sharedRows:'two'},{leadingInset:{blockPx:14,paddingPx:[7],textIndentPx:31}}])
 assert.throws(()=>set(f,p),/UNIT_FIELD_PRESENTATION_INVALID/);
assert.equal(events.length,writes,'invalid input never writes anything');
set(f,{leadingInset:{blockPx:14,paddingPx:[7,5],textIndentPx:31},controlWidth:'native-fill'});
assert.equal(f.element.style.get('--dkds-field-presentation-inset-padding'),'7px 5px');
assert.equal(f.element.style.get('--dkds-field-presentation-inset-indent'),'31px');
assert.equal(f.element.style.has('--dkds-field-presentation-label-bottom'),false);
assert.equal(f.element.attrs.get(mark),'native-fill leading-inset');
set(f,null);assert.deepEqual([...f.element.style],[['align-content','start']]);
assert.ok(!f.element.attrs.has(mark));assert.equal(f.control.disabled,false);
const bare=make('INPUT',true),select=make('SELECT');
set(bare,{readonlyAppearance:'muted-plain'});
assert.throws(()=>set(bare,{inlineSizePx:85}),/UNIT_FIELD_PRESENTATION_INVALID/);
assert.throws(()=>set(bare,{label:{visibility:'viewport-below-621'}}),/UNIT_FIELD_PRESENTATION_INVALID/);
assert.throws(()=>set(select,{readonlyAppearance:'muted-plain'}),/UNIT_FIELD_PRESENTATION_INVALID/);
assert.ok(events.every(([k,,m])=>k.startsWith('--dkds-field-presentation-')&&m.source.endsWith('/unit-field-presentation.js')));
const look=fs.readFileSync(path.join(root,'src/styles/unit/parts-look.css'),'utf8');
const base=fs.readFileSync(path.join(root,'src/styles/unit/parts-base.css'),'utf8');
assert.match(look,/@container \(min-width:621px\)\{[^}]+container-below-621[^}]+display:none/);
assert.match(look,/@media \(min-width:621px\)\{[^}]+viewport-below-621[^}]+display:none/);
assert.match(look,/input\.dkds-field-control\[readonly\]/);
assert.match(base,/@media\(max-width:620px\)\{[^}]+shared-rows[^}]+grid-template-rows:auto auto/);
assert.match(base,/leading-inset[^}]+pointer-events:none/);
console.log('Field presentation applies or releases only canonical slots; values, readonly, labels, events and other layout writes stay intact.');
