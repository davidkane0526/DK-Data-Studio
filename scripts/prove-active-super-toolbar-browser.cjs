'use strict';
// Unpublished actual Chromium CSS geometry proof. All controls are inert
// synthetic Core contributions; no project, instrument or product is loaded.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const base='072dfc237fa132256f3e565c316824309962ffaa';
const runtimePath='src/core/plugins/kernel/modules/shell/context-toolbar.js';
const oldRuntime=execFileSync('git',['show',base+':'+runtimePath],{cwd:root,encoding:'utf8'});
const sourceMap={
  'kernel/context':read('src/core/plugins/kernel/modules/context.js'),
  'ui/foundation/shortcuts':read('src/core/ui/modules/foundation/shortcuts.js'),
  'ui/style-ownership-gate':read('src/core/ui/style-ownership-gate.js'),
  'ui/interaction/transient-registry':read('src/core/ui/modules/interaction/transient-registry.js'),
  'ui/interaction/context-actions':read('src/core/ui/modules/interaction/context-actions.js')
};
const index=read('src/index.html'),start=index.indexOf('<header class="topbar '),end=index.indexOf('</header>',start);
assert(start>=0&&end>start,'Exact Core topbar markup unavailable');
const mark=fs.readFileSync(path.join(root,'assets/dkds-mark.svg')).toString('base64');
const header=index.slice(start,end+9).replace('../assets/dkds-mark.svg','data:image/svg+xml;base64,'+mark);
const html='<!doctype html><html data-dkds-host="desktop" data-dkds-theme="light"><head><meta charset="utf-8"><style>'+
  read('src/core.css')+'</style></head><body class="dkds-modern-ui"><div id="app">'+header+'</div></body></html>';
