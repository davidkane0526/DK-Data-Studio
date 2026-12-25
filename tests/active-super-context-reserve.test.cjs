'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {state}=require('../src/core/plugins/kernel/modules/context');
const {reflowContextToolbar,contextOverflowItems}=require('../src/core/plugins/kernel/modules/shell/context-toolbar');

function fixture({width=650,superOwner=true,folded=false,pinnedContext=false,auxiliary=false}={}){
 let clusterWidth=width,closed=0;
 const reads={rect:0,style:0,tabRect:0,tabStyle:0,layout:0};
 class Element{
  constructor(kind=''){this.kind=kind;this.children=[];this.parentNode=null;this.dataset={};this.width=0;this.textContent='';this.id='';this.attrs={};const names=new Set(kind?[kind]:[]);
   this.classList={contains:x=>names.has(x),add:x=>names.add(x),remove:x=>names.delete(x),toggle:(x,v)=>v?names.add(x):names.delete(x)};}
  appendChild(node){if(node.parentNode)node.parentNode.children=node.parentNode.children.filter(x=>x!==node);node.parentNode=this;this.children.push(node);return node;}
  querySelectorAll(selector){assert(selector.startsWith(':scope > '));return this.children.filter(node=>node.matches(selector.slice(9)));}
  matches(selector){if(selector.includes(','))return selector.split(',').some(x=>this.matches(x.trim()));
   if(selector.startsWith('.activity-tab'))return this.kind==='activity-tab'&&(!selector.includes('[data-')||this.dataset.dkdsContextOverflowActivity==='1');
   return this.kind===selector.replace(/^\./,'');}
  setAttribute(k,v){this.attrs[k]=String(v);}getAttribute(k){return this.attrs[k]||null;}
  getBoundingClientRect(){reads.rect++;if(this.kind==='activity-tab')reads.tabRect++;return {width:this.width};}
  get clientWidth(){reads.layout++;return this._clientWidth?.()??this.width;}
  get scrollWidth(){reads.layout++;return this._scrollWidth?.()??this.width;}
 }
 const toolbar=new Element(),overflow=new Element(),trigger=new Element(),row=new Element(),primary=new Element();
 trigger.width=55;overflow.classList.add('hidden');trigger.classList.add('hidden');
 const make=(kind,id,w,data,classes=[])=>{const e=new Element(kind);e.id=id;e.width=w;e.textContent=id;e.dataset={...data};
  for(const c of classes)e.classList.add(c);return e;};
 const own='fixture.active-workbench',activity='active-workbench';
 const tabs=Array.from({length:7},(_,i)=>make('activity-tab','tab-'+i,i===0?100:94,
   {activityId:i===0?activity:'inactive-'+i,pluginId:i===0?own:'fixture.tab-'+i,activityOrder:String(i+1),...(i===1?{interfacePinned:'1'}:{})},
   i===0?['active','super-workspace-tab']:[]));
 tabs.forEach(b=>primary.appendChild(b));
 const actions=[
  make('plugin-toolbar-btn','first',71,{pluginId:own,pluginActivity:activity,pluginPriority:'100',pluginOrder:'8',...(folded?{interfaceMore:'1'}:{})}),
  make('plugin-toolbar-btn','second',65,{pluginId:own,pluginActivity:activity,pluginPriority:'100',pluginOrder:'9'}),
  make('plugin-toolbar-btn','third',74,{pluginId:own,pluginActivity:activity,pluginPriority:'100',pluginOrder:'10'}),
  make('plugin-toolbar-btn','fourth',79,{pluginId:own,pluginActivity:activity,pluginPriority:'100',pluginOrder:'11'}),
  make('plugin-toolbar-btn','global',64,{pluginId:'fixture.other',pluginActivity:'',pluginPriority:pinnedContext?'100000':'200',pluginOrder:'12',...(pinnedContext?{interfacePinned:'1'}:{})}),
  make('plugin-toolbar-btn','other-activity',66,{pluginId:own,pluginActivity:'inactive',pluginPriority:'999',pluginOrder:'13'},['plugin-activity-hidden'])
 ];
 actions.forEach(b=>toolbar.appendChild(b));
 const gap=4,padding=9,rowGap=4,clusterGap=8;
 const widthOf=(items,g)=>items.reduce((n,b)=>n+b.width,0)+Math.max(0,items.length-1)*g;
 const visibleContext=()=>toolbar.children.filter(b=>!b.classList.contains('plugin-activity-hidden'));
 const primaryNatural=()=>widthOf(primary.children,gap);
 const contextNatural=()=>padding+widthOf(visibleContext(),gap)+(trigger.classList.contains('hidden')?0:trigger.width+rowGap);
 const allocate=()=>{
  const room=Math.max(0,clusterWidth-clusterGap),p=primaryNatural(),c=contextNatural();
  if(!p)return [0,room];if(p+c<=room)return [p,room-p];
  // Same flex-shrink relationship as content-sized primary and growing
  // context lanes; the browser proof separately exercises exact CSS.
  const primaryWidth=Math.floor(room*p/(p+c));return [primaryWidth,room-primaryWidth];
 };
 primary._clientWidth=()=>allocate()[0];primary._scrollWidth=primaryNatural;row._clientWidth=()=>allocate()[1];
 const map=new Map([['#pluginToolbarAnalysis',toolbar],['#contextOverflowMenu',overflow],['#contextOverflowBtn',trigger],['.context-commandbar',row],['#primaryActivityBar',primary]]);
 const previous={document:global.document,getComputedStyle:global.getComputedStyle,super:state.superPluginId,activity:state.activeActivityId,host:state.host,popup:state.contextOverflowPopup};
 global.document={querySelector:x=>map.get(x)||null};
 global.getComputedStyle=e=>{reads.style++;if(e.kind==='activity-tab')reads.tabStyle++;return {paddingLeft:e===row?String(padding):'0',paddingRight:'0',columnGap:e===row?String(rowGap):e===toolbar?String(gap):'0',gap:'0',marginLeft:'0',marginRight:'0'};};
 state.superPluginId=superOwner?own:'fixture.other';state.activeActivityId=activity;state.host={isAuxiliaryWindow:auxiliary};state.contextOverflowPopup=null;
 const fit=()=>{
  assert(primary.scrollWidth<=primary.clientWidth+1,'primary lane clipped');
  const used=widthOf(visibleContext(),gap),limit=Math.max(0,row.clientWidth-padding-(trigger.classList.contains('hidden')?0:trigger.width+rowGap));
  assert(used<=limit,'context lane clipped');
  const visible=new Set([...primary.children,...toolbar.children,...overflow.children]);assert.equal(visible.size,tabs.length+actions.length);
  assert.equal(primary.children.length+toolbar.children.length+overflow.children.length,visible.size,'button duplicated');
  assert.equal(trigger.classList.contains('hidden'),overflow.children.length===0);
  assert.equal(overflow.classList.contains('hidden'),true);
  const menu=contextOverflowItems(overflow).filter(item=>item.type!=='separator');
  assert.equal(menu.length,overflow.children.filter(b=>!b.classList.contains('plugin-activity-hidden')).length);
 };
 return {toolbar,primary,overflow,trigger,actions,tabs,reads,fit,run(){reflowContextToolbar();fit();},width(v){clusterWidth=v;},
  openPopup(){state.contextOverflowPopup={element:{},dispose(){closed++;}};},closed:()=>closed,restore(){global.document=previous.document;global.getComputedStyle=previous.getComputedStyle;
   state.superPluginId=previous.super;state.activeActivityId=previous.activity;state.host=previous.host;state.contextOverflowPopup=previous.popup;}};
}
const ids=el=>el.children.map(b=>b.id);
test('active SUPER retains a bounded priority reserve before inactive unpinned tabs; no per-tab geometry reads',()=>{
 const f=fixture();
 try{
  f.run();assert(ids(f.toolbar).includes('first'));assert(ids(f.toolbar).includes('second'));
  assert(ids(f.primary).includes('tab-0'));assert(ids(f.primary).includes('tab-1'));
  assert(f.overflow.children.some(b=>b.dataset.dkdsContextOverflowActivity==='1'));
  assert(!ids(f.toolbar).includes('global'),'unowned high priority does not consume the active owner reserve');
  assert.equal(f.reads.tabRect,0);assert.equal(f.reads.tabStyle,0);
  assert.equal(f.reads.rect,6,'five visible commands plus More measured once');
  assert.equal(f.reads.style,8,'cached command/row styles only');
  f.openPopup();f.run();assert.equal(f.closed(),0,'stable overflow membership must not dismiss popup');
  f.width(1200);const wideBefore=f.reads.layout;f.run();assert(f.reads.layout-wideBefore<=7,'No-pressure lane checks plus independent fit assertions remain bounded');assert.equal(f.closed(),1);assert.equal(f.primary.children.length,7);
  assert.equal(f.overflow.children.length,0,'wide recovery restores all automatically overflowed controls');
 }finally{f.restore();}
});
test('explicit More, pinned context/primary, inactive owner, detached activity and narrow fallback',()=>{
 for(const options of [{folded:true},{pinnedContext:true},{superOwner:false},{auxiliary:true}]){
  const f=fixture(options);try{
   f.run();
   if(options.folded){assert(ids(f.overflow).includes('first'));assert(ids(f.toolbar).includes('second'));assert(ids(f.toolbar).includes('third'));}
   else if(options.pinnedContext){assert(ids(f.toolbar).includes('global'));assert(ids(f.primary).includes('tab-1'));}
   else assert(!ids(f.toolbar).includes('first')&&!ids(f.toolbar).includes('second'),'no reserve for mismatched or detached owner');
   f.width(245);f.run();assert(ids(f.primary).includes('tab-0'),'retain active when physically possible');
   f.width(115);f.run();assert(f.overflow.children.some(b=>b.id==='tab-0'),'unfit active remains reachable');
   f.width(1200);f.run();assert.equal(f.primary.children.length,7);
   if(options.folded)assert(ids(f.overflow).includes('first'),'user-folded stays folded after resize');
   else assert.equal(f.overflow.children.length,0);
  }finally{f.restore();}
 }
});
