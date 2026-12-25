'use strict';
// Real tab activation, Store, history, Kernel, MCP and workflow runner. Only
// rendering and the delayed, synthetic analyzer are fixtures; no user projects.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.resolve(__dirname,'..',file),'utf8');
const c={structuredClone,console,dispatchEvent(){},DKDSUI:{dialogs:{show:async()=>'delete'}}};
c.window=c;c.globalThis=c;vm.createContext(c);
for(const file of ['data/edit-memory','data/table-owner-feed','data/model','project/history','workflow/engine','host/automation-data-policy','host/studio-kernel-runtime','services/mcp-runtime']){
  const name='src/core/'+file+'.js';vm.runInContext(read(name),c,{filename:name});
}
global.DKDSStyleGate={KINDS:{RUNTIME_INLINE:'runtime-inline',CONFIG_TOKEN:'config-token'},set(){},remove(){},setToken(){}};
global.CustomEvent=class{};global.document={querySelector:s=>s==='#statusBarMessage'?{}:null};
global.d3={select(){return {};}};global.window=c;
const {DKDSData:D,DKDSKernel:K,DKDSWorkflow:W,DKDSMcpRuntime:M}=c;
const {state}=require('../src/app/modules/context');
const tabs=require('../src/app/modules/project-tabs-history'),projects=require('../src/app/modules/project-persistence');
const foundation=require('../src/app/modules/foundation'),owner=require('../src/app/modules/data-artifact-host');
const deps={projectTabs:tabs,projects,imports:{dataConsumerTargets:()=>[],ensureImportTargets:()=>[]},
  workspace:{clearMainView(){},refreshOpenAnalysisPage(){},renderAll(){},scheduleMainPlotRelayout(){}},
  windows:{publishCapabilitySnapshot(){},prewarmDedicatedPluginWindows(){}}};
for(const mod of [tabs,projects,foundation,owner])mod.configure(deps);
const events=[],pending=new Map();
let onEvent=null,calls=0;
W.configure({getProvider:()=>W.normalizeProvider('analyzer','orders.mean',{run({inputs,parameters,signal}){
  calls++;const value=inputs.input.columns[0].values[0];
  return new Promise((resolve,reject)=>pending.set(parameters.tag,{resolve,reject,signal,value}));
}}),emit:(name,event)=>{events.push({name,event});onEvent?.(name);}});
const app=read('src/app/modules/dedicated-plugin-windows.js');
K.configure({artifacts:owner.artifactHostApi,captureWorkflowScope:owner.captureWorkflowScope,
  hasProtectedProject:()=>state.artifactStore?.hasProtectedAcquisition?.()===true||state.projectTabs.some(tab=>tab.artifactStore?.hasProtectedAcquisition?.()===true),
  artifactUpsert:artifact=>{const previous=owner.artifactHostApi().get(artifact.id);return owner.projectHistoryHostApi().commitArtifactMutation({before:previous?{upserts:[previous]}:{removedIds:[artifact.id]},after:{upserts:[artifact]}});},
  artifactRemove:id=>{const previous=owner.artifactHostApi().get(id);if(!previous)return false;owner.projectHistoryHostApi().commitArtifactMutation({before:{upserts:[previous]},after:{removedIds:[id]}});return true;}});
