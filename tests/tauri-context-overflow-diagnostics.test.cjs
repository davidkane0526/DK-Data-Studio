'use strict';
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const test=require('node:test');
const assert=require('node:assert/strict');
const source=readFileSync(join(__dirname,'../src/diagnostics/automation-visual-cases.js'),'utf8');

function fixture({active=true,primary=true,direct=false,stored=!direct,alreadyOpen=false,core=true,entry=true,disabled=false}={}){
  const el=(visible=true)=>({shown:visible,dataset:{},getBoundingClientRect(){return {width:this.shown?80:0,height:this.shown?32:0};}});
  const button=el(direct),item=el(false),unrelated=el(true),trigger=el();
  button.dataset.dkdsContextOverflowActivity=stored?'1':'';
  item.dataset.value='transfer-vth-lab';item.disabled=disabled;
  unrelated.dataset.value='another-activity';
  let open=alreadyOpen,toggles=0;
  const sync=()=>{item.shown=open&&entry;button.shown=direct||stored&&open&&!core;};sync();
  trigger.getAttribute=name=>name==='aria-expanded'?String(open):null;
  trigger.click=()=>{open=!open;toggles++;sync();};
  const window={DKDSPlugins:{manager:{get:()=>({active})},activities:{list:()=>[{id:'transfer-vth-lab',primary}]}},DKDSUI:core?{ContextMenu:function(){}}:{}};
  const document={
    getElementById:id=>id==='contextOverflowBtn'?trigger:null,
    querySelectorAll:selector=>selector.startsWith('#primaryActivityBar > ')?direct?[button]:[]:
      selector.startsWith('#contextOverflowMenu > ')?stored?[button]:[]:
      selector.startsWith('.dkds-context-menu[data-owner="core.shell"][role="menu"] ')?[item,unrelated]:[]
  };
  runInNewContext(source,{window,document,getComputedStyle:()=>({display:'block',visibility:'visible'})});
  return {run:window.DKDSAutomationVisualCases.transferVthNavigationSmoke,toggles:()=>toggles,open:()=>open,trigger};
}

test('validates a primary button directly without toggling menus',()=>{
  const f=fixture({direct:true});assert.equal(f.run(),true);assert.equal(f.toggles(),0);
  assert.equal(fixture({active:false}).run(),false);
  assert.throws(()=>fixture({primary:false}).run(),/remain primary/);
  assert.throws(()=>fixture({direct:true,stored:true}).run(),/exactly one primary/);
});

test('opens and closes the actual overflow, preserving its initial open state',()=>{
  const f=fixture();assert.equal(f.run(),true);assert.equal(f.open(),false);assert.equal(f.toggles(),2);
  const open=fixture({alreadyOpen:true});assert.equal(open.run(),true);assert.equal(open.open(),true);assert.equal(open.toggles(),0);
  const fallback=fixture({core:false});assert.equal(fallback.run(),true);assert.equal(fallback.toggles(),2);
});

test('rejects missing, disabled or inaccessible overflow; closes a failed probe',()=>{
  for(const options of [{entry:false},{disabled:true}]){
    const f=fixture(options);assert.throws(f.run,/usable item/);assert.equal(f.open(),false);
  }
  const f=fixture();f.trigger.shown=false;assert.throws(f.run,/trigger is hidden/);assert.equal(f.toggles(),0);
  assert.throws(()=>fixture({stored:false}).run(),/exactly one primary/);
});
