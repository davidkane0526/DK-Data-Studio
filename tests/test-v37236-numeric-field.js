'use strict';
// A numeric field validates complete tokens and, on touch screens, opens the Core number pad instead of the
// system keyboard. A read-only field does not take focus from a tap. A row button in a title bar has a thin tint.
const assert=require('assert'),fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const parts=read('src/core/ui/parts-runtime.js');
assert.match(parts,/function createNumericField\(units,host,spec=\{\}\)\{/);
assert.match(parts,/inputMode:touch\?'none':\(rest\.inputMode\|\|'decimal'\)/,'touch screens never call up the system keyboard');
assert.match(parts,/input\.setAttribute\?\.\('data-dkds-numeric','true'\);/);
assert.match(parts,/\},\{capture:true\}\);/,'the filter runs before the plugin input handler');
assert.match(parts,/numericPad\.open\(input,title,next=>\{\s*input\.value=next;\s*for\(const type of \['input','change'\]\)input\.dispatchEvent/);
assert.match(parts,/createDisplayField,createNumericField,/);
assert.match(read('src/core/ui/modules/composition/unit-template-foundation.js'),
 /if\(tag!=='select'&&!display\)control\.addEventListener\('pointerdown',event=>\{if\(control\.readOnly\)event\.preventDefault\(\);\}\);/,
 'a read-only box is not focused by a tap, so it does not look editable');
assert.match(read('src/styles/unit/parts-state.css'),/:where\(\.dkds-surface-header\) button:where\(:not\(\.dkds-field-control\)\)\[data-dkds-row-button\]\{--dkds-row-base:transparent\}/);
assert.match(read('src/styles/structure/sdk-semantic-surfaces.css'),/:is\(\.dkds-surface-header,\.dkds-content-header\) \[data-dkds-unit-template="action-v2"\]\[data-dkds-row-button\]\{align-self:center\}/,'a row button in a title bar is centred');
assert.match(read('src/styles/unit/parts-state.css'),/--dkds-row-button-size:var\(--dkds-header-row-button-size,20px\);--dkds-row-glyph:8px;/,'title-bar row buttons are smaller');
assert.match(read('src/styles/unit/parts-state.css'),/inline-size:var\(--dkds-row-glyph,10px\);block-size:1px/);
// Run the actual field listeners with target-level event ordering (capture before bubble).
const vm=require('node:vm');
const win={matchMedia:()=>({matches:false})};
class Input{
 constructor(spec){
  this.spec=spec;this.value=String(spec.value??'');this.attrs={};this.listeners={};
  for(const [type,fn] of [['input',spec.onInput],['change',spec.onChange]])if(fn)this.addEventListener(type,fn);
 }
 addEventListener(type,fn,options){(this.listeners[type]??=[]).push({fn,capture:!!options?.capture});}
 dispatchEvent(evt){
  let stopped=false;
  const event={type:evt.type,target:this,isComposing:evt.isComposing,stopImmediatePropagation(){stopped=true;}};
  for(const {fn} of (this.listeners[evt.type]||[]).slice().sort((a,b)=>Number(b.capture)-Number(a.capture))){
   if(stopped)break;fn(event);
  }
 }
 setCustomValidity(text){this.validityMessage=text;}
 setAttribute(name,value){this.attrs[name]=value;}
 getAttribute(name){return this.attrs[name];}
 setSelectionRange(start,end,dir){this.selectionStart=start;this.selectionEnd=end;this.selectionDirection=dir;}
 focus(){this.dispatchEvent({type:'focus'});}
}
vm.runInNewContext(parts,{window:win,Event});
const make=win.DKDSUIParts.createNumericField;
let display,buttons={},closed=0;
const units={
 field:{create:(host,spec)=>{const control=new Input(spec);if(spec.controlOnly)display=control;return {control};}},
 popover:{create:(host,spec)=>({body:{},close(){closed++;spec.onClose();}})},
 action:{create:(group,spec)=>{buttons[spec.id]=spec.onInvoke;}},
 note:{create:()=>({})},layout:{create:()=>({})}
};
for(const [raw,expected,state] of [
 ['−1.25','-1.25','valid'],['1E−3','1E-3','valid'],['-1.25E-3','-1.25E-3','valid'],
 ['+1.0','+1.0','valid'],['.25','.25','valid'],['1E-','1E-','draft'],['−','-','draft'],['.','.','draft'],['','','draft'],
 ['10 mV','10 mV','invalid'],['1,25','1,25','invalid'],['1 2','1 2','invalid'],
 ['1e999','1e999','invalid'],['1e-999','1e-999','invalid'],['1E--3','1E--3','invalid']
]){
 const seen=[],changes=[];
 const input=make(units,null,{onInput:e=>seen.push(e.target.value),onChange:e=>changes.push(e.target.value)}).control;
 input.value=raw;input.setSelectionRange(0,raw.length,'backward');input.dispatchEvent({type:'input'});input.dispatchEvent({type:'change'});
 assert.equal(input.value,expected);assert.deepEqual(seen,[expected]);
 assert.equal(input.attrs['data-dkds-numeric-state'],state);assert.equal(!input.validityMessage,state==='valid');
 assert.equal(input.selectionEnd,raw.length);assert.equal(input.selectionDirection,'backward');
 assert.deepEqual(changes,state==='valid'?[expected]:[]);
 input.value='0.5';input.dispatchEvent({type:'input'});assert.equal(input.validityMessage,'');
}
const expression=make(units,null,{numbersOnly:false}).control;
expression.value='gain * 3 + offset';expression.dispatchEvent({type:'input'});assert.equal(expression.value,'gain * 3 + offset');
assert.equal(expression.attrs['data-dkds-numeric-state'],undefined);
const composed=make(units,null,{}).control;
composed.value='−3';composed.dispatchEvent({type:'input',isComposing:true});assert.equal(composed.value,'−3');
composed.dispatchEvent({type:'compositionend'});assert.equal(composed.value,'-3');
win.matchMedia=()=>({matches:true});
const padEvents=[];
const touch=make(units,null,{value:'1',onInput:e=>padEvents.push(e.type),onChange:e=>padEvents.push(e.type),onCommit:v=>padEvents.push(v)}).control;
assert.equal(touch.spec.inputMode,'none');touch.focus();
for(const invalid of ['−','1E−','4 mV','1,5','1e-999','']){
 display.value=invalid;buttons['numeric-done']();assert.equal(closed,0);assert.deepEqual(padEvents,[]);
}
display.value='+3E+2';display.setSelectionRange(5,5);buttons['numeric-sign']();assert.equal(display.value,'+3E-2');
display.setSelectionRange(0,0);buttons['numeric-sign']();assert.equal(display.value,'-3E-2');
display.value='1E−3';buttons['numeric-done']();assert.deepEqual(padEvents,['input','change','1E-3']);
assert.equal(touch.value,'1E-3');assert.equal(closed,1);

// Scoped focus follows a synchronous remount, but never a user's later click or a disconnected pane.
const {focusAfterRender,numericState}=win.DKDSUIParts;
const untouched=make(units,null,{value:''}).control;
assert.equal(untouched.attrs['data-dkds-numeric-state'],undefined);
assert.equal(numericState(''), 'draft');assert.equal(numericState('',true),'valid');
const frames=new Map();let frameSeq=0,focuses=[];
const doc=new EventTarget();
doc.defaultView={requestAnimationFrame:fn=>{frames.set(++frameSeq,fn);return frameSeq;},cancelAnimationFrame:id=>frames.delete(id)};
function tick(){const work=[...frames.values()];frames.clear();for(const fn of work)fn();}
const node=id=>({focus(){focuses.push(id);doc.activeElement=this;},select(){focuses.push('select:'+id);}});
let target;
const host={ownerDocument:doc,isConnected:true,querySelector:selector=>selector==='.target'?target:null};
focusAfterRender(host,'.target',{select:true});tick();
target=node(1);tick();tick();target=node(2);tick();tick();
assert.deepEqual(focuses,[1,'select:1',2,'select:2']);assert.equal(frames.size,0);
focusAfterRender(host,'.target');doc.dispatchEvent(new Event('pointerdown'));target=node(3);tick();
const stop=focusAfterRender(host,'.target');stop();stop();tick();
focusAfterRender(host,'.target');host.isConnected=false;tick();
assert.equal(frames.size,0);assert.deepEqual(focuses,[1,'select:1',2,'select:2']);
host.isConnected=true;focusAfterRender(host,'.target');focusAfterRender(host,'.other');tick();
doc.dispatchEvent(new Event('keydown'));tick();
assert.equal(frames.size,0);assert.deepEqual(focuses,[1,'select:1',2,'select:2']);

console.log('numeric field: draft, sign, units, touch events and scoped focus PASS');
