'use strict';
// A select inside a popover draws its option list in the page body. Picking an
// option with the mouse, or closing the list with Escape, must keep the popover.
const assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'..');
process.env.NODE_PATH=[path.join(root,'src/core'),process.env.NODE_PATH||''].filter(Boolean).join(path.delimiter);
require('node:module').Module._initPaths();
const listeners=new Map();
const element=tag=>({tagName:tag.toUpperCase(),nodeType:1,dataset:{},className:'',children:[],removed:false,
  classList:{add(){}},setAttribute(){},addEventListener(){},querySelector:()=>null,
  appendChild(child){this.children.push(child);return child;},append(...rows){this.children.push(...rows);},
  contains(node){return this===node||this.children.includes(node);},remove(){this.removed=true;},
  closest:()=>null,offsetWidth:0,offsetHeight:0});
global.window=global;
global.document={createElement:element,body:element('body'),
  addEventListener:(name,cb)=>listeners.set(name,cb),removeEventListener:(name,cb)=>{if(listeners.get(name)===cb)listeners.delete(name);}};
global.addEventListener=()=>{};global.removeEventListener=()=>{};
global.DKDSStyleGate={KINDS:{RUNTIME_INLINE:'runtime',CONFIG_TOKEN:'token'},set(){},remove(){},setToken(){},snapshot:()=>({})};
const {FoundationUnitRuntime}=require('../src/core/ui/modules/composition/unit-template-foundation.js');
async function open(){
  const runtime=Object.create(FoundationUnitRuntime.prototype);
  runtime.scope={track(){}};runtime.createHeader=host=>({element:host.appendChild(element('header'))});
  let closed=0;
  const popover=runtime.createPopover(null,{title:'T',onClose:()=>closed++});
  await Promise.resolve();
  return {popover,closed:()=>closed};
}
const option={closest:selector=>selector==='[data-owner="core-select-popup"]'?{}:null},outside=element('div');
const escape=target=>({key:'Escape',target,stopPropagation(){}});
(async()=>{
  const first=await open();
  listeners.get('pointerdown')({target:option});
  listeners.get('keydown')(escape(option));
  assert.equal(first.closed(),0,'the select list belongs to the popover');
  listeners.get('pointerdown')({target:first.popover.body});
  assert.equal(first.closed(),0);
  listeners.get('pointerdown')({target:outside});
  assert.equal(first.closed(),1,'a real outside press still closes it');
  const second=await open();
  listeners.get('keydown')(escape(outside));
  assert.equal(second.closed(),1,'Escape still closes it');
  console.log('ok popover keeps open for its own select list');
})().catch(error=>{console.error(error);process.exitCode=1;});
