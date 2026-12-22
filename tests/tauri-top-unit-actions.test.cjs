'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {connectDirectAction}=require('../src/core/ui/modules/composition/unit-direct-action-route');
const source=fs.readFileSync(path.join(__dirname,'../src/core/host/ai-window-actions.js'),'utf8');
const plain=x=>JSON.parse(JSON.stringify(x)),flush=()=>new Promise(setImmediate);
const exact={actionId:'data-center.selection.multi',itemId:'enable',controlRef:'c1'};
function environment({allowed=true,electron=false,child=true}={}){
 const win=new EventTarget(),doc=new EventTarget(),clocks=new Map();
 let focused=true,count=1,ref='c1',x=12,hitWidth=20,called=0,scopeGen=1,counter=0,observer=null;
 const scope={project:'p',tab:'t',owner:'builtin.data-center',activity:'data-center'};
 let arrived=true;
 let node={id:'dcMultiSelectBtn'};
 win.DKDSAiPresence={run:async (id,args,background,work,source,preflight,mount,target,options)=>{
  assert.equal(id,'ui.action.invoke');assert.equal(background,false);assert.equal(options.requireArrival,true);
  assert.equal(target().press,false);
  return arrived?work():{ok:false,code:'WINDOW_ACTION_ARRIVAL_REQUIRED'};
 }};
 Object.assign(doc,{visibilityState:'visible',hasFocus:()=>focused,querySelectorAll:()=>Array.from({length:count},()=>node)});
 win.DKDSAIControls={find:(attrs,ids,check)=>ids[0]===node.id&&check(node)?{node,point:{x,y:5},bounds:{x:2,y:2,width:hitWidth,height:9}}:null,
   identity:()=>({ref})};
 class Observer{
   constructor(){observer=this;this.pending=[];}
   observe(){}
   disconnect(){this.pending=[];}
   takeRecords(){return this.pending.splice(0);}
 }
 vm.runInNewContext(source,{window:win,document:doc,MutationObserver:Observer,
   setTimeout:(fn,ms)=>{assert.equal(ms,4200);clocks.set(++counter,fn);return counter;},
   clearTimeout:id=>clocks.delete(id)});
 // The real host adapter is loaded after defining DKDSAIWindowActions.
 win.DKDSTauriActivityHost={child,observationEligible:Promise.resolve(allowed)};
 if(electron)win.electronAPI={aiControlWindows:{}};
 const api=win.DKDSAIWindowActions;
 const entry={id:'dcMultiSelectBtn',activity:'data-center',owner:'builtin.data-center',items:[{id:'enable'}],
   invoke:item=>{assert.equal(item,'enable');called++;return true;}};
 return {api,scope,noArrival:()=>{arrived=false;},calls:()=>called,clocks,entry,
   bind:(patch={})=>api.bindNativeTop(node,{...entry,...patch}),
   seal:(patch={})=>{const captured=scopeGen;return api.prepareNativeTop({...exact,...patch},()=>scope,()=>captured===scopeGen);},
   focus:value=>{focused=value;win.dispatchEvent(new Event(value?'focus':'blur'));},
   retire:()=>win.dispatchEvent(new Event('pagehide')),
   remount:()=>{scopeGen++;},clone:()=>{node={...node};},reference:value=>{ref=value;},
   duplicate:()=>{count=2;},change:()=>observer.pending.push({attributeName:'aria-pressed'}),
   move:(next,width=20)=>{x=next;hitWidth=width;},listed:()=>api.describe(node)};
}
test('only the exact bundled native Unit is registered, and ordinary inspect does not advertise it',async()=>{
 for(const opts of [{child:false},{electron:true}]){
   const f=environment(opts);assert.equal(f.bind(),false);await flush();assert.equal(f.seal(),null);
 }
 const rejected=environment({allowed:false});
 assert.equal(rejected.bind(),true);await flush();assert.equal(rejected.seal(),null);
 const f=environment();
 for(const patch of [{owner:'other'},{activity:'ter'},{id:'dcApplyFormula'},{items:[{id:'toggle'}]}]){
   assert.equal(f.bind(patch),false);
 }
 assert.equal(f.bind(),true);assert.equal(f.seal(),null);
 await flush();
 assert.equal(f.listed(),null);
 for(const patch of [{x:17},{windowId:'foreign'},{actionId:'data-center.formula.derive'},{controlRef:'c2'},{itemId:'toggle'}]){
   assert.equal(f.seal(patch),null);
 }
 const seal=f.seal();
 assert.equal(seal.target().press,false);
 assert.equal(f.calls(),0);
 assert.deepEqual(plain((await seal.present(async()=>true))),{ok:true,result:{enabled:true}});
 assert.equal((await seal.present(async()=>true)).ok,false);assert.equal(f.calls(),1);assert.equal(f.clocks.size,0);
});
test('focus, remount, disconnection, changed control, duplicate and deadline invalidate one use',async()=>{
 const denied=[
   f=>{f.focus(false);f.focus(true);},
   f=>{f.remount();f.remount();},
   f=>{f.scope.tab='sibling';},
   f=>{f.scope.owner='other';},
   f=>{f.clone();f.bind();},
   f=>{f.reference('c17');},
   f=>{f.duplicate();},
   f=>{f.change();},
   f=>{f.retire();},
   f=>{[...f.clocks.values()][0]();}
 ];
 for(const invalidate of denied){
   const f=environment();assert.equal(f.bind(),true);await flush();
   const seal=f.seal();assert.ok(seal);
   invalidate(f);
   assert.equal((await seal.present(async()=>true)).code,'WINDOW_ACTION_TARGET_CHANGED');
   assert.equal((await seal.present(async()=>true)).ok,false);
   assert.equal(f.calls(),0);
 }
});
test('manual and semantic routes declare the same Data Center presentation callback, not a data command',()=>{
 const root=path.join(__dirname,'..');
 const read=file=>fs.readFileSync(path.join(root,file),'utf8');
 const unit=read('src/plugins/data-center/unit-presentation.js');
 const runtime=read('src/plugins/data-center/feature-runtime.js');
 assert.ok(unit.includes('windowAutomation:{effect:\'presentation\',nativeTop:true,items:[{id:\'enable\''));
 assert.match(unit,/itemId==='enable'&&handlers\.multiSelect\?\.\(true\)\s*:\s*handlers\.multiSelect\?\.\(\)/);
 assert.match(runtime,/multiSelect:setMultiSelectPresentation/);
 const handler=runtime.split('function setMultiSelectPresentation(next=!multiSelectMode){')[1].split("dom.on($('#dcSelectAllBtn')")[0];
 assert.match(handler,/if\(next===multiSelectMode\)return true/);
 assert.doesNotMatch(handler,/artifacts\.(?:upsert|remove|replace)|commands\.run|selectionRuntime/);
});

