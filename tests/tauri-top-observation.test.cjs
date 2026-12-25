'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const code=fs.readFileSync(path.resolve(__dirname,'../src/core/host/tauri-top-observation.js'),'utf8');
const plain=x=>JSON.parse(JSON.stringify(x));
const flush=()=>new Promise(r=>setImmediate(r));
function fixture({pathname='/src/index.html',hostname='tauri.localhost',invoke,hasFocus=true,eligible=true,search=''}){
 let focused=hasFocus,sequence=0;
 const scheduled=new Map(),window=new EventTarget(),document=new EventTarget();
 window.top=window;
 window.location={protocol:'http:',hostname,pathname,port:'',search,hash:''};
 window.__TAURI__={core:{invoke}};
 window.DKDSTauriActivityHost={observationEligible:Promise.resolve(eligible)};
 document.querySelectorAll=()=>[{}];
 document.hasFocus=()=>focused;document.visibilityState='visible';
 window.DKDSAIControls={snapshot:()=>({schema:'dkds.ui.controls.v1',frame:{kind:'plugin-window',activity:'pulse',host:'wrong'},
  viewport:{width:500},nodes:[{ref:'c1',name:'Run',role:'button',parentRef:null,semantic:{activity:'pulse',tab:'private-tab'},
   state:{disabled:false},value:'not for observation',invoke:{capability:'forbidden'},point:{x:1,y:2},visibility:'visible'}],ancestors:[]})};
 vm.runInNewContext(code,{window,document,Object,
  setTimeout:(f,ms)=>{const key=++sequence;scheduled.set(key,{f,ms});return key;},
  clearTimeout:key=>scheduled.delete(key)});
 return {window,document,scheduled, focus(value){focused=value;window.dispatchEvent(new Event(value?'focus':'blur'));},
  async tick(){const row=scheduled.entries().next().value;assert.ok(row);scheduled.delete(row[0]);row[1].f();await flush();}};
}

test('main selects only its current scope and discards results across a remount',async()=>{
 let answer; const calls=[];
 const f=fixture({invoke:(cmd,args)=>{calls.push({cmd,args:plain(args)});return new Promise(r=>{answer=r;});}});
 const observer=f.window.DKDSTauriTopObservation;
 assert.deepEqual(Object.keys(observer),['inspect']);
 let generation=1;
 const host={captureAiWindowScope(){const captured=generation;return ()=>generation===captured;},
  aiWindowScope:()=>({tab:'t',project:'p'})};
 const p=observer.inspect({limit:12,windowId:'forged',x:100,includeOffscreen:false},host);
 assert.deepEqual(calls,[{cmd:'activity_controls_inspect',args:{projectId:'p',tabId:'t',args:{limit:12,offset:null,semantic:null,includeOffscreen:false}}}]);
 generation+=2; // A → B → A with exact same IDs must still reject.
 answer({state:'observed',snapshot:{nodes:[]}});
 assert.deepEqual(plain(await p),{state:'unavailable',reason:'project-scope-changed'});
 assert.equal(fixture({hostname:'example.invalid',invoke:()=>{}}).window.DKDSTauriTopObservation,undefined);
 assert.equal(fixture({pathname:'/src/plugin-window/other.html',invoke:()=>{}}).scheduled.size,0);
});

test('only the exact LAN owner query reaches native, whose unverified-owner result is preserved',async()=>{
 const observer=search=>fixture({search,invoke:async()=>({state:'unavailable',reason:'no-verified-observation-owner'})})
   .window.DKDSTauriTopObservation;
 for(const search of ['?x=1','?dkdsNativeOwner=0','?dkdsNativeOwner=1&x=1','?dkdsNativeOwner=%31','?dkdsNativeOwner=1&dkdsNativeOwner=1']){
   assert.equal(observer(search),undefined,search);
 }
 assert.equal(fixture({pathname:'/src/plugin-window/index.html',search:'?dkdsNativeOwner=1',invoke:()=>{}}).scheduled.size,0);
 const host={captureAiWindowScope:()=>()=>true,aiWindowScope:()=>({tab:'t',project:'p'})};
 assert.deepEqual(plain(await observer('?dkdsNativeOwner=1').inspect({},host)),
   {state:'unavailable',reason:'no-verified-observation-owner'});
});

