'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const s=fs.readFileSync(path.join(__dirname,'../src/core/host/ai-presence.js'),'utf8');
function fixture(){
 const all=[],events=[];
 class Node extends EventTarget{
  constructor(name){super();this.name=name;this.dataset={};this.isConnected=true;this.hidden=false;this.style={};all.push(this);}
  append(){} appendChild(){} setAttribute(){} getContext(){return {};}
  getBoundingClientRect(){return {width:800,height:600};}
 }
 const node=new Node('target'),window=new EventTarget(),document=new EventTarget();
 const hit={node,point:{x:10,y:10},press:false};
 Object.assign(document,{body:new Node('body'),createElement:n=>new Node(n),visibilityState:'visible'});
 Object.assign(window,{DKDSStyleGate:{set:(n,p,v)=>{n.style[p]=v;}},matchMedia:()=>({matches:true}),
  DKDSAIControls:{geometry:()=>hit,identity:()=>({ref:'c1'}),frame:()=>({id:'fixture'})}});
 window.addEventListener('dkds:ai-operation',event=>events.push(event.detail.phase));
 let hiddenByCss=false;
 vm.runInNewContext(s,{window,document,console,CustomEvent,location:{pathname:'/src/plugin-window/index.html'},innerWidth:800,innerHeight:600,
  getComputedStyle:()=>({opacity:'1',visibility:'visible',display:hiddenByCss?'none':'block'}),
  setTimeout:(fn,ms)=>ms===140?setImmediate(fn):null,clearTimeout(){},cancelAnimationFrame(){}});
 const run=(work,resolve=()=>hit,strict=true)=>window.DKDSAiPresence.run('ui.action.invoke',{},false,work,'ai-agent',null,null,resolve,{requireArrival:strict});
 return {run,hit,events,hide:()=>{hiddenByCss=true;},background:()=>{document.visibilityState='hidden';},all};
}
test('strict local presentation executes only after actual runtime overlay arrival and never requests a click',async()=>{
 const f=fixture();let called=0;
 assert.equal((await f.run(()=>{called++;assert.ok(f.events.includes('target'));return {ok:true};})).ok,true);
 assert.equal(called,1);
 const dot=f.all.find(row=>row.className==='dkds-ai-point');
 assert.equal(dot.hidden,false);assert.match(dot.style.transform,/10\.0px/);
 assert.ok(!f.all.some(row=>row.className==='dkds-ai-ripple'));
});
test('overlay CSS hidden, renderer hidden, missing target or changed hit all block strict callback; ordinary mode unchanged',async()=>{
 for(const [apply,resolve] of [[f=>f.hide()],[f=>f.background()],[()=>{},()=>null]]){
  const f=fixture();apply(f);
  const fail=await f.run(()=>assert.fail('hidden or unmatched callback'),resolve);
  assert.equal(fail.code,'WINDOW_ACTION_ARRIVAL_REQUIRED');
 }
 const f=fixture();let count=0;
 const fail=await f.run(()=>assert.fail('switched control callback'),()=>{
  if(++count===1)return f.hit;
  return {...f.hit,node:{}};
 });
 assert.equal(fail.code,'WINDOW_ACTION_ARRIVAL_REQUIRED');
 let legacy=0;
 await f.run(()=>{legacy++;return {ok:true};},()=>null,false);
 assert.equal(legacy,1);
});
