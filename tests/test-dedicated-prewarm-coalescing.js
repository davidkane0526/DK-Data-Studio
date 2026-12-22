'use strict';
const assert=require('node:assert/strict');
const fail=error=>{console.error(error);process.exitCode=1;};
(async()=>{
  const firstStarted=Promise.withResolvers(),firstList=Promise.withResolvers();
  let tab={id:'old',title:'Old',pluginState:{},mainView:{}},enabled=true,listCalls=0;
  const nativeSync=[],warms=[];
  const spec={pluginId:'builtin.coalescing',activity:'coalescing',prewarm:true};
  global.d3={select:()=>({})};
  global.DKDSStyleGate={KINDS:{RUNTIME_INLINE:"runtime",CONFIG_TOKEN:"token"},set(){},remove(){},setToken(){}};
  global.document={querySelector:()=>null};
  global.window={
    DKDSData:{createStore:()=>({})},
    DKDSCapabilities:{snapshot:()=>({revision:1,providers:[]})},
    DKDSPlugins:{activities:{list:()=>enabled?[{id:spec.activity,openMode:'window'}]:[]},
      manager:{list:()=>[{id:spec.pluginId,prewarmEnabled:enabled}]}},
    electronAPI:{
      listPluginWindows:()=>{if(++listCalls===1){firstStarted.resolve();return firstList.promise;}return Promise.resolve([spec]);},
      syncPluginActivityWindows:async rows=>{nativeSync.push(rows);},
      prewarmActivityWindow:async row=>{warms.push(row);}
    }
  };
  const state=require('../src/app/modules/context.js').state;
  state.projectPath=null;
  const windows=require('../src/app/modules/dedicated-plugin-windows.js');
  windows.configure({projectTabs:{activeProjectTab:()=>tab},imports:{dataConsumerTargets:()=>[]},artifacts:{dataSourceHostApi:()=>({list:()=>[],acquisitionOrder:()=>[]})},workspace:{},scientific:{},projects:{},docks:{}});
  const initial=windows.prewarmDedicatedPluginWindows();
  assert.equal(windows.prewarmDedicatedPluginWindows(),initial);
  assert.equal(windows.prewarmDedicatedPluginWindows(),initial);
  await firstStarted.promise;
  assert.equal(listCalls,1,'Burst shares one native catalogue read.');
  tab={id:'new',title:'New',pluginState:{},mainView:{}};
  assert.equal(windows.prewarmDedicatedPluginWindows(),initial,'In-flight refresh is invalidated but has no parallel catalogue read.');
  assert.equal(listCalls,1);
  firstList.resolve([spec]);
  await initial;
  await Promise.resolve();
  assert.equal(listCalls,2);
  assert.equal(nativeSync.length,1,'Stale in-flight catalogue did not publish stale policy.');
  assert.deepEqual(warms.map(row=>row.projectTabId),['new']);
  enabled=false;
  await windows.prewarmDedicatedPluginWindows();
  assert.deepEqual(nativeSync.at(-1),{enabled:[],prewarm:[]});
  assert.equal(warms.length,1,'A disabled activity is not prewarmed again.');
  console.log('Dedicated prewarm coalescing and stale tab passed');
})().catch(fail);