test('focused dedicated reader has one take and one redacted reply, pauses on blur/pagehide',async()=>{
 const calls=[];
 const f=fixture({pathname:'/src/plugin-window/index.html',hasFocus:false,invoke:async(cmd,args)=>{
  calls.push({cmd,args:args?plain(args):null});return cmd==='activity_controls_take'?{id:'ticket',args:{limit:1},registry:[]}:true;
 }});
 assert.equal(f.window.DKDSTauriTopObservation,undefined);
 assert.equal(f.scheduled.size,0);
 await flush();
 f.focus(true);await f.tick();
 assert.deepEqual(calls.map(r=>r.cmd),['activity_controls_take','activity_controls_reply']);
 const output=calls[1].args.snapshot;
 assert.equal(output.nodes[0].role,'button');
 assert.equal(output.nodes[0].staticKey,null);
 assert.equal(JSON.stringify(output).includes('Run'),false);
 for(const field of ['tab','value','invoke','capability','host','name','semantic'])assert.equal(JSON.stringify(output).includes('"'+field+'"'),false);
 assert.equal([...f.scheduled.values()][0].ms,360);
 f.focus(false);assert.equal(f.scheduled.size,0);
 f.focus(true);assert.equal(f.scheduled.size,1);
 f.window.dispatchEvent(new Event('pagehide'));assert.equal(f.scheduled.size,0);
 f.focus(true);assert.equal(f.scheduled.size,0);
});

test('blur while awaiting native take produces no reply',async()=>{
 let respond;const calls=[];
 const f=fixture({pathname:'/src/plugin-window/index.html',invoke:(cmd)=>{
  calls.push(cmd);return new Promise(r=>{respond=r;});
 }});
 await flush();
 await f.tick();
 f.focus(false);
 respond({id:'unconsumed-after-focus-change',args:{},registry:[]});
 await flush();
 assert.deepEqual(calls,['activity_controls_take']);
 assert.equal(f.scheduled.size,0);
});

test('blur and refocus while an earlier native ticket is pending cannot revive that reply',async()=>{
 let respond;
 const calls=[];
 const f=fixture({pathname:'/src/plugin-window/index.html',invoke:(cmd,args)=>{
  calls.push({cmd,args:args?plain(args):null});
  return cmd==='activity_controls_take'?new Promise(r=>{respond=r;}):true;
 }});
 await flush();await f.tick();
 f.focus(false);f.focus(true);
 respond({id:'stale-before-blur',args:{limit:1},registry:[]});
 await flush();
 assert.deepEqual(calls.map(x=>x.cmd),['activity_controls_take']);
 await f.tick();
 respond({id:'new-after-focus',args:{limit:1},registry:[]});
 await flush();
 assert.deepEqual(calls.map(x=>x.cmd),['activity_controls_take','activity_controls_take','activity_controls_reply']);
 assert.equal(calls.at(-1).args.ticket,'new-after-focus');
});
test('an external or otherwise non-admitted child never arms a timer or calls observation IPC',async()=>{
 const calls=[];
 const f=fixture({pathname:'/src/plugin-window/index.html',eligible:false,invoke:x=>calls.push(x)});
 await flush();f.focus(true);await flush();
 assert.equal(f.scheduled.size,0);assert.deepEqual(calls,[]);
});

test('exact semantic filter maps only native-issued static ids and language is bounded',async()=>{
 let indexed;
 const list=[{semanticId:'pulse.selection.all',domId:'pulseCheckAllBtn',role:'button'}];
 const calls=[];
 const f=fixture({pathname:'/src/plugin-window/index.html',invoke:async(cmd,args)=>{
  calls.push({cmd,args:args?plain(args):null});
  return cmd==='activity_controls_take'?{id:'ticket',args:{limit:1,semantic:'pulse.selection.all'},registry:list}:true;
 }});
 f.window.DKDSLanguage={current:()=>'/private/user-language'};
 f.window.DKDSAIControls.snapshot=args=>{
  indexed=args;
  return {schema:'dkds.ui.controls.v1',frame:{kind:'plugin-window',activity:'pulse'},
    viewport:{width:50},nodes:[{ref:'c1',role:'button',name:'dynamic file name',semantic:{domId:'pulseCheckAllBtn',item:'user/private'}}],ancestors:[]};
 };
 await flush();await f.tick();
 assert.equal(indexed.semantic,'pulseCheckAllBtn');
 const out=calls[1].args.snapshot;
 assert.equal(out.locale,'zh-CN');
 assert.equal(out.nodes[0].staticKey,'pulse.selection.all');
 for(const secret of ['pulseCheckAllBtn','private','dynamic'])assert.equal(JSON.stringify(out).includes(secret),false);
});

