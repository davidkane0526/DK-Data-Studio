'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const {runInNewContext}=require('node:vm');

const ui=fs.readFileSync(path.join(__dirname,'../src/core/plugins/plugin-authoring-ui.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8');
function fixture(hosts={}){
  const events=[],buttons=new Map(),button={hidden:true,onclick:null};
  const panel={innerHTML:'',classList:{add(){},remove(){}},querySelector(key){if(!buttons.has(key))buttons.set(key,{});return buttons.get(key);}};
  const window={...hosts,DKDSUI:{dialogs:{confirm:async()=>true}}};
  const document={querySelector:key=>key==='#pluginManagerAuthorPythonBtn'?button:key==='#pluginManagerAuthoringPanel'?panel:null};
  runInNewContext(ui,{window,document});
  return {window,button,panel,buttons,events,api:window.DKDSPluginAuthoringUI,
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
  const f=fixture({DKDSTauriPluginAuthoringHost:{...api,
    preflight:async()=>({available:true,resourceVerified:true,automaticTableWorkflow:true})}});
  await f.configure();assert.equal(f.button.hidden,false);
  await f.api.open();
  assert.match(f.panel.innerHTML,/workflow:table-transform/);
  assert.doesNotMatch(f.panel.innerHTML,/workflow:multi-action|data-authoring-roots-apply/);
  f.buttons.get('[data-authoring-build]').onclick();await settle();
  assert.match(f.panel.innerHTML,/generated.sample@1.0.0/);
  assert.deepEqual(calls,['open','{"token":"opaque","functionId":"workflow:table-transform","rootIds":null}']);
});

test('native bridge sends only the authorized selection, never renderer-supplied roots',async()=>{
  const bridge=fs.readFileSync(path.join(__dirname,'../src/core/host/tauri-plugin-authoring-host.js'),'utf8');
  const calls=[];
  const window={DKDSTauriProjectHost:{},DKDSTauriPluginStageHost:{},
    __TAURI__:{core:{invoke:async (id,input)=>{calls.push([id,JSON.parse(JSON.stringify(input))]);return {ok:true};}}}};
  runInNewContext(bridge,{window});
  const api=window.DKDSTauriPluginAuthoringHost,token='a'.repeat(48),functionId='workflow:table-transform';
  assert.equal((await api.pluginAuthoringBuild({token,functionId,rootIds:['preview-root']})).ok,false);
  assert.deepEqual(calls,[]);
  assert.equal((await api.pluginAuthoringBuild({token,functionId,rootIds:null})).ok,true);
  assert.deepEqual(calls,[['plugin_authoring_build',{token,functionId}]]);
});
