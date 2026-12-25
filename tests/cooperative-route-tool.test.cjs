'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const root='sdk/templates/cooperative-route-tool/';
const manifest=JSON.parse(read(root+'plugin.json'));
const route=require('../src/core/plugins/kernel/modules/route-only');
function example(){
 let definition;
 vm.runInNewContext(read(root+'plugin.js'),{DKDSPlugins:{define:(manifest,activate)=>{definition={manifest,activate};}}});
 return definition;
}
test('manifest-only Core route activates no factory in main, ordinary/child runtime unchanged',async()=>{
 assert.equal(route.valid(manifest),true);
 assert.equal(route.valid({...manifest,tasks:[{id:'worker'}]}),false);
 assert.equal(route.valid({...manifest,workspace:{...manifest.workspace,defaultSuper:true}}),false);
 const active=new Map(),disabled=new Map(),cleanupByPlugin=new Map(),registries=new Map(),definitions=[],state={host:{isAuxiliaryWindow:false,dedicatedRouteOnlySupported:true}},rows=[];
 const context={state,definitions,active,disabled,registries,projectSlices:new Map(),cleanupByPlugin};
 function contribute(id,kind,row){rows.push([id,kind,row]);const list=cleanupByPlugin.get(id)||[];list.push(()=>rows.splice(rows.findIndex(x=>x[0]===id&&x[1]===kind),1));cleanupByPlugin.set(id,list);}
 const bootstrap={workspaceMeta:m=>m.workspace,definitionById:id=>definitions.find(row=>row.manifest.id===id),isDefinitionEnabled:()=>true};
 const stub={
  '../../../../product/native-analysis-policy':require('../src/product/native-analysis-policy'),
  './context':context,'./bootstrap':bootstrap,'./registry':{},'./events/history':{eventEmit(){}},'./manifest':{requirePluginType:m=>m.pluginType},'./package-scope':{noteActivation(){}},
  './route-only':route,'./algorithm-hot-owner':require('../src/core/plugins/kernel/modules/algorithm-hot-owner'),'./contributions/typed':{registerTypedContribution:(id,kind,_key,row)=>contribute(id,kind,row)},
  './contributions/ui':{registerActivity:(id,_key,row)=>contribute(id,'ui.activities',row)}
 };
 const mod={exports:{}};vm.runInNewContext(read('src/core/plugins/kernel/modules/lifecycle.js'),{module:mod,require:key=>{if(!stub[key])throw Error('unexpected dependency '+key);return stub[key]},window:{},console});
 let calls=0,apiCalls=0;const lifecycle=mod.exports,definition={manifest,packageSource:'external',activate:async()=>{calls++;return {};}};
 definitions.push(definition);lifecycle.configure({pluginApi:{createApi:()=>{apiCalls++;return {};}}});
 await lifecycle.activateDefinition(definition,{restoreCurrentProject:false});
 assert.equal(calls,0);assert.equal(apiCalls,0);assert.equal(active.get(manifest.id).registrationOnly,true);
 assert.equal(rows.length,2);assert.equal(rows[0][2].routeOnly,true);assert.equal(rows[1][2].openMode,'window');
 await lifecycle.deactivate(manifest.id,{captureProject:false});assert.equal(rows.length,0);assert.equal(active.has(manifest.id),false);
 state.host={isAuxiliaryWindow:true,dedicatedRouteOnlySupported:true};
 await lifecycle.activateDefinition(definition,{restoreCurrentProject:false});
 assert.equal(calls,1);assert.equal(apiCalls,1);assert.equal(active.get(manifest.id).registrationOnly,undefined);
 await lifecycle.deactivate(manifest.id,{captureProject:false});
 state.host={isAuxiliaryWindow:false,dedicatedRouteOnlySupported:false};
 await lifecycle.activateDefinition(definition,{restoreCurrentProject:false});
 assert.equal(calls,2);assert.equal(apiCalls,2);
});
test('real read-only Tool example has exact cooperative owner and candidate lifecycle',async()=>{
 const definition=example();assert.deepEqual(JSON.parse(JSON.stringify(definition.manifest)),manifest);
 let summary,refresh,disposed=false,count=1;
 const ctx={runtime:{isAuxiliaryWindow:true},workspace:{openPage(){}},data:{artifacts:{listMetadata:()=>Array(count).fill({})}},events:{on:(_name,fn)=>{refresh=fn;return()=>{};}},
  ui:{activities:{add(){}},topWorkspace:{register(){}},pages:{add:()=>({})},unitTemplates:{
    pageHeader:{create(){}},page:{create:()=>({element:{}})},layout:{create:()=>({})},workspace:{create:()=>({compose(){},dispose(){disposed=true;}})},note:{create:(_node,options)=>(summary={textContent:options.text})}
  }}};
 const runtime=await definition.activate(ctx);
 const owner={pluginId:manifest.id,ownerId:'tab',projectId:'p',tabId:'tab',activityId:manifest.workspace.activity,sessionId:'old',documentGeneration:'g',version:manifest.version};
 assert.equal(runtime.prepareHotUpdate({...owner,version:'stale'}).ready,false);
 const lease=runtime.prepareHotUpdate(owner);assert.equal(lease.ready,true);assert.equal(summary.textContent,'可见数据：1 组');
 count=2;refresh();assert.equal(summary.textContent,'可见数据：1 组');assert.equal(lease.release(),true);assert.equal(summary.textContent,'可见数据：2 组');
 const request={owner:{...owner,sessionId:'candidate',documentGeneration:'g2'},checkpointReceipt:'r'};
 assert.equal(runtime.hotUpdateReady(request),true);assert.equal(runtime.commitHotUpdate({...request,checkpointReceipt:'wrong'}),false);
 assert.equal(runtime.commitHotUpdate(request),true);assert.equal(runtime.publishHotUpdate(request),true);
 assert.equal(runtime.rollbackHotUpdate({...request,checkpointReceipt:'wrong'}),false);
 runtime.deactivate();assert.equal(disposed,true);
});