const add=(id,value)=>D.createTable({id,columns:[{key:'sales',unit:'SGD',values:[value]}]});
const make=(id,value)=>{
  const tab=tabs.blankProjectTab();tab.projectId=id;tab.artifactStore.add(add('clean',value));state.projectTabs.push(tab);
  return tab;
};
const a=make('fixture-a',21),b=make('fixture-b',1000);
const go=tab=>tabs.switchProjectTab(tab.id);
const snapshot=tab=>JSON.stringify([D.serializeStore(tab.artifactStore),tab.artifactStore.revision(),tab.history.snapshot()]);
const args=tag=>({recipe:{id:'same-recipe',nodes:[{type:'analyzer',id:'average',provider:'orders.mean',parameters:{tag}}]},inputArtifactIds:{main:'clean'}});
const launch=(tag,context={})=>K.call('workflow.run',args(tag),{source:'ai-agent',...context});
function finish(tag,ids=['report']){
  const task=pending.get(tag);assert(task,tag);pending.delete(tag);
  const results=ids.map(id=>D.createAnalysisResult({id,summary:{value:task.value,tag}}));
  task.resolve(results.length===1?results[0]:results);
}
const blocked=code=>err=>err?.name==='AbortError'&&err.code===code;
const changed='WORKFLOW_PROJECT_CHANGED',aborted='WORKFLOW_ABORTED',conflict='WORKFLOW_OUTPUT_CHANGED';
const terminal=()=>events.filter(row=>/^workflow:(cancelled|failed|completed)$/.test(row.name));
(async()=>{
  go(a);
  for(const [tag,back] of [['A-to-B',false],['A-to-B-to-A',true]]){
    const beforeA=snapshot(a),beforeB=snapshot(b),n=terminal().length;
    const late=launch(tag);go(b);if(back)go(a);finish(tag);
    const outcome=await late.catch(error=>error);
    assert(snapshot(b)===beforeB,'A late result or undo entry was written into B');
    assert(snapshot(a)===beforeA,'An expired run wrote back to A');
    assert(blocked(changed)(outcome));assert.equal(tabs.activeProjectTab(),back?a:b);
    assert.deepEqual(terminal().slice(n).map(x=>[x.name,x.event.code]),[['workflow:cancelled',changed]]);
    go(a);
  }
  assert(app.includes('captureWorkflowScope:deps.artifacts.captureWorkflowScope'),'application must install the owner fence');
  // Delay before the handler and before any data has been read.
  let release;const n=calls;
  c.DKDSAiPresence={run:(_,args,read,work)=>new Promise(resolve=>{release=()=>resolve(work());})};
  const waiting=launch('presence');go(b);go(a);release();
  await assert.rejects(waiting,blocked(changed));assert.equal(calls,n);
  let validToken=true;
  c.DKDSCapabilities={localProxy:()=>({tools:()=>[],scopeMatches:()=>validToken})};
  const authorized=launch('authorized',{projectToken:'fixture'});validToken=false;release();
  await assert.rejects(authorized,blocked(changed));assert.equal(calls,n);
  delete c.DKDSCapabilities;
  delete c.DKDSAiPresence;

  const pre=new AbortController();pre.abort('private-abort');
  await assert.rejects(launch('pre',{signal:pre.signal}),blocked(aborted));assert.equal(calls,n);
  const ac=new AbortController(),late=launch('abort',{signal:ac.signal});
  assert.equal(pending.get('abort').signal,ac.signal);ac.abort('private-abort');finish('abort');
  await assert.rejects(late,blocked(aborted));assert(!JSON.stringify(terminal().at(-1)).includes('private-abort'));
  assert(!a.artifactStore.has('report'));assert(!b.artifactStore.has('report'));

  const response=M.handle(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',
    params:{name:K.get('workflow.run').mcpName,arguments:args('mcp')}}));
  go(b);finish('mcp');
  const denied=(await response).result;
  assert.equal(denied.isError,true);assert.equal(denied.structuredContent.code,changed);
  assert.equal(denied.structuredContent.state,'cancelled');assert(!b.artifactStore.has('report'));go(a);
  // A synchronous observer switches tabs after the provider returns but
  // before publication. The old engine incorrectly emitted completion first.
  onEvent=name=>{if(name==='workflow:node-completed')go(b);};
  const observer=launch('observer');finish('observer');await assert.rejects(observer,blocked(changed));
  onEvent=null;assert(!b.artifactStore.has('report'));go(a);
  const rejected=launch('rejected');go(b);pending.get('rejected').reject(new Error('provider-private'));
  pending.delete('rejected');await assert.rejects(rejected,blocked(changed));go(a);
  assert(!JSON.stringify(terminal().at(-1)).includes('provider-private'));
  const stale=launch('deleted');a.artifactStore.add(add('gone',4));a.artifactStore.remove('gone');
  finish('deleted',['gone']);await assert.rejects(stale,blocked(conflict));assert(!a.artifactStore.has('gone'));
  const old=launch('old'),fresh=launch('fresh');finish('fresh');await fresh;
  const after=snapshot(a);finish('old');
  await assert.rejects(old,blocked(conflict));assert.equal(snapshot(a),after);
  assert.equal(a.artifactStore.get('report').summary.tag,'fresh');
  assert.equal(a.history.snapshot().past.length,1);
  // A later explicit run can replace an existing ID. Only concurrent edits
  // after the run starts conflict. Undo must restore the original report.
  const again=launch('again');finish('again');await again;
  assert.equal(a.artifactStore.get('report').summary.tag,'again');
  assert(await a.history.undo());assert.equal(a.artifactStore.get('report').summary.tag,'fresh');
  assert(await a.history.redo());assert.equal(a.artifactStore.get('report').summary.tag,'again');

  const group=launch('group');a.artifactStore.upsert(add('last',999));const edited=snapshot(a);
  finish('group',['first','last']);await assert.rejects(group,blocked(conflict));
  assert.equal(snapshot(a),edited);assert(!a.artifactStore.has('first'));
  const invalid=launch('invalid');
  pending.get('invalid').resolve([add('uncommitted',1),{id:'bad',kind:'data.table',columns:[{key:'duplicate'},{key:'duplicate'}]}]);pending.delete('invalid');
  await assert.rejects(invalid,/Duplicate column key/);assert.equal(snapshot(a),edited);
  assert.equal(terminal().at(-1).event.stage,'publication');
  assert.equal(terminal().at(-1).name,'workflow:failed');
  const x=launch('x'),y=launch('y');finish('y',['y']);await y;finish('x',['x']);await x;
  assert(a.artifactStore.has('x'));assert(a.artifactStore.has('y'));

  const replaced=launch('reopened');
  projects.loadProjectIntoActive(projects.makeProject(),'fixture');const restored=snapshot(a);
  finish('reopened');await assert.rejects(replaced,blocked(changed));assert.equal(snapshot(a),restored);
  // Notifications happen only after the whole batch and its single undo
  // record have committed. A switch in a listener cannot split the result.
  const other=snapshot(b),count=a.history.snapshot().past.length;
  const off=a.artifactStore.onChange(()=>go(b));
  const committed=launch('multi');finish('multi',['one','two']);await committed;off();
  assert.equal(tabs.activeProjectTab(),b);assert.equal(snapshot(b),other);
  assert(a.artifactStore.has('one')&&a.artifactStore.has('two'));
  assert.equal(a.history.snapshot().past.length,count+1);
  assert.equal(await a.history.undo(),false,'inactive project history must not mutate the active project');
  assert.equal(snapshot(b),other);go(a);assert(await a.history.undo());
  assert(!a.artifactStore.has('one')&&!a.artifactStore.has('two'));
  assert(await a.history.redo());assert(a.artifactStore.has('one')&&a.artifactStore.has('two'));

  const deltas=[];
  c.electronAPI={pushActivityArtifactDelta:event=>deltas.push(event)};
  c.DKDSPlugins={events:{emit:name=>{if(name==='data:artifacts-changed')go(b);}}};
  const notify=launch('notify');finish('notify',['owner-only']);await notify;
  assert.equal(tabs.activeProjectTab(),b);assert(a.artifactStore.has('owner-only'));
  assert.equal(snapshot(b),other);assert.equal(deltas.length,0,'a source delta was sent under the new tab ID');
  delete c.electronAPI;delete c.DKDSPlugins;go(a);

  // Actual dormant-provider public MCP path. Acquisition enters the same
  // current Store via local owner history while the real analyzer is pending.
  const raw=D.createTable({id:'dkts:kxci:legacy-run',semanticType:'science.transport.iv',
    metadata:{instrument:'KI4200A',rawInstrumentResponse:true,acquisition:{runId:'legacy-run',provenance:'source'},
      dktsRun:{provenance:'kxci-native-acquisition'}},
    columns:[{key:'current',values:[-2,0,3]}]});
  const rpc=(tool,arguments_,generic=false)=>M.handle(JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',
    params:{name:generic?'kernel_call':K.get(tool).mcpName,arguments:generic?{tool,args:arguments_}:arguments_}}));
  const delayed=rpc('workflow.run',args('acquired-during'));
  owner.projectHistoryHostApi().commitArtifactMutation({before:{removedIds:[raw.id]},after:{upserts:[raw]}});
  const beforeAcquisition=snapshot(a),otherAcquisition=snapshot(b);
  finish('acquired-during',['must-not-appear']);
  assert.equal((await delayed).result.isError,true);
  assert.equal(snapshot(a),beforeAcquisition);assert.equal(snapshot(b),otherAcquisition);
  assert(!a.artifactStore.has('must-not-appear'));
  assert.equal(terminal().at(-1).event.stage,'publication');
  assert.equal(terminal().at(-1).name,'workflow:failed');
  const persisted=projects.makeProject();
  projects.loadProjectIntoActive(persisted,'fixture-archive-reopen');
  assert(a.artifactStore.hasProtectedAcquisition(raw.id));
  const archiveBefore=JSON.stringify(a.artifactStore.get(raw.id));
  const denyMcp=async(tool,arguments_,generic=false)=>{
    const result=(await rpc(tool,arguments_,generic)).result;
    assert.equal(result.isError,true);assert.match(result.content[0].text,/不能用 AI/);
  };
  await denyMcp('data.artifacts.remove',{id:raw.id});
  await denyMcp('data.artifacts.upsert',{artifact:add(raw.id,999)},true);
  await denyMcp('history.undo',{});
  await denyMcp('core.capabilities.invoke',{id:'core.project-history',method:'commitArtifactMutation',args:{after:{removedIds:[raw.id]}}},true);
  assert.equal(JSON.stringify(a.artifactStore.get(raw.id)),archiveBefore);
  const readBack=await M.handle(JSON.stringify({jsonrpc:'2.0',id:3,method:'resources/read',
    params:{uri:'dkds://artifact/'+encodeURIComponent(raw.id)}}));
  assert.equal(JSON.parse(readBack.result.contents[0].text).id,raw.id);
  assert.equal((await rpc('data.artifacts.upsert',{artifact:add('unrelated-new',1)})).result.isError,false);
  assert.equal((await rpc('data.artifacts.remove',{id:'unrelated-new'})).result.isError,false);
  assert.equal(JSON.stringify(a.artifactStore.get(raw.id)),archiveBefore);
  // Merely switching to an unrelated open tab must not acquire application-wide
  // executable authority. Ordinary table-local operations and workflows still run.
  go(b);const protectedTab=snapshot(a);
  for(const [tool,arguments_] of [
    ['plugin.package.install',{package:{}}],
    ['plugin.enable',{id:'fixture.other',enabled:true}],
    ['plugin.uninstall',{id:'fixture.other'}],
    ['core.capabilities.invoke',{id:'core.project-history',method:'commitArtifactMutation',args:{}}],
    ['runtime.automation.run',{}]
  ])await denyMcp(tool,arguments_,true);
  assert.equal((await rpc('data.artifacts.upsert',{artifact:add('ordinary-B',8)})).result.isError,false);
  assert.equal((await rpc('data.artifacts.remove',{id:'ordinary-B'})).result.isError,false);
  const ordinaryRun=rpc('workflow.run',args('ordinary-B-run'));finish('ordinary-B-run',['ordinary-B-result']);
  assert.equal((await ordinaryRun).result.isError,false);
  assert(b.artifactStore.has('ordinary-B-result'));assert.equal(snapshot(a),protectedTab);go(a);
  // Normal local history (not an AI role) is still allowed to delete and undo.
  owner.projectHistoryHostApi().commitArtifactMutation({before:{upserts:[a.artifactStore.get(raw.id)]},after:{removedIds:[raw.id]}});
  assert(!a.artifactStore.has(raw.id));assert(await a.history.undo());
  assert.equal(JSON.stringify(a.artifactStore.get(raw.id)),archiveBefore);
  assert(a.artifactStore.hasProtectedAcquisition(raw.id));assert(await a.history.redo());assert(!a.artifactStore.has(raw.id));

  // Closing the last tab reuses the visible tab ID, not its owner lifetime.
  await tabs.closeProjectTab(b.id);
  const closing=launch('close');await tabs.closeProjectTab(a.id);const replacement=tabs.activeProjectTab();
  assert.notEqual(replacement,a);assert.equal(replacement.id,a.id);
  const empty=snapshot(replacement);finish('close');await assert.rejects(closing,blocked(changed));
  assert.equal(snapshot(replacement),empty);assert.equal(pending.size,0);
  console.log('Workflow owner PASS: A/B/A, delayed dispatch, abort, MCP, replaced Store, reused tab ID, same-ID conflict, batch undo and post-commit listeners.');
})().finally(()=>{for(const timer of tabs.projectDirtyTimers.values())clearTimeout(timer);}).catch(err=>{console.error(err);process.exitCode=1;});