test('live Unit route shares the handler, never registers native save/copy and preserves Electron',()=>{
 const button=new EventTarget(),routed=[],calls=[];
 const invoke=args=>{calls.push(args);return args.itemId==='enable';};
 const renderer={DKDSAIWindowActions:{bindNativeTop:(node,route)=>routed.push(['top',node,route]),
  bind:(node,route)=>routed.push(['electron',node,route])}};
 const opts={activity:'data-center',onInvoke:invoke,windowAutomation:{effect:'presentation',nativeTop:true,items:[{id:'enable'}]}};
 connectDirectAction(button,'dcMultiSelectBtn','builtin.data-center',opts,renderer);
 const click=new Event('click');
 button.dispatchEvent(click);
 assert.equal(calls[0].event,click);
 assert.equal(calls[0].button,button);
 assert.equal(routed[0][0],'top');
 assert.equal(routed[0][2].invoke('enable'),true);
 assert.equal(calls[1].source,'window-semantic-action');
 assert.equal(calls[1].event,undefined);
 assert.equal(calls[1].action,opts);
 for(const field of ['nativeCopy','nativeSave']){
  connectDirectAction(new EventTarget(),'untouched','builtin.data-center',{...opts,[field]:true},renderer);
 }
 assert.equal(routed.length,1);
 connectDirectAction(new EventTarget(),'old','builtin.data-center',{...opts,windowAutomation:{effect:'presentation'}},renderer);
 assert.equal(routed[1][0],'electron');
});

test('same mounted Unit cannot rebind its callback; next fresh action still uses the original',async()=>{
 const f=environment();assert.equal(f.bind(),true);await flush();
 const sealed=f.seal();assert.ok(sealed);
 assert.equal(f.bind({invoke:()=>assert.fail('replacement invoked')}),false);
 assert.equal((await sealed.present(async()=>true)).ok,true);
 assert.equal((await f.seal().present(async()=>true)).ok,true);
 assert.equal(f.calls(),2);
});

test('commit independently remeasures hit point and bounds after presentation',async()=>{
 for(const {move,preflight} of [
   {move:[13,20],preflight:false},
   {move:[12,22],preflight:false},
   {move:[13,20],preflight:true}
 ]){
   const f=environment();assert.equal(f.bind(),true);await flush();
   const sealed=f.seal();assert.ok(sealed.target());
   f.move(...move);
   if(preflight){
     assert.equal(sealed.target(),null);
     f.move(12); // A measured drift remains invalid even if layout snaps back.
   }
   assert.equal((await sealed.present(async()=>true)).code,'WINDOW_ACTION_TARGET_CHANGED');
   assert.equal(f.calls(),0);
 }
});

test('failed arrival sends no prepared ACK or commit, and a hit change after native release refuses the same seal',async()=>{
 const unlit=environment();unlit.bind();await flush();unlit.noArrival();
 const refused=await unlit.seal().present(()=>assert.fail('prepared ACK without local arrival'));
 assert.equal(refused.code,'WINDOW_ACTION_ARRIVAL_REQUIRED');
 assert.equal(unlit.calls(),0);
 const f=environment();f.bind();await flush();
 const seal=f.seal();
 const denied=await seal.present(async()=>{assert.equal(f.calls(),0);f.focus(false);return true;});
 assert.equal(denied.ok,false);
 assert.equal(f.calls(),0);
});