test('presentation distinguishes native route metadata from actual local surface contract',()=>{
 const module={exports:{}},activity={id:'route',pluginId:'ordinary',label:'Ordinary',role:'top',routeOnly:true,openMode:'window'},contract={id:'route',activity:'route',pluginId:'ordinary',routeOnly:true};
 const roles=require('../src/core/contracts/presentation');
 const window={DKDSPlugins:{activities:{list:()=>[activity]},workspace:{top:()=>[contract]}},DKDSUI:{}};
 vm.runInNewContext(read('src/core/ui/modules/presentation/model.js'),{module,window,require:()=>roles});
 const model=new module.exports.PresentationModel(),projected=model.workspaces()[0];
 assert.equal(projected.routeOnly,true);assert.equal(projected.surfaces.length,0);assert.equal(projected.presentationComplete,true);
 delete activity.routeOnly;delete contract.routeOnly;assert.equal(model.workspaces()[0].presentationComplete,false);
 assert.ok(model.workspaces()[0].presentationIssues.some(issue=>issue.startsWith('undeclared-role')));
});

test('ordinary automatic owner is native exact-approved, and transient retirement grants no child or arbitrary-window rights',()=>{
 const windows=read('src-tauri/src/activity_windows.rs'),session=read('src-tauri/src/activity_session.rs'),store=read('src-tauri/src/plugin_install.rs');
 assert.match(windows,/approved_route_candidate\([\s\S]*&owner\.plugin_id,request\.activity_id\(\),&owner\.version,&owner\.package_digest\)/);
 assert.match(windows,/let promote=!automatic&&\(session\.automatic_pulse\(\).is_some\(\)\|\|session\.automatic_external\(\).is_some\(\)\)[\s\S]*set_automatic_external\(None\)/);
 assert.match(windows,/old_session\.automatic_external\(\)[\s\S]*finish_approved_top_trial[\s\S]*publish_candidate\(\)[\s\S]*candidate\.set_automatic_external\(automatic\)/);
 assert.match(session,/close_automatic_external\(&self,id:&str,version:&str,digest:&str\)->bool\{[\s\S]*self\.plugin_id==id[\s\S]*self\.automatic_external\.as_ref\(\)\.is_some_and\(\|v\|v\.plugin_id==id&&v\.version==version&&v\.package_digest==digest\)/);
 const method=store.slice(store.indexOf('pub(crate) fn approved_route_candidate'),store.indexOf('// Internal selector seam.'));
 assert.match(method,/selected\.summary\(\)\.sha256==approved_digest[\s\S]*top_retry[\s\S]*same_top_manifest[\s\S]*ExternalActivity::make/);
 assert.doesNotMatch(method,/plugin_revision::select\(/);
 assert.ok(JSON.parse(read('src-tauri/capabilities/main-project.json')).permissions.includes('allow-activity-hot-close-transient'));
 assert.ok(!JSON.parse(read('src-tauri/capabilities/dedicated-activity.json')).permissions.includes('allow-activity-hot-close-transient'));
});

test('ordinary ZIP approval witness physically clicks the exact accessible Install CTA before real chooser',()=>{
 const html=read('src/index.html'),runner=read('scripts/prove-tauri-cooperative-route.cjs'),helper=read('scripts/tauri-route-proof-install.ps1'),smoke=read('scripts/smoke-tauri-cooperative-route.js');
 assert.match(html,/<button id="pluginManagerInstallBtn" class="primary" aria-label="安装本地插件 ZIP">安装插件<\/button>/);
 assert.match(helper,/\$Action -eq 'ClickPluginInstall'[\s\S]*\$label='安装本地插件 ZIP'/);
 assert.match(helper,/ControlTypeProperty,\[Windows\.Automation\.ControlType\]::Button[\s\S]*NameProperty,\$label/);
 assert.match(helper,/AutomationElement\]::FromPoint[\s\S]*Install-OwnsPoint \$fresh \$point\.X \$point\.Y[\s\S]*::ClickPulseManager/);
 assert.doesNotMatch(helper,/InvokePattern|\.Invoke\(/);
 assert.match(runner,/native\('ClickPluginInstall',stage\)[\s\S]*trusted-click[\s\S]*native\('PickHotZip',stage[\s\S]*native\('ConfirmShare',stage\)/);
 assert.doesNotMatch(runner,/native\('Click',stage/);
 assert.match(smoke,/event\.isTrusted[\s\S]*button===document\.querySelector\('#pluginManagerInstallBtn'\)[\s\S]*route-install-click/);
});
