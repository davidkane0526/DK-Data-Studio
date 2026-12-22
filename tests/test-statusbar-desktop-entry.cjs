'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(require('node:path').join(__dirname,'../src/core/ui/modules/host/status-direct-edit.js'),'utf8');
function setup(kind){
 const timers=new Set(),edits=[],listeners={},rows=[{key:'p/a',name:'a',visible:true,canMove:true,canHide:true,side:'right',order:1},{key:'p/b',name:'b',visible:false,canMove:true,canHide:true,side:'right',order:2}];
 let sort,menu,doc;
 class N{
  constructor(tag='div'){this.tag=tag;this.children=[];this.handlers={};this.dataset={};this.attrs={};this.className='';this.classList={add:c=>this.className+=' '+c};}
  append(...nodes){for(const n of nodes){n.remove();n.parent=this;this.children.push(n);}}
  remove(){if(this.parent)this.parent.children.splice(this.parent.children.indexOf(this),1);this.parent=null;}
  replaceChildren(...nodes){for(const n of [...this.children])n.remove();this.append(...nodes);}
  querySelectorAll(s){const match=n=>s==='button'?n.tag==='button':s==='[data-status-key]'?!!n.dataset.statusKey:s[0]==='.'?n.className.split(' ').includes(s.slice(1)):false;return this.children.flatMap(n=>[...(match(n)?[n]:[]),...n.querySelectorAll(s)]);}
  querySelector(s){return this.querySelectorAll(s)[0];}
  closest(s){return s==='[data-status-key]'&&this.dataset.statusKey?this:null;}
  contains(n){return n===this||this.children.some(x=>x.contains(n));}
  focus(){doc.activeElement=this;}
  getBoundingClientRect(){return {left:1,top:2};}
  addEventListener(k,f){this.handlers[k]=f;}
  setAttribute(k,v){this.attrs[k]=v;}
  removeAttribute(k){delete this.attrs[k];if(k==='data-status-editing')delete this.dataset.statusEditing;}
  toggleAttribute(k,v){v?this.setAttribute(k,''):this.removeAttribute(k);}
 }
 const bar=new N();doc={getElementById:()=>bar,createElement:t=>new N(t),activeElement:bar};
 class C{constructor(_,spec){this.spec=spec;}open({items}){menu=new N();for(const i of items)menu.append(new N('button'));return menu;}close(){if(menu){menu=null;this.spec.onClose();}}}
 const global={document:doc,window:{innerHeight:600,DKDSPlugins:{statusBar:{preferences:{directRows:()=>rows,edit:input=>{edits.push(input);if(input.kind==='visibility')rows.find(r=>r.key===input.key).visible=input.visible;}}}},addEventListener:(k,f)=>listeners[k]=f},__DKDS_HOST_KIND__:kind,require:id=>id.includes('context-actions')?{ContextMenu:C,dismissAllContextMenus(){}}:{bindSortable:(el,o)=>{sort=o;return{dispose(){},cancel(){}}}},module:{},setTimeout:f=>{timers.add(f);return f;},clearTimeout:f=>timers.delete(f)};
 vm.runInNewContext(source,global);global.module.exports.installStatusDirectEdit();
 const dispatch=(k,opts={},target=bar)=>target.handlers[k]?.({target,button:0,isPrimary:true,clientX:1,clientY:2,pointerId:1,pointerType:'mouse',preventDefault(){},stopPropagation(){},stopImmediatePropagation(){},...opts});
 return {bar,rows,edits,dispatch,hold:()=>{dispatch('pointerdown');for(const f of [...timers])f();listeners.pointerup?.({pointerId:1});},menu:()=>menu,sort:()=>sort};
}
for(const kind of ['desktop','web']){
 const x=setup(kind);x.hold();assert.equal(x.bar.dataset.statusEditing,kind==='web'?'true':undefined);
 if(kind==='desktop')assert.equal(x.bar.children.length,0);
 x.dispatch('contextmenu',{button:2});assert(x.menu());assert.equal(x.bar.dataset.statusEditing,undefined);assert.equal(x.sort().axis,'y');
 const b=x.menu().children[1];assert.equal(b.attrs['aria-checked'],'false');x.dispatch('click',{target:b},x.menu());assert.equal(x.rows[1].visible,true);
 x.sort().onMove({ids:['p/b'],targetId:'p/a',after:false});assert.equal(x.edits.at(-1).kind,'move');
 x.dispatch('keydown',{key:'ContextMenu'});assert(x.menu());x.dispatch('keydown',{key:'F10',shiftKey:true});assert(x.menu());
 x.dispatch('contextmenu',{pointerType:'touch'});assert.equal(x.bar.dataset.statusEditing,kind==='web'?'true':undefined);assert.equal(Boolean(x.menu()),kind==='desktop');
}
assert.equal(Object.keys(setup('mobile').bar.handlers).length,0);
console.log('Desktop/Web/Mobile entry-policy regression PASS');
