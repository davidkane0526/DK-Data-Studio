'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const {runInNewContext}=require('node:vm');

const ui=fs.readFileSync(path.join(__dirname,'../src/core/plugins/plugin-authoring-ui.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8');
function fixture(hosts={}){
  const events=[],buttons=new Map(),button={hidden:true,onclick:null};let checked=[];
  const panel={innerHTML:'',classList:{add(){},remove(){}},querySelector(key){if(!buttons.has(key))buttons.set(key,{});return buttons.get(key);}};
  const window={...hosts,DKDSUI:{dialogs:{confirm:async()=>true}}};
  const document={querySelector:key=>key==='#pluginManagerAuthorPythonBtn'?button:key==='#pluginManagerAuthoringPanel'?panel:null,
    querySelectorAll:key=>key==='[data-authoring-root]:checked'?checked.map(value=>({value})):[]};
  runInNewContext(ui,{window,document});
  return {window,button,panel,buttons,events,setChecked:values=>{checked=values;},api:window.DKDSPluginAuthoringUI,
    configure:()=>window.DKDSPluginAuthoringUI.configure({host:{setStatus:v=>events.push(v)}})};
}
const helper=(calls=[])=>({
  async pluginAuthoringSelectSource(){calls.push('open');return {ok:true,token:'opaque',name:'sample.py',python:{version:'3.x'},report:{
    buildableFunctionCount:1,sourceModel:{functions:[{id:'function-id',name:'twice',blueprint:{buildable:true}}],workflow:{blueprint:{candidateId:'workflow:table-transform',buildable:true}}}}};},
  async pluginAuthoringBuild(args){calls.push(JSON.stringify(args));return {ok:true,manifest:{id:'generated.sample',version:'1.0.0'}};},
  async pluginAuthoringExport(args){calls.push(JSON.stringify(args));return {name:'generated.dkplugin'};},
  async pluginAuthoringInstall(args){calls.push(JSON.stringify(args));return {ok:true};}
});
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('authoring CTA stays hidden initially, for partial hosts, and without verified native resource',async()=>{
  assert.match(html,/<button id="pluginManagerAuthorPythonBtn" type="button" hidden>/);
  for(const host of [
    {},
    {DKDSTauriPluginAuthoringHost:{preflight:async()=>({available:true,resourceVerified:true})}},
    {DKDSTauriPluginAuthoringHost:{...helper(),preflight:async()=>({available:true})},electronAPI:helper()},
    {DKDSTauriPluginAuthoringHost:{...helper(),preflight:async()=>{throw Error('offline');}}}
  ]) {
    const f=fixture(host);await f.configure();
    assert.equal(f.button.hidden,true);assert.equal(f.button.onclick,null);
    await f.api.open();assert.equal(f.panel.innerHTML,'');
  }
});

test('complete approved native host reuses real action payloads and does not promise unsupported workflows',async()=>{
  const calls=[];const f=fixture({DKDSTauriPluginAuthoringHost:{...helper(calls),preflight:async()=>({available:true,resourceVerified:true})}});
  const pending=f.configure();assert.equal(f.button.hidden,true);await pending;assert.equal(f.button.hidden,false);
  await f.api.open();
  assert.match(f.panel.innerHTML,/twice/);assert.doesNotMatch(f.panel.innerHTML,/workflow:table-transform/);
  f.buttons.get('[data-authoring-build]').onclick();await settle();
  assert.match(f.panel.innerHTML,/generated.sample@1.0.0/);
  f.buttons.get('[data-authoring-export]').onclick();await settle();
  f.buttons.get('[data-authoring-install]').onclick();await settle();
  assert.deepEqual(calls,['open','{"token":"opaque","functionId":"function-id","rootIds":null}','{"token":"opaque"}','{"token":"opaque"}']);
});

test('complete Electron host keeps the current workflow-capable authoring route',async()=>{
  const calls=[];const f=fixture({electronAPI:{...helper(calls),pluginAuthoringSelectRoots:async()=>({ok:true})}});
  await f.configure();assert.equal(f.button.hidden,false);
  await f.api.open();assert.match(f.panel.innerHTML,/workflow:table-transform/);assert.deepEqual(calls,['open']);
});

test('verified native capability exposes only the automatic pure table workflow',async()=>{
  const calls=[],api=helper(calls),original=api.pluginAuthoringSelectSource;
  api.pluginAuthoringSelectSource=async()=>{
    const result=await original();
    result.report.sourceModel.functions=[];
    const blueprint=result.report.sourceModel.workflow.blueprint;
    result.report.sourceModel.workflow={
      blueprint,composition:{candidateId:'workflow:multi-action',buildable:true},
      tableTransformPlan:{workflowSlice:{rootCandidates:[{id:'existing-root',symbol:'result'}],selectionMode:'all-observable'}}
    };
    return result;
  };
  const f=fixture({DKDSTauriPluginAuthoringHost:{...api,pluginAuthoringSelectRoots:async()=>{throw Error('legacy host must not expose roots');},
    preflight:async()=>({available:true,resourceVerified:true,automaticTableWorkflow:true})}});
  await f.configure();assert.equal(f.button.hidden,false);
  await f.api.open();
  assert.match(f.panel.innerHTML,/workflow:table-transform/);
  assert.doesNotMatch(f.panel.innerHTML,/workflow:multi-action|data-authoring-roots-apply/);
  f.buttons.get('[data-authoring-build]').onclick();await settle();
  assert.match(f.panel.innerHTML,/generated.sample@1.0.0/);
  assert.deepEqual(calls,['open','{"token":"opaque","functionId":"workflow:table-transform","rootIds":null}']);
});

test('native bridge sends bounded explicit root IDs and null reset through exact IPC, no paths',async()=>{
  const bridge=fs.readFileSync(path.join(__dirname,'../src/core/host/tauri-plugin-authoring-host.js'),'utf8');
  const calls=[];
  const token='a'.repeat(48),next='b'.repeat(48),functionId='workflow:table-transform';
  const window={DKDSTauriProjectHost:{},DKDSTauriPluginStageHost:{},
    __TAURI__:{core:{invoke:async (id,input)=>{
      calls.push([id,JSON.parse(JSON.stringify(input))]);
      return id==='plugin_authoring_select_roots'?{ok:true,token:next,report:{sourceModel:{}}}:{ok:true};
    }}}};
  runInNewContext(bridge,{window});
  const api=window.DKDSTauriPluginAuthoringHost;
  for(const invalid of [[],[''],['a'.repeat(257)],['root:bad\nline'],Array(65).fill('root:a'),{path:'foreign.py'},[123]]){
    assert.equal((await api.pluginAuthoringSelectRoots({token,rootIds:invalid})).ok,false);
  }
  assert.deepEqual(calls,[]);
  assert.equal((await api.pluginAuthoringSelectRoots({token,rootIds:['root:right',' root:left ','root:right']})).token,next);
  assert.equal((await api.pluginAuthoringBuild({token:next,functionId,rootIds:['root:left','root:right']})).ok,true);
  assert.equal((await api.pluginAuthoringSelectRoots({token:next,rootIds:null})).ok,true);
  assert.equal((await api.pluginAuthoringBuild({token:next,functionId,rootIds:null})).ok,true);
  assert.deepEqual(calls,[
    ['plugin_authoring_select_roots',{token,rootIds:['root:right','root:left']}],
    ['plugin_authoring_build',{token:next,functionId,rootIds:['root:left','root:right']}],
    ['plugin_authoring_select_roots',{token:next,rootIds:null}],
    ['plugin_authoring_build',{token:next,functionId,rootIds:null}]
  ]);
});
function rootReport(selected=null,label='base'){
  const ids=['root:left','root:right','root:third'];
  return {sourceModel:{functions:[],workflow:{
    blueprint:{candidateId:'workflow:table-transform',buildable:true},
    tableTransformPlan:{workflowSlice:{schema:'dkds.workflow-slice.v1',
      rootCandidates:ids.map(id=>({id,symbol:label+'-'+id.slice(5),valueKind:'table'})),
      stageBoundaryCandidates:[{id:'root:clean',symbol:'clean',boundaryOnly:true}],
      selectionMode:selected?'explicit':'all-observable',selectedRootIds:selected||ids,
      includedCells:[0,1],prunedCells:selected?[2]:[],dependencyGraph:{buildable:true}}}
  }}};
}
test('verified native root capability uses existing picker, rotates token, builds selected roots and restores automatic',async()=>{
  const calls=[],api=helper(calls),tokenA='first',tokenB='second',tokenC='third';
  api.pluginAuthoringSelectSource=async()=>({ok:true,token:tokenA,name:'multiple.ipynb',report:rootReport()});
  api.pluginAuthoringSelectRoots=async args=>{
    calls.push(JSON.stringify(args));
    return {ok:true,token:args.rootIds===null?tokenC:tokenB,report:rootReport(args.rootIds)};
  };
  const f=fixture({DKDSTauriPluginAuthoringHost:{...api,preflight:async()=>({available:true,resourceVerified:true,automaticTableWorkflow:true,explicitTableRoots:true})}});
  await f.configure();await f.api.open();
  assert.match(f.panel.innerHTML,/data-authoring-roots-apply/);
  assert.doesNotMatch(f.panel.innerHTML,/workflow:multi-action/);
  f.setChecked([]);f.buttons.get('[data-authoring-roots-apply]').onclick();await settle();
  assert.deepEqual(calls,[],'empty selection is cancelled locally');
  f.setChecked(['root:left','root:right']);f.buttons.get('[data-authoring-roots-apply]').onclick();await settle();
  f.buttons.get('[data-authoring-build]').onclick();await settle();
  assert.match(f.panel.innerHTML,/generated.sample@1.0.0/);
  f.buttons.get('[data-authoring-roots-auto]').onclick();await settle();
  assert.doesNotMatch(f.panel.innerHTML,/generated.sample@1.0.0/);
  f.buttons.get('[data-authoring-build]').onclick();await settle();
  assert.deepEqual(calls,[
    '{"token":"first","rootIds":["root:left","root:right"]}',
    '{"token":"second","functionId":"workflow:table-transform","rootIds":["root:left","root:right"]}',
    '{"token":"second","rootIds":null}',
    '{"token":"third","functionId":"workflow:table-transform","rootIds":null}'
  ]);
});
test('failed root selection clears stale build, stale asynchronous selection cannot mutate a reopened source',async()=>{
  const calls=[],api=helper(calls);let opened=0,resolveSelection,fail=true;
  api.pluginAuthoringSelectSource=async()=>({ok:true,token:'source-'+ ++opened,name:'source-'+opened+'.ipynb',report:rootReport(null,'source'+opened)});
  api.pluginAuthoringSelectRoots=async args=>{
    calls.push(JSON.stringify(args));
    if(fail)return {ok:false,error:{message:'unknown root'}};
    return new Promise(resolve=>{resolveSelection=resolve;});
  };
  const f=fixture({DKDSTauriPluginAuthoringHost:{...api,preflight:async()=>({available:true,resourceVerified:true,automaticTableWorkflow:true,explicitTableRoots:true})}});
  await f.configure();await f.api.open();
  f.buttons.get('[data-authoring-build]').onclick();await settle();
  assert.match(f.panel.innerHTML,/generated.sample@1.0.0/);
  f.setChecked(['root:unknown']);f.buttons.get('[data-authoring-roots-apply]').onclick();await settle();
  assert.doesNotMatch(f.panel.innerHTML,/generated.sample@1.0.0/);
  assert.match(f.events.at(-1),/unknown root/);
  fail=false;f.setChecked(['root:left']);f.buttons.get('[data-authoring-roots-apply]').onclick();await settle();
  assert.equal(typeof resolveSelection,'function');
  f.buttons.get('[data-authoring-close]').onclick();await f.api.open();
  resolveSelection({ok:true,token:'stale-old-token',report:rootReport(['root:left'],'stale')});await settle();
  assert.match(f.panel.innerHTML,/source2-left/);assert.doesNotMatch(f.panel.innerHTML,/stale-left/);
  f.buttons.get('[data-authoring-build]').onclick();await settle();
  assert.equal(calls.at(-1),'{"token":"source-2","functionId":"workflow:table-transform","rootIds":null}');
});
test('authoring root IPC permission belongs to the trusted bundled main window only',()=>{
  const read=rel=>fs.readFileSync(path.join(__dirname,'..',rel),'utf8');
  assert.match(read('src-tauri/build.rs'),/"plugin_authoring_select_roots"/);
  assert.match(read('src-tauri/src/main.rs'),/plugin_authoring_ipc::plugin_authoring_select_roots/);
  const main=JSON.parse(read('src-tauri/capabilities/main-project.json'));
  assert.deepEqual(main.windows,['main']);assert.equal(main.remote,undefined);
  assert.equal(main.permissions.filter(p=>p==='allow-plugin-authoring-select-roots').length,1);
  for(const name of ['dedicated-activity','confirm-dialog','official-hot-main-preview']){
    assert(!JSON.parse(read('src-tauri/capabilities/'+name+'.json')).permissions.includes('allow-plugin-authoring-select-roots'));
  }
});

 test('native pure multi-action uses the same root-authority lease and falls back to single candidate after a one-root selection',async()=>{
  const calls=[];const api=helper(calls);
  const report=(roots=null)=>{const r=rootReport(roots);if(roots===null||roots.length>=2){r.sourceModel.workflow.composition={candidateId:'workflow:multi-action',buildable:true,preview:{stageCount:roots?.length||3}};r.sourceModel.workflow.compositionCandidate={id:'workflow:multi-action',buildable:true};}return r;};
  api.pluginAuthoringSelectSource=async()=>({ok:true,token:'multi-first',name:'multiple.ipynb',report:report()});
  api.pluginAuthoringSelectRoots=async args=>{calls.push(JSON.stringify(args));return {ok:true,token:'multi-second',report:report(args.rootIds)};};
  const f=fixture({DKDSTauriPluginAuthoringHost:{...api,preflight:async()=>({available:true,resourceVerified:true,automaticTableWorkflow:true,explicitTableRoots:true})}});
  await f.configure();await f.api.open();
  assert.match(f.panel.innerHTML,/Multi-action Workflow/);
  const select=f.buttons.get('[data-authoring-function]');select.value='workflow:multi-action';select.onchange();
  f.buttons.get('[data-authoring-build]').onclick();await settle();
  assert.equal(calls.at(-1),'{"token":"multi-first","functionId":"workflow:multi-action","rootIds":null}');
  f.setChecked(['root:left']);f.buttons.get('[data-authoring-roots-apply]').onclick();await settle();
  assert.doesNotMatch(f.panel.innerHTML,/workflow:multi-action/);assert.match(f.panel.innerHTML,/data-authoring-roots-apply/);
  f.buttons.get('[data-authoring-build]').onclick();await settle();
  assert.equal(calls.at(-1),'{"token":"multi-second","functionId":"workflow:table-transform","rootIds":["root:left"]}');
 });