test('ambiguous registered DOM identity fails the whole response, including exact and paged reads',async()=>{
 const registry=[{semanticId:'pulse.selection.all',domId:'pulseCheckAllBtn',role:'button'}];
 for(const {semantic,count,refs} of [
   {semantic:'pulse.selection.all',count:2,refs:['c1']},
   {semantic:null,count:2,refs:['c1']},
   {semantic:null,count:1,refs:['c1','c2']}
 ]){
   const calls=[];
   const f=fixture({pathname:'/src/plugin-window/index.html',invoke:async(cmd,args)=>{
     calls.push(cmd);
     return cmd==='activity_controls_take'?{id:'ticket',args:{limit:2,semantic},registry}:true;
   }});
   f.document.querySelectorAll=selector=>{
     assert.equal(selector,'[id="pulseCheckAllBtn"]');
     return Array.from({length:count});
   };
   const original=f.window.DKDSAIControls.snapshot;
   f.window.DKDSAIControls.snapshot=()=>{
     const result=original();
     result.nodes=refs.map(ref=>({ref,role:'button',semantic:{domId:'pulseCheckAllBtn'}}));
     return result;
   };
   await flush();await f.tick();
   assert.deepEqual(calls,['activity_controls_take']);
 }
});

test('registry source is tied to actual built-in Unit declarations and fixed chrome',()=>{
 const repo=path.resolve(__dirname,'..');
 const rust=fs.readFileSync(path.join(repo,'src-tauri/src/activity_observation_registry.rs'),'utf8');
 const modules={'data-center':'data-center',ter:'ter-analysis',pulse:'pulse-analysis',resonance:'resonance-workbench'};
 let checked=0;
 for(const match of rust.matchAll(/e!\("([^"]+)","([^"]+)","([^"]+)","([^"]+)","([^"]+)","([^"]+)"\)/g)){
  const [,activity,dom,id,role,zh,en]=match;
  checked++;
  assert.ok(zh&&en&&id);
  const source=activity==='*'?fs.readFileSync(path.join(repo,'src/plugin-window/index.html'),'utf8'):
    fs.readFileSync(path.join(repo,'src/plugins',modules[activity],'unit-presentation.js'),'utf8');
  assert.ok(activity==='*'?source.includes('id="'+dom+'"'):source.includes("id:'"+dom+"'"),dom);
  if(role==='combobox')assert.ok(source.split('\n').some(line=>line.includes("id:'"+dom+"'")&&line.includes("kind:'select'")),dom);
 }
 assert.equal(checked,38);
});

test('new Data Center static field identities carry geometry only, not project values or action grants',async()=>{
 const registry=[{"domId":"dcAssignmentFilter","semanticId":"data-center.filter.assignment","role":"combobox"},{"domId":"dcChartProvider","semanticId":"data-center.chart.provider","role":"combobox"},{"domId":"dcStepType","semanticId":"data-center.workflow.step-type","role":"combobox"},{"domId":"dcProviderSelect","semanticId":"data-center.workflow.provider","role":"combobox"},{"domId":"dcSavedRecipe","semanticId":"data-center.workflow.saved-recipe","role":"combobox"},{"domId":"dcRecipeName","semanticId":"data-center.workflow.recipe-name","role":"textbox"}];
 const calls=[];
 const f=fixture({pathname:'/src/plugin-window/index.html',invoke:async(cmd,args)=>{
   calls.push({cmd,args:args?plain(args):null});
   return cmd==='activity_controls_take'?{id:'ticket',args:{limit:registry.length},registry}:true;
 }});
 const original=f.window.DKDSAIControls.snapshot;
 f.window.DKDSAIControls.snapshot=()=>{
   const s=original();s.frame.activity='data-center';s.nodes=registry.map((row,i)=>({ref:'c'+(i+1),parentRef:null,role:row.role,semantic:{domId:row.domId},name:'private label',value:'project text',state:{disabled:false},point:{x:i+1,y:2},visibility:'visible',invoke:{capability:'not-granted'}}));return s;
 };
 await flush();await f.tick();
 assert.deepEqual(calls.map(r=>r.cmd),['activity_controls_take','activity_controls_reply']);
 const output=calls[1].args.snapshot;
 assert.deepEqual(output.nodes.map(({staticKey,role})=>({staticKey,role})),registry.map(({semanticId,role})=>({staticKey:semanticId,role})));
 const serialized=JSON.stringify(output);
 for(const privateValue of ['private label','project text','not-granted','"value"','"invoke"','"name"','"semantic"'])assert.equal(serialized.includes(privateValue),false);
});

