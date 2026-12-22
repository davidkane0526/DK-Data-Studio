'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/core/host/tauri-top-observation.js'),'utf8'),read=()=>({tab:'fixture-tab',project:'fixture-project'});
const fixtureNode={ref:'c1',role:'button',visibility:'visible',state:{disabled:false,pressed:'false'},semantic:{staticControl:'data-center.selection.multi'}};
function main({mode='attested',nativeLease=true}={}){
 const calls=[],win=new EventTarget();let current=true;
 Object.assign(win,{location:{protocol:'http:',hostname:'tauri.localhost',pathname:'/src/index.html',port:'',search:mode==='attested'?'?dkdsNativeOwner=1':'',hash:''},
  __TAURI__:{core:{invoke:async(method,args)=>{
    calls.push({method,args});
    if(method==='activity_controls_inspect')return JSON.parse(JSON.stringify({state:'observed',
      presentationLease:nativeLease?'a'.repeat(32):null,snapshot:{frame:{id:'renderer-tauri-read-only-observation',activity:'data-center'},nodes:[fixtureNode]}}));
    return {ok:true,result:{enabled:method==='activity_presentation_enable'}};
  }}}});
 if(mode==='standard-attested')Object.defineProperty(win,'__DKDSStandardPresentationMount',{value:true});
 win.top=win;vm.runInNewContext(source,{window:win,performance});
 return {api:win.DKDSTauriTopObservation,calls,host:{captureAiWindowScope:()=>()=>current,aiWindowScope:read},retire:()=>{current=false;}};
}
const action={id:'data-center.selection.multi',itemId:'enable',activityId:'data-center',windowId:'renderer-tauri-read-only-observation',controlRef:'c1'};
test('exact registered attested action only; secret never returned and one-use action consumes it',async()=>{
 const t=main(),observed=await t.api.inspect({},t.host);
 assert.ok(!Object.hasOwn(observed,'presentationLease')&&!JSON.stringify(observed).includes('a'.repeat(32)));
 assert.equal(observed.snapshot.nodes[0].invoke.id,action.id);
 assert.equal((await t.api.invoke({...action,itemId:'toggle'},read)).ok,false);
 assert.equal((await t.api.invoke(action,read)).ok,true);
 assert.equal(t.calls[1].method,'activity_presentation_enable');
 assert.equal(t.calls[1].args.witness,'a'.repeat(32));
 assert.equal((await t.api.invoke(action,read)).ok,false);
 assert.equal((await t.api.invoke({...action,itemId:'disable'},read)).ok,false);
 assert.equal(t.calls.length,2);
});
test('standard observation, unnegotiated/native refusals and changed scope never produce or consume a tool grant',async()=>{
 for(const settings of [{mode:'standard'},{nativeLease:false}]){
   const t=main(settings),observed=await t.api.inspect({},t.host);
   assert.equal(observed.snapshot.nodes[0].invoke,undefined);
   if(settings.mode==='standard')assert.equal(t.api.invoke,undefined);
   else assert.equal((await t.api.invoke(action,read)).ok,false);
   assert.equal(t.calls.length,1);
 }
 const t=main();await t.api.inspect({},t.host);t.retire();
 assert.equal((await t.api.invoke(action,read)).code,'WINDOW_ACTION_PROJECT_CHANGED');assert.equal(t.calls.length,1);
});

test('child rechecks local deadline after late native commit; late release cannot execute callback',async()=>{
 const window=new EventTarget(),document=new EventTarget(),timers=[];
 let now=0,take=0,work=0;const replies=[],ticket='b'.repeat(32);
 window.top=window;window.location={protocol:'http:',hostname:'tauri.localhost',pathname:'/src/plugin-window/index.html',port:'',search:'',hash:''};
 document.visibilityState='visible';document.hasFocus=()=>true;
 window.DKDSTauriActivityHost={observationEligible:Promise.resolve(true)};
 window.DKDSAIControls={snapshot:()=>({schema:'dkds.ui.controls.v1',frame:{kind:'plugin-window',activity:'data-center'},viewport:{},
   nodes:[],ancestors:[]})};
 window.DKDSAIWindowActions={prepareNativeTop:()=>({cancel(){},async present(commit){
   if(await commit()){work++;return {ok:true};}
   return {ok:false};
 }})};
 window.__TAURI__={core:{invoke:async(command,args)=>{
  if(command==='activity_controls_take')return {id:'proof',registry:[],presentation:true,args:{}};
  if(command==='activity_controls_reply')return true;
  if(command==='activity_presentation_take')return ++take===1?{phase:'prepare',ticket,controlRef:'c1',actionId:'data-center.selection.multi',itemId:'enable'}:
   (now=2600,{phase:'commit',ticket});
  if(command==='activity_presentation_reply'){replies.push([args.phase,args.ok]);return true;}
  assert.fail('unexpected command');
 }}};
 vm.runInNewContext(source,{window,document,performance:{now:()=>now},setTimeout:fn=>{timers.push(fn);return 1;},clearTimeout(){}});
 const boot={projectTabId:'fixture-tab',activityId:'data-center',pluginWindow:{pluginId:'builtin.data-center'}},project={host:{projectId:'fixture-project'}};
 window.DKDSTauriTopPresentationChild.configure(()=>[boot,project]);
 for(let n=0;n<2;n++){
  await new Promise(setImmediate);
  const next=timers.shift();assert.ok(next);next();
 }
 await new Promise(setImmediate);
 assert.deepEqual(replies,[['prepared',true],['finished',false]]);
 assert.equal(work,0);
});

test('explicit Standard owner marker negotiates only a native-issued witness on ordinary URL',async()=>{
 const hosted=main({mode:'standard-attested'});
 const record=await hosted.api.inspect({},hosted.host);
 assert.equal(record.snapshot.nodes[0].invoke.id,action.id);
 assert.equal((await hosted.api.invoke(action,read)).ok,true);
 assert.equal(hosted.calls[1].method,'activity_presentation_enable');
 const noProof=main({mode:'standard-attested',nativeLease:false});
 const unverified=await noProof.api.inspect({},noProof.host);
 assert.equal(unverified.snapshot.nodes[0].invoke,undefined);
 assert.equal((await noProof.api.invoke(action,read)).ok,false);
});

test('disable is advertised only on an attested fresh lease and routes through its fixed typed command',async()=>{
 const t=main(),record=await t.api.inspect({},t.host);
 const items=record.snapshot.nodes[0].invoke.items;
 assert.deepEqual(JSON.parse(JSON.stringify(items.map(row=>row.id))),['enable','disable']);
 const disable={...action,itemId:'disable'};
 assert.equal((await t.api.invoke({...disable,controlRef:'c2'},read)).ok,false);
 assert.equal((await t.api.invoke(disable,read)).result.enabled,false);
 assert.equal(t.calls[1].method,'activity_presentation_disable');
 assert.equal(t.calls[1].args.witness,'a'.repeat(32));
 assert.equal((await t.api.invoke(action,read)).ok,false);
 await t.api.inspect({},t.host);
 t.retire();
 assert.equal((await t.api.invoke(disable,read)).code,'WINDOW_ACTION_PROJECT_CHANGED');
 assert.equal(t.calls.length,3);
});
