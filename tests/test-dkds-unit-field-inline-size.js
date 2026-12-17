'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'..');
process.env.NODE_PATH=[path.join(root,'src/core'),process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
require('node:module').Module._initPaths();
function element(tag){
 const attrs=new Map();
 const children=[];const el={tagName:tag.toUpperCase(),nodeType:1,className:'',classList:{add(){}},dataset:{},attrs,children,
  style:new Map(),value:'',addEventListener(){},appendChild(child){children.push(child);return child;},
  append(...nodes){children.push(...nodes);},setAttribute(k,v){attrs.set(k,String(v));}};
 return el;
}
global.window=global;global.addEventListener=()=>{};global.removeEventListener=()=>{};
global.document={createElement:element,createTextNode:text=>({text}),addEventListener(){}};
const writes=[];global.DKDSStyleGate={KINDS:{RUNTIME_INLINE:'runtime',CONFIG_TOKEN:'token'},
 set(el,k,v,owner){writes.push([el,k,v,owner]);el.style.set(k,v);},
 remove(el,k,owner){writes.push([el,k,null,owner]);el.style.delete(k);}};
const {FoundationUnitRuntime}=require('../src/core/ui/modules/composition/unit-template-foundation');
const {setFieldControlInlineSize:set}=require('../src/core/ui/modules/composition/unit-field-inline-size');
const runtime=new FoundationUnitRuntime({}),foreign=new FoundationUnitRuntime({}),host=element('div');
const field=runtime.createField(host,{kind:'input',label:'Voltage',id:'v',unit:'V',value:'001.23456789012345',disabled:true});
const {control}=field;assert.equal(writes.length,0,'an ordinary Field has no opt-in inline writes');
control.style.set('min-height','28px');
assert.equal(set(runtime,field,{fill:true,minPx:0,maxPx:null}),field);
assert.deepEqual(Object.fromEntries(control.style),{'min-height':'28px','inline-size':'100%','min-inline-size':'0px','max-inline-size':'none'});
assert.equal(field.element.dataset.dkdsFieldSize,undefined);assert.equal(field.label.htmlFor,'v');assert.equal(control.value,'001.23456789012345');assert.equal(control.disabled,true);
set(runtime,field,{minPx:136,maxPx:210,capAtParent:true});
assert.deepEqual(Object.fromEntries(control.style),{'min-height':'28px','min-inline-size':'136px','max-inline-size':'min(210px, 100%)'});
for(const invalid of [undefined,[],{},false,{fill:false},{fill:'100%'},{capAtParent:true},{maxPx:null,capAtParent:true},{maxPx:'10vw'},{maxPx:5000},{maxPx:NaN},{minPx:-1},{minPx:null},{minPx:40,maxPx:20},{grow:1,minPx:30}]){
 const n=writes.length;assert.throws(()=>set(runtime,field,invalid),/UNIT_FIELD_CONTROL_INLINE_SIZE_INVALID/);
 assert.equal(writes.length,n,'invalid request leaves the previously applied policy intact');
}
assert.throws(()=>set(foreign,field,{fill:true}),/REQUIRES_FIELD/);
assert.throws(()=>set(runtime,{control:element('div')},{fill:true}),/REQUIRES_FIELD/);
assert.throws(()=>set(runtime,runtime.createField(host,{variant:'analysis-control',label:false}),{fill:true}),/REQUIRES_FIELD/);
set(runtime,field,null);assert.deepEqual(Object.fromEntries(control.style),{'min-height':'28px'});
const bare=runtime.createField(host,{controlOnly:true,kind:'input',value:'0007'});
set(runtime,bare,{maxPx:96});assert.equal(bare.control.style.get('max-inline-size'),'96px');assert.equal(bare.control.value,'0007');
set(runtime,bare,null);assert.equal(bare.control.style.size,0);
assert(writes.every(([el,k,value,owner])=>[control,bare.control].includes(el)&&/^(?:(min|max)-)?inline-size$/.test(k)&&owner.owner==='core.unit-template.field-inline'));
console.log('Field inline bounds own only the inline axis (pin, replace, clear, defaults, and values preserved)');