async function setup(browser,source,width){
 const page=await browser.newPage({viewport:{width,height:768}});
 await page.route('**/*',route=>route.abort());
 await page.setContent(html);
 await page.addScriptTag({content:read('src/core/contracts/style-ownership-semantics.js')});
 await page.addScriptTag({content:read('src/core/theme/style-ownership-gate-runtime.js')});
 await page.evaluate(sources=>{
   const cache={};
   function load(id,parent=''){
     if(id.startsWith('.')){const parts=parent.split('/');parts.pop();for(const part of id.split('/')){if(part==='..')parts.pop();else if(part&&part!=='.')parts.push(part);}id=parts.join('/');}
     if(cache[id])return cache[id].exports;
     if(!Object.hasOwn(sources,id))throw Error('Missing exact fixture module '+id);
     const m=cache[id]={exports:{}};new Function('module','exports','require',sources[id])(m,m.exports,name=>load(name,id));return m.exports;
   }
   const {state}=load('kernel/context'),toolbar=load('kernel/shell/context-toolbar');
   window.DKDSUI={ContextMenu:load('ui/interaction/context-actions').ContextMenu};
   const primary=document.getElementById('primaryActivityBar'),commands=document.getElementById('pluginToolbarAnalysis'),
     overflow=document.getElementById('contextOverflowMenu'),more=document.getElementById('contextOverflowBtn'),
     row=document.querySelector('.context-commandbar'),cluster=document.querySelector('.primary-activity-cluster');
   document.querySelector('.topbar-primary').dataset.dkdsTauriChrome='true';
   document.getElementById('windowCommandbar').classList.remove('hidden');
   document.querySelector('.activity-switcher').classList.add('shell-secondary-empty');
   state.superPluginId='fixture.active';state.activeActivityId='active-workspace';state.host={isAuxiliaryWindow:false};
   let invoked='',count=0;
   const labels=['Current Workbench','Pinned Analysis','Scientific analysis','Data processing','Curve fitting','Time series workbench',
     'Model studio','Signal analysis','Statistics workspace','Image analysis','Spectrum tools'];
   function inert(kind,id,label,attrs,classes=''){
     const button=document.createElement('button');button.type='button';button.id=id;button.className=kind+' '+classes;
     Object.assign(button.dataset,attrs);button.setAttribute('aria-label',label);
     if(kind==='activity-tab'){const span=document.createElement('span');span.className='activity-label';span.textContent=label;button.append(span);}
     else button.textContent=label;
     button.onclick=()=>{invoked=id;count++;};return button;
   }
   labels.forEach((label,i)=>primary.append(inert('activity-tab','tab-'+i,label,{
      activityId:i===0?'active-workspace':'workspace-'+i,pluginId:i===0?'fixture.active':'fixture.workspace-'+i,
      activityOrder:String(i+1),activityRole:'top',...(i===1?{interfacePinned:'1'}:{})
   },'top-workspace-tab top-level-activity-tab'+(i===0?' super-workspace-tab active':''))));
   const labels2=['Open','Inspect','Parameters','Options','Global'];
   labels2.forEach((label,i)=>commands.append(inert('plugin-toolbar-btn','command-'+i,label,{
     pluginId:i<4?'fixture.active':'fixture.global',pluginActivity:i<4?'active-workspace':'',
     pluginPriority:i<4?'100':'200',pluginOrder:String(8+i),pluginSection:i<4?'active':'global',
     dkdsComponentIdentity:'toolbarAction',dkdsComponentIdentityOwner:'core-component',dkdsComponentVariant:'quiet'
   },'toolbar-btn')));
   more.addEventListener('click',()=>toolbar.openContextOverflowPopup(more,overflow));
   let tracking=false,reads=null;
   const rect=Element.prototype.getBoundingClientRect,style=window.getComputedStyle;
   Element.prototype.getBoundingClientRect=function(...args){if(tracking){reads.rect++;if(this.classList.contains('activity-tab'))reads.tabRect++;}return rect.apply(this,args);};
   window.getComputedStyle=function(el,...args){if(tracking){reads.style++;if(el.classList.contains('activity-tab'))reads.tabStyle++;}return style.call(window,el,...args);};
   for(const key of ['clientWidth','scrollWidth']){
     const descriptor=Object.getOwnPropertyDescriptor(Element.prototype,key);
     if(descriptor?.get&&descriptor.configurable)Object.defineProperty(Element.prototype,key,{...descriptor,get(){if(tracking)reads.lanes++;return descriptor.get.call(this);}});
   }
   function contains(box,el){const a=box.getBoundingClientRect(),b=el.getBoundingClientRect();return b.width>0&&b.left>=a.left-1&&b.right<=a.right+1&&b.left>=-1&&b.right<=innerWidth+1;}
   function snapshot(){
     const tabs=[...primary.children],direct=[...commands.children].filter(b=>!b.classList.contains('plugin-activity-hidden')),
       stored=[...overflow.children],trigger=!more.classList.contains('hidden');
     return {width:innerWidth,cluster:Math.round(cluster.clientWidth),primary:Math.round(primary.clientWidth),context:Math.round(row.clientWidth),
       tabs:tabs.map(b=>b.id),direct:direct.map(b=>b.id),stored:stored.map(b=>b.id),trigger,
       allFit:tabs.every(b=>contains(primary,b))&&direct.every(b=>contains(commands,b)&&contains(row,b))&&(!trigger||contains(row,more)),
       primaryFits:primary.scrollWidth<=primary.clientWidth+1,hiddenStorage:overflow.classList.contains('hidden'),
       allReachable:new Set([...tabs,...direct,...stored].map(b=>b.id)).size===16,reads:{...reads},invoked,count};
   }
   window.fixture={
    reflow(){reads={rect:0,style:0,tabRect:0,tabStyle:0,lanes:0};tracking=true;try{toolbar.reflowContextToolbar();}finally{tracking=false;}return snapshot();},
    snapshot,fold(on){const b=document.getElementById('command-0');if(on)b.dataset.interfaceMore='1';else delete b.dataset.interfaceMore;},
    pin(on){const b=document.getElementById('command-4');if(on){b.dataset.interfacePinned='1';b.dataset.pluginPriority='100000';}else{delete b.dataset.interfacePinned;b.dataset.pluginPriority='200';}}
   };
 },{...sourceMap,'kernel/shell/context-toolbar':source});
 await page.evaluate(()=>document.fonts.ready);
 return page;
}
const reflow=page=>page.evaluate(()=>window.fixture.reflow());
async function resize(page,width){await page.setViewportSize({width,height:768});return reflow(page);}
function geometry(row){
 assert(row.allFit&&row.primaryFits&&row.hiddenStorage&&row.allReachable,'Visible lane clipping, duplicate or missing item: '+JSON.stringify(row));
 assert.equal(row.reads.tabRect,0);assert.equal(row.reads.tabStyle,0);
}
async function moreReachable(page,snapshot){
 if(!snapshot.stored.length)return;
 await page.locator('#contextOverflowBtn').click();
 const menu=page.locator('.dkds-context-menu[data-owner="core.shell"]');
 await menu.waitFor({state:'visible'});
 const menuIds=await menu.locator('button[data-value]').evaluateAll(rows=>rows.map(row=>row.dataset.value));
 assert.deepEqual(menuIds,snapshot.stored);
 const first=menu.locator('button[data-value]').first();
 await first.click();
 await menu.waitFor({state:'detached'});
 assert.equal((await page.evaluate(()=>window.fixture.snapshot())).invoked,snapshot.stored[0]);
}
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const oldPage=await setup(browser,oldRuntime,1400),newPage=await setup(browser,read(runtimePath),1400);
  try{
   for(const width of [1400,1200]){
    const old=await resize(oldPage,width),next=await resize(newPage,width);assert(old.allReachable);geometry(next);
    console.log(JSON.stringify({stage:'paired-real-layout',width,old,next}));
    assert(next.direct.includes('command-0')&&next.direct.includes('command-1'),'Active priority pair not visible at '+width);
    assert(next.tabs.includes('tab-0')&&next.tabs.includes('tab-1'),'Active or pinned tab unnecessarily hidden');
    assert(next.direct.filter(id=>['command-0','command-1'].includes(id)).length>old.direct.filter(id=>['command-0','command-1'].includes(id)).length,'No direct priority improvement');
    assert(next.reads.rect<=old.reads.rect+1&&next.reads.style<=old.reads.style+1,'Unexpected additional per-control geometry measurement');
    await moreReachable(newPage,next);
   }
   const compact=await resize(newPage,820);geometry(compact);console.log(JSON.stringify({stage:'compact-fallback',compact}));await moreReachable(newPage,compact);
   await newPage.evaluate(()=>window.fixture.fold(true));
   const folded=await resize(newPage,1400);geometry(folded);assert(folded.stored.includes('command-0')&&!folded.direct.includes('command-0'));
   assert(folded.direct.includes('command-1')&&folded.direct.includes('command-2'));
   await newPage.evaluate(()=>{window.fixture.fold(false);window.fixture.pin(true);});
   const pinned=await resize(newPage,1400);geometry(pinned);assert(pinned.direct.includes('command-4'));assert(pinned.tabs.includes('tab-1'));
   await newPage.evaluate(()=>window.fixture.pin(false));
   const wide=await resize(newPage,2200);geometry(wide);assert.equal(wide.stored.length,0);assert.equal(wide.direct.length,5);assert.equal(wide.tabs.length,11);
   console.log(JSON.stringify({stage:'preferences-and-recovery',folded,pinned,wide}));
   console.log('PASS actual Chromium Core SUPER command reserve, whole tabs, More click dispatch, widths and geometry reads');
  }finally{await oldPage.close();await newPage.close();}
 }finally{await browser.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