test('Pulse Unit identities resolve only actual associated controls, never their generated IDs, values or labels',async()=>{
 const registry=[
  {semanticId:'pulse-sampler.preview.generate',actionId:'generate',role:'button'},
  {semanticId:'pulse-sampler.parameter.voltage-max',fieldLabel:'脉冲电压上限',fieldLabelEn:'Pulse limit',role:'spinbutton'}
 ];
 for(const [mode,semantic,allowed] of [['exact-action',registry[0].semanticId,true],['exact-field',registry[1].semanticId,true],['english-field',registry[1].semanticId,true],['bilingual-duplicate',registry[1].semanticId,false],['unmounted-action',registry[0].semanticId,true],['unmounted-field',registry[1].semanticId,true],['paged',null,true],['duplicate',registry[0].semanticId,false],['wrong-action-template',registry[0].semanticId,false],['wrong-action-owner',registry[0].semanticId,false],['wrong-page',registry[0].semanticId,false],['wrong-field',registry[1].semanticId,false]]){
  const calls=[];
  const f=fixture({pathname:'/src/plugin-window/index.html',invoke:async(cmd,args)=>{
   calls.push({cmd,args:args?plain(args):null});
   return cmd==='activity_controls_take'?{id:'proof',args:{limit:2,semantic},registry}:true;
  }});
  const wrap={},action={matches:()=>mode!=='wrong-action-template'},field={id:'dkds-unit-field-local',parentElement:wrap,matches:()=>true};
  const label={textContent:mode==='english-field'?'Pulse limit':'脉冲电压上限',closest:()=>wrap,control:field,htmlFor:mode==='wrong-field'?'wrong':field.id};
  const root={contains:node=>!(mode==='wrong-action-owner'&&node===action),querySelectorAll:()=>mode==='unmounted-field'?[]:mode==='bilingual-duplicate'?[label,{...label,textContent:'Pulse limit'}]:[label]};
  f.document.getElementById=()=>root;
  f.document.querySelectorAll=selector=>selector.includes('data-action-id')?(mode==='unmounted-action'?[]:mode==='duplicate'?[action,action]:[action]):[root];
  const local=f.window.DKDSAIControls;
  local.frame=()=>({activity:mode==='wrong-page'?'pulse':'pulse-sampler-tool'});
  local.identity=node=>node===action?{ref:'c1',role:'button'}:{ref:'c2',role:'spinbutton'};
  local.snapshot=args=>({schema:'dkds.ui.controls.v1',frame:local.frame(),viewport:{width:500},ancestors:[],
    nodes:[{ref:'c1',role:'button',semantic:{action:'generate'},name:'Private label',value:'private'},{ref:'c2',role:'spinbutton',semantic:{domId:field.id},value:'private'}]
      .filter(n=>!args.semantic||Object.values(n.semantic).includes(args.semantic))});
  await flush();await f.tick();
  assert.equal(calls.length,allowed?2:1,mode);
  if(allowed){
   const snapshot=calls[1].args.snapshot;
   assert.deepEqual(snapshot.nodes.map(n=>n.staticKey),mode.startsWith('unmounted-')?[]:semantic?[semantic]:registry.map(r=>r.semanticId));
   assert.doesNotMatch(JSON.stringify(snapshot),/private|dkds-unit-field|Private label|脉冲电压上限/);
  }
 }
});
