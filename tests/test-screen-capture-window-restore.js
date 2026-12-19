'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const path=require('node:path');
function element(){const attrs={},classes=new Set();return {attrs,classes,dataset:{},classList:{toggle(name,force){if(force)classes.add(name);else classes.delete(name);}},setAttribute(k,v){attrs[k]=String(v);}};}
let activate,open,clamps=0,disposed=0,panels=0,recordings=0,screen;
const actions=new Map(),fields=new Map(),slot=()=>({value:{},update(){}});
const units={
  popover:{detached(spec){panels++;return screen={header:{element:element(),actionHost:element()},element:element(),body:element(),reposition(){},close:spec.onClose};}},
  movableWindow:{adopt(){return {dispose(){disposed++;},clamp(){clamps++;}};}},
  action:{create(_host,spec){const button=element();actions.set(spec.id,{button,spec});return {button};}},
  layout:{create:element,apply(){}},panel:{create:()=>({body:element()})},note:{create:element},
  field:{create(_host,spec){fields.set(spec.id,spec);return element();}}
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/plugins/screen-capture/plugin.js'),'utf8'),{
  DKDSPlugins:{define(_manifest,fn){activate=fn;}}});
activate({runtime:{},io:{capture:{support:()=>({}),startRecording(){recordings++;}}},
  ui:{unitTemplates:units,dom:{create:element,append(){},query:()=>null},statusBar:{add:slot},
   menus:{add(spec){open=()=>spec.onClick({currentTarget:{getBoundingClientRect:()=>({left:24,bottom:42})}});}}}});
const read=()=>actions.get('screen-capture-minimize');
open();const original=screen;
assert.equal(read().button.attrs['aria-expanded'],'true');
read().spec.onInvoke();
assert.equal(read().button.attrs['aria-label'],'展开窗口');
assert.equal(read().button.attrs['aria-expanded'],'false');
assert.equal(screen.body.classes.has('hidden'),true);
const before=clamps;
open();
assert.equal(screen,original);
assert.equal(panels,1);
assert.equal(screen.body.classes.has('hidden'),false);
assert.equal(read().button.attrs['aria-label'],'缩小窗口');
assert.equal(read().button.attrs['aria-expanded'],'true');
assert.equal(read().button.attrs['aria-controls'],screen.body.id);
assert.ok(clamps>before);
assert.equal(recordings,0);
read().spec.onInvoke();read().spec.onInvoke();
assert.equal(screen.body.classes.has('hidden'),false);
screen.close();assert.equal(disposed,1);
open();assert.equal(panels,2);
assert.equal(read().button.attrs['aria-expanded'],'true');
console.log('screen capture window restores on menu reopen without recreation, audio/video capture or lost fold controls');
