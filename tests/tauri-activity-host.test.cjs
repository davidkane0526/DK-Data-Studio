'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createTransfer}=require('../src/app/modules/tauri-activity-project');
const modelWindow={};
const modelContext=vm.createContext({window:modelWindow});
for(const name of ['edit-memory','artifact-store','model'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/core/data',name+'.js'),'utf8'),modelContext);
const model=modelWindow.DKDSData;
const ownerSource=fs.readFileSync(path.join(__dirname,'../src/core/host/tauri-activity-host.js'),'utf8');
const childSource=fs.readFileSync(path.join(__dirname,'../src/core/host/tauri-activity-child-host.js'),'utf8');
const json=data=>JSON.parse(JSON.stringify(data));
function fixture(page,invoke,{enabled=false,hostname='tauri.localhost',realTimers=false,clock=null}={}){
  const clicks=new Map(),document={documentElement:{dataset:{dkdsTauriTop:enabled?'enabled':''}},body:{inert:false},addEventListener:(name,fn)=>clicks.set(name,fn)},queue=[];
  const window={DKDSNativeProductPolicy:require('../src/product/native-analysis-policy'),location:{protocol:'http:',hostname,pathname:page},__TAURI__:{core:{invoke}},crypto:{randomUUID:()=> 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'}};
  vm.runInNewContext(page==='/src/plugin-window/index.html'?childSource:ownerSource,{window,document,setTimeout:realTimers?setTimeout:fn=>queue.push(fn),...(clock?{Date:{now:clock}}:{})});
  return {window,document,host:window.DKDSTauriActivityHost,poll:()=>queue.shift()(),clickImport:(trusted=true,match=true)=>clicks.get('click')?.({type:'click',isTrusted:trusted,target:{closest:()=>match?{}:null}})};
}

test('native TOP bridge is local and default-off in the owner',async()=>{
  const calls=[],invoke=name=>calls.push(name);
  assert.equal(fixture('/src/index.html',invoke,{hostname:'example.org'}).host,undefined);
  assert.equal(fixture('/wrong.html',invoke).host,undefined);
  const {window,host}=fixture('/src/index.html',invoke);
  assert.equal(window.electronAPI,undefined);
  assert.equal(await host.connect({projectTabId:'p'},()=>true),false);
  assert.deepEqual(calls,[]);
});

test('main and child bridge scripts reject each other and foreign documents before installing or invoking',()=>{
  const calls=[],invoke=(...args)=>calls.push(args);
  for(const [source,pathname] of [[ownerSource,'/src/plugin-window/index.html'],[childSource,'/src/index.html'],[ownerSource,'/foreign.html'],[childSource,'/foreign.html']]){
    const window={location:{protocol:'http:',hostname:'tauri.localhost',pathname},__TAURI__:{core:{invoke}}};
    vm.runInNewContext(source,{window});
    assert.equal(window.DKDSTauriActivityHost,undefined);
  }
  assert.deepEqual(calls,[]);
});
test('opened project stays locked until owner acknowledges final state; retry is idempotent',async()=>{
  const sent=[],snapshot={projectTabId:'tab-a'},draft=[];
  const states=[{state:'pending',token:'t1',snapshot},{state:'pending',token:'t1',snapshot},{state:'closed'}];
  let ack=0;
  const {host,poll}=fixture('/src/index.html',async(name,payload)=>{
    sent.push(json([name,payload]));
    if(name==='activity_window_open')return {label:'top-example',reused:false};
    if(name==='activity_window_take_snapshot')return states.shift();
    if(name==='activity_window_ack_snapshot'&&!ack++)throw new Error('fixture lost reply');
  },{enabled:true});
  const opening=host.connect(snapshot,row=>{draft.push(row);return true;});
  assert.equal(host.hasTab('tab-a'),true);
  await opening;
  await poll();await poll();
  assert.equal(host.hasSessions(),true);
  assert.deepEqual(draft,[snapshot]);
  assert.deepEqual(sent.filter(row=>row[0]==='activity_window_ack_snapshot').map(row=>row[1]),
    [{label:'top-example',token:'t1',applied:true},{label:'top-example',token:'t1',applied:true}]);
  await poll();
  assert.equal(host.hasSessions(),false);
});

test('child export sends only final plugin slice and new persistent artifacts',async()=>{
  const reports=[],calls=[];
  const {host,document}=fixture('/src/plugin-window/index.html',async(name,payload)=>{
    calls.push(json([name,payload]));
    if(name==='activity_window_bootstrap')return {artifactSnapshot:[{id:'saved'}]};
  });
  await host.getActivityWindowBootstrap();
  await host.markActivityWindowReady();
  let snapshot;
  host.configureClose(()=>snapshot,value=>reports.push(value));
  const data=host.protectArtifacts({publish:row=>row.id,remove:id=>id});
  assert.throws(()=>data.publish({id:'saved'}),/已有工程数据/);
  assert.throws(()=>data.remove('saved'),/已有工程数据/);
  assert.equal(data.publish({id:'new'}),'new');
  snapshot={pluginState:{x:1},project:{host:{secret:'not sent'}},artifactDelta:{upserts:[{id:'saved'}],removedIds:[]},final:true};
  assert.equal(await host.requestClose(),false);
  assert.equal(document.body.inert,false);
  assert.deepEqual(calls.at(-1),['activity_window_control',{action:'cancel-close'}]);
  snapshot={...snapshot,artifactDelta:{upserts:[{id:'new'},{id:'transient',transient:true}],removedIds:['discarded-child-draft']}};
  assert.equal(await host.requestClose(),true);
  assert.equal(document.body.inert,true);
  assert.throws(()=>data.publish({id:'later'}),/正在提交/);
  assert.deepEqual(calls.at(-1),['activity_window_submit_snapshot',{snapshot:{
    pluginState:{x:1},artifactDelta:{upserts:[{id:'new'}],removedIds:[]},final:true
  }}]);
  host.rejectClose();
  assert.equal(document.body.inert,false);
  assert.equal(reports.length,2);
});

function transferFixture(){
  const row=(id)=>model.createSeries({id,x:[0,1],y:[2,NaN]});
  const store=model.createStore([row('existing')]),tab={id:'tab-a'};
  let current={value:'base'},live=true,changes=0;
  const transfer=createTransfer({tab,store,pluginId:'plug',activityId:'act',baseline:current,
    stillBound:()=>live,readPluginState:()=>current,model,commitPluginState:next=>{current=next;},changed:()=>changes++});
  const make=(overrides={})=>({projectTabId:'tab-a',activityId:'act',pluginId:'plug',persistence:'project',
    final:true,pluginState:{value:'draft'},artifactDelta:{upserts:[row('new')],removedIds:[]},...overrides});
  return {row,store,make,transfer,get:()=>({current,changes}),set:value=>{current=value;},unbind:()=>{live=false;}};
}

test('owner rejects foreign scope, conflicting plugin edits, overwrite and deletion before applying any artifact',()=>{
  const f=transferFixture();
  assert.throws(()=>f.transfer(f.make({projectTabId:'other'})),/不属于/);
  assert.throws(()=>f.transfer(f.make({artifactDelta:{upserts:[f.row('new'),f.row('existing')],removedIds:[]}})),/数据标识/);
  assert.throws(()=>f.transfer(f.make({artifactDelta:{upserts:[],removedIds:['existing']}})),/不能删除/);
  f.set({value:'owner'});
  assert.throws(()=>f.transfer(f.make()),/都修改/);
  assert.equal(f.store.has('new'),false);
  f.unbind();
  assert.throws(()=>f.transfer(f.make()),/已更换/);
});

test('owner prevalidates complete final draft and appends without data corruption',()=>{
  const f=transferFixture();
  assert.equal(f.transfer(json(f.make())),true);
  assert.deepEqual(f.get(),{current:{value:'draft'},changes:1});
  assert.equal(f.store.size(),2);
  assert.equal(Number.isNaN(f.store.get('new').y[1]),true);
  assert.equal(Number.isNaN(f.store.get('existing').y[1]),true);
});

test('the child can load only a safe URL from its native ZIP script base',async()=>{
  const f=fixture('/src/plugin-window/index.html',async()=>{});
  const added=[];
  f.window.addEventListener=f.window.removeEventListener=()=>{};
  f.document.createElement=()=>({remove(){}});
  f.document.head={appendChild(script){added.push(script);script.onload();}};
  const base='http://dkds-plugin.localhost/'+'c'.repeat(48)+'/';
  assert.equal(await f.host.loadPackageScript(base,'scripts/support.js'),'scripts/support.js');
  assert.equal(added[0].crossOrigin,'anonymous');
  assert.equal(added[0].src,base+'scripts/support.js');
  assert.equal(added[0].textContent,undefined);
  assert.throws(()=>f.host.loadPackageScript(base,'../plugin.js'),/无效/);
  assert.throws(()=>f.host.loadPackageScript(base,'script.png'),/无效/);
  assert.throws(()=>f.host.loadPackageScript('https://tauri.localhost/', 'plugin.js'),/无效/);
  assert.equal(fixture('/src/index.html',async()=>{}).host.loadPackageScript,undefined);
});

test('live owner waits for child acknowledgement, never resends acknowledged data, and reads its bound source',async()=>{
  const delivered=[];
  let native={state:'open',ownerArtifactAck:0,canSendOwnerArtifact:true};
  let revision=4,source=[{id:'original'}];
  const {host,poll}=fixture('/src/index.html',async(name,args)=>{
    if(name==='activity_window_open')return {label:'native'};
    if(name==='activity_window_take_snapshot')return native;
    if(name==='activity_window_push_owner_artifact'){
      delivered.push(json(args));
      native={...native,canSendOwnerArtifact:false};
      throw new Error('Simulated lost push response, after native accepted it');
    }
  },{enabled:true});
  await host.connect({projectTabId:'bound',artifactRevision:4,artifactSnapshot:source.slice()},
    ()=>false,()=>{},(known,seen)=>revision===seen?null:{revision,artifact:source.find(row=>!known.has(row.id))});
  await poll();assert.equal(delivered.length,0);
  revision++;source=[...source,{id:'owner-added'}];
  await poll();await poll();
  assert.deepEqual(delivered,[{label:'native',sequence:1,artifact:{id:'owner-added'}}]);
  native={...native,ownerArtifactAck:1,canSendOwnerArtifact:true};
  await poll();await poll();
  assert.equal(delivered.length,1);
});

test('live child keeps a colliding draft, retries without acknowledging it, and protects accepted data',async()=>{
  const seen=[],reports=[];
  const local=new Map([['child-local',7],['later',99]]);
  let response={sequence:1,artifact:{id:'later',value:4}};
  const {host,poll}=fixture('/src/plugin-window/index.html',async(name,args)=>{
    if(name==='activity_window_bootstrap')return {artifactSnapshot:[{id:'original'}]};
    if(name==='activity_window_pull_owner_artifact'){seen.push(args.applied);return response;}
  });
  host.configureClose(()=>({final:true}),message=>reports.push(message));
  await host.getActivityWindowBootstrap();
  await host.markActivityWindowReady(row=>{
    if(local.has(row.id))throw new Error('same ID');
    local.set(row.id,row.value);
  });
  const api=host.protectArtifacts({remove:id=>local.delete(id)});
  await poll();await poll();
  assert.equal(local.get('later'),99);
  assert.equal(reports.length,1);
  assert.equal(api.remove('later'),true);
  await poll();
  assert.equal(local.get('later'),4);
  assert.equal(local.get('child-local'),7);
  assert.throws(()=>api.remove('later'),/已有工程数据/);
  response=null;
  await poll();
  assert.deepEqual(seen,[0,0,0,1]);
});

test('native owner send and child receive are explicitly registered with non-overlapping window permissions',()=>{
  const read=file=>fs.readFileSync(path.join(__dirname,'../src-tauri',file),'utf8');
  const owner=JSON.parse(read('capabilities/main-project.json')),child=JSON.parse(read('capabilities/dedicated-activity.json'));
  const build=read('build.rs'),handlers=read('src/main.rs');
  for(const [verb,allowed,forbidden] of [['push',owner,child],['pull',child,owner]]){
    const name='activity_window_'+verb+'_owner_artifact';
    assert.ok(build.includes('"'+name+'"'),name+' missing from app manifest');
    assert.ok(handlers.includes('activity_windows::'+name),name+' missing from native handlers');
    const grant='allow-'+name.replaceAll('_','-');
    assert.ok(allowed.permissions.includes(grant),grant+' missing on intended window');
    assert.ok(!forbidden.permissions.includes(grant),grant+' granted to wrong window');
  }
});

test('parallel TOP slots remain locked separately and reuse cannot steal the original transfer',async()=>{
  const resumes=[],states=new Map(),changes=[];
  const {host,poll}=fixture('/src/index.html',async (name,payload)=>{
    if(name==='activity_window_open')return new Promise(resolve=>resumes.push(resolve));
    if(name==='activity_window_take_snapshot')return states.get(payload.label)||{state:'open'};
    if(name==='activity_window_ack_snapshot')return;
  },{enabled:true});
  const a=host.connect({projectTabId:'tab-A'},change=>{changes.push(['A',change]);return true;});
  const duplicate=host.connect({projectTabId:'tab-A'},()=>{throw Error('duplicate stole first transfer');});
  const b=host.connect({projectTabId:'tab-B'},change=>{changes.push(['B',change]);return true;});
  resumes[1]({label:'child-A',reused:true});await duplicate;
  assert.equal(host.hasTab('tab-A'),true);
  resumes[2]({label:'child-B',reused:false});await b;
  resumes[0]({label:'child-A',reused:false});await a;
  assert.equal(host.hasTab('tab-A'),true);
  assert.equal(host.hasTab('tab-B'),true);
  states.set('child-B',{state:'pending',token:'draft-B',snapshot:'draft only B'});
  states.set('child-A',{state:'pending',token:'draft-A',snapshot:'draft only A'});
  await poll();await poll();
  assert.deepEqual(changes,[['B','draft only B'],['A','draft only A']]);
  states.set('child-A',{state:'closed'});
  await poll();await poll();
  assert.equal(host.hasTab('tab-A'),false);
  assert.equal(host.hasTab('tab-B'),true);
  assert.equal(host.hasSessions(),true);
});

test('tab capture and restore detach plugin slices that reuse mutable model objects',()=>{
  const modelChannels={Vd:{params:{voltageMax:4.5}}};
  const first={id:'a',pluginState:{},mainView:{},dirty:true},second={id:'b',pluginState:{},mainView:{},dirty:true};
  const state={projectTabs:[first,second],activeProjectTabId:'a',artifactStore:{},mainView:{}};
  const window={DKDSData:{createStore:()=>({})},DKDSPlugins:{project:{
    serialize:()=>({pulse:{channels:modelChannels}}),
    restore:next=>{if(next.pulse){modelChannels.Vd=next.pulse.channels.Vd;modelChannels.Vd.params.voltageMax=9;}}
  }}};
  const module={exports:{}};
  function requireLocal(name){if(name==='./context')return {state};if(name==='./foundation')return {};
    if(name==='./lan-owner-projection')return require('../src/app/modules/lan-owner-projection');
    throw Error(name);}
  const code=fs.readFileSync(path.join(__dirname,'../src/app/modules/project-tabs-history.js'),'utf8');
  vm.runInNewContext(code,{module,window,require:requireLocal,structuredClone,setTimeout:()=>0,clearTimeout:()=>{}});
  module.exports.captureActiveProjectTab();
  modelChannels.Vd.params.voltageMax=5.5;
  assert.equal(first.pluginState.pulse.channels.Vd.params.voltageMax,4.5);
  state.activeProjectTabId='b';
  module.exports.captureActiveProjectTab();
  assert.equal(second.pluginState.pulse.channels.Vd.params.voltageMax,5.5);
  state.activeProjectTabId='a';
  module.exports.mountProjectTab(first);
  assert.equal(modelChannels.Vd.params.voltageMax,9);
  assert.equal(first.pluginState.pulse.channels.Vd.params.voltageMax,4.5);
  assert.equal(second.pluginState.pulse.channels.Vd.params.voltageMax,5.5);
});

test('owner checkpoint applies only once, requests save only once, and stays open',async()=>{
  const calls=[],applied=[];
  const snapshot={projectTabId:'tab-a',pluginState:{layout:2},artifactDelta:{upserts:[{id:'new'}],removedIds:[]},final:false,save:true};
  let ack=0,saves=0;
  const {host,poll}=fixture('/src/index.html',async(name,args)=>{
    if(name==='activity_window_open')return {label:'owned'};
    if(name==='activity_window_take_snapshot')return {state:'checkpoint',token:'native',snapshot};
    if(name==='activity_window_ack_checkpoint'){calls.push(json(args));if(!ack++)throw Error('lost response');}
  },{enabled:true});
  await host.connect({projectTabId:'tab-a'},row=>{applied.push(row);return true;},()=>{},null,async()=>{saves++;return 'saved';});
  await poll();await poll();
  assert.equal(host.hasTab('tab-a'),true);
  assert.equal(applied.length,1);assert.equal(saves,1);
  assert.deepEqual(calls,[{label:'owned',token:'native',applied:true,saved:true},{label:'owned',token:'native',applied:true,saved:true}]);
});
test('checkpoint advances the baseline for manual layout changes but cannot overwrite saved measurements',()=>{
  const f=transferFixture();
  assert.equal(f.transfer(f.make({final:false,pluginState:{value:'manual-layout-1'}})),true);
  assert.equal(f.transfer(f.make({final:false,pluginState:{value:'manual-layout-2'},artifactDelta:{upserts:[f.row('later')],removedIds:[]}})),true);
  assert.equal(f.store.size(),3);
  assert.throws(()=>f.transfer(f.make({final:false,artifactDelta:{upserts:[f.row('new')],removedIds:[]}})),/数据标识/);
  f.set({value:'owner-layout'});
  assert.throws(()=>f.transfer(f.make({final:false,pluginState:{value:'manual-layout-3'},artifactDelta:{upserts:[],removedIds:[]}})),/都修改/);
});
test('child consumes non-final checkpoint receipt before closing, keeping saved data protected',async()=>{
  const calls=[],acked=[];
  const {host}=fixture('/src/plugin-window/index.html',async(name,args)=>{
    calls.push(json([name,args]));
    if(name==='activity_window_bootstrap')return {artifactSnapshot:[{id:'prior'}]};
    if(name==='activity_window_submit_checkpoint')return args.nonce;
    if(name==='activity_window_checkpoint_result')return {applied:true,saved:true,closeRequested:args.consume};
  });
  await host.getActivityWindowBootstrap();await host.markActivityWindowReady();
  host.configureCheckpoint(()=>({pluginState:{layout:1},artifactDelta:{upserts:[{id:'new'}],removedIds:[]}}),rows=>acked.push(...rows));
  await host.requestCheckpoint(true);
  assert.equal(acked.length,1);
  assert.deepEqual(calls.filter(row=>row[0]==='activity_window_checkpoint_result').map(row=>row[1]),[
    {token:'aaaaaaaaaaaa4aaaaaaaaaaaaaaaaaaa',consume:false},{token:'aaaaaaaaaaaa4aaaaaaaaaaaaaaaaaaa',consume:true}
  ]);
  assert.deepEqual(calls.at(-1),['activity_window_control',{action:'close'}]);
  assert.throws(()=>host.protectArtifacts({remove:id=>id}).remove('new'),/已有工程数据/);
});

test('only exact native generated owner sees its own consumed archive acknowledgements',async()=>{
  const id='generated.workflow.workflow.cooperative',old=id+'.archive.run-1',next=id+'.archive.run-2';
  const spec={source:'external',pluginId:id,packageManifest:{id,pluginType:'tool',workspace:{routeOnly:true},capabilities:['top.cooperative-pure-table.v1']}};
  let host,consumed=false;
  ({host}=fixture('/src/plugin-window/index.html',async(name,args)=>{
    if(name==='activity_window_bootstrap')return {pluginWindow:spec,artifactSnapshot:[{id:old},{id:'other.private'}]};
    if(name==='activity_window_submit_checkpoint')return args.nonce;
    if(name==='activity_window_checkpoint_result'){
      if(args.consume){assert.equal(host.ownerArchiveAcknowledged(next),false,'native receipt still locked until consumed');consumed=true;}
      return {applied:true,saved:false,closeRequested:false};
    }
  }));
  assert.equal(host.ownerArchiveAcknowledged(old),false);
  await host.getActivityWindowBootstrap();await host.markActivityWindowReady();
  assert.equal(host.ownerArchiveAcknowledged(old),true);assert.equal(host.ownerArchiveAcknowledged('other.private'),false);
  assert.equal(host.ownerArchiveAcknowledged(next),false);
  const api=host.protectArtifacts({publish:r=>r.id});
  assert.equal(api.ownerArchiveAcknowledged,undefined,'not exported to generic artifact batch API');
  assert.throws(()=>api.publish({id:old}),/已有工程数据/);
  host.configureCheckpoint(()=>({pluginState:{result:next},artifactDelta:{upserts:[{id:next}],removedIds:[]}}),()=>{});
  await host.requestCheckpoint(false);assert.equal(consumed,true);assert.equal(host.ownerArchiveAcknowledged(next),true);
  assert.throws(()=>api.publish({id:next}),/已有工程数据/);
  const ordinary=fixture('/src/plugin-window/index.html',async name=>name==='activity_window_bootstrap'?{pluginWindow:{...spec,packageManifest:{...spec.packageManifest,capabilities:[]}},artifactSnapshot:[{id:old}]}:undefined).host;
  await ordinary.getActivityWindowBootstrap();await ordinary.markActivityWindowReady();assert.equal(ordinary.ownerArchiveAcknowledged(old),false);
});

test('automatic checkpoint cannot request native file save and checkpoint grants stay separate',async()=>{
  const calls=[],view={state:'checkpoint',token:'token',snapshot:{projectTabId:'tab-a',final:false,save:false,artifactDelta:{upserts:[],removedIds:[]}}};
  const {host,poll}=fixture('/src/index.html',async(name,args)=>{
    if(name==='activity_window_open')return {label:'owner'};
    if(name==='activity_window_take_snapshot')return view;
    if(name==='activity_window_ack_checkpoint')calls.push(json(args));
  },{enabled:true});
  await host.connect({projectTabId:'tab-a'},()=>true,()=>{},null,()=>{throw Error('automatic save must not run');});
  await poll();
  assert.deepEqual(calls,[{label:'owner',token:'token',applied:true,saved:false}]);
  const owner=JSON.parse(fs.readFileSync(path.join(__dirname,'../src-tauri/capabilities/main-project.json'),'utf8'));
  const child=JSON.parse(fs.readFileSync(path.join(__dirname,'../src-tauri/capabilities/dedicated-activity.json'),'utf8'));
  for(const grant of ['allow-activity-window-submit-checkpoint','allow-activity-window-checkpoint-result']){
    assert.ok(child.permissions.includes(grant));assert.ok(!owner.permissions.includes(grant));
  }
  assert.ok(owner.permissions.includes('allow-activity-window-ack-checkpoint'));
  assert.ok(!child.permissions.includes('allow-activity-window-ack-checkpoint'));
});
test('explicit TOP save persists its owning inactive tab, never the selected unrelated project',async()=>{
  const a={id:'a',projectId:'project-a',projectPath:'A.dkds.json',artifactStore:{artifacts:[{id:'old-A'}]},pluginState:{p:{layout:'A'}}};
  const b={id:'b',projectId:'project-b',projectPath:'B.dkds.json',artifactStore:{artifacts:[{id:'new-B'}]},pluginState:{p:{layout:'B'}}};
  const state={projectTabs:[a,b],artifactStore:a.artifactStore,projectPath:a.projectPath};
  const writes=[],clean=[],module={exports:{}};
  const window={DKDSData:{serializeStore:store=>({schema:2,artifacts:store.artifacts})},
    DKDSPlugins:{project:{serialize:()=>a.pluginState}},
    DKDSTauriProjectHost:{saveProject:async request=>{writes.push(json(request));return request.path;}}};
  const context={window,module,require:name=>{
    if(name==='./context')return {state,$:()=>null};
    if(name==='./foundation')return {projectBaseName:p=>p,setStatus:()=>{}};
    throw Error(name);
  }};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/app/modules/project-persistence.js'),'utf8'),context);
  module.exports.configure({projectTabs:{activeProjectTab:()=>a,captureProjectCheckpoint:tab=>({id:tab.id}),markProjectClean:tab=>clean.push(tab.id),renderProjectTabs(){}}});
  assert.equal(await module.exports.saveProject({tab:b,mode:'current'}),'B.dkds.json');
  assert.equal(writes.length,1);assert.equal(writes[0].path,'B.dkds.json');
  assert.deepEqual(writes[0].project.dataModel.artifacts,[{id:'new-B'}]);
  assert.equal(writes[0].project.plugins.p.layout,'B');
  assert.equal(writes[0].project.host.projectId,'project-b');
  assert.equal(a.projectPath,'A.dkds.json');assert.deepEqual(clean,['b']);
});

test('lost submit and consume responses replay the identical nonce and payload, not a second merge',async()=>{
  const submits=[],results=[],acked=[];
  let consume=0;
  const {host}=fixture('/src/plugin-window/index.html',async(name,args)=>{
    if(name==='activity_window_bootstrap')return {artifactSnapshot:[]};
    if(name==='activity_window_submit_checkpoint'){submits.push(json(args));throw Error('response lost after native submit');}
    if(name==='activity_window_checkpoint_result'){
      results.push(json(args));
      if(args.consume&&++consume<3)throw Error('consumption response lost');
      return {applied:true,saved:true,closeRequested:false};
    }
  },{realTimers:true});
  await host.getActivityWindowBootstrap();await host.markActivityWindowReady();
  host.configureCheckpoint(()=>({pluginState:{layout:1},artifactDelta:{upserts:[{id:'new'}],removedIds:[]}}),rows=>acked.push(...rows));
  await host.requestCheckpoint(true);
  assert.equal(submits.length,3);
  assert.ok(submits.every(row=>JSON.stringify(row)===JSON.stringify(submits[0])));
  assert.equal(submits[0].sequence,1);
  assert.equal(acked.length,1);
  assert.equal(results.filter(row=>row.consume).length,3);
  assert.ok(results.every(row=>row.token===submits[0].nonce));
});
test('unavailable receipt retains data and resumes exact checkpoint rather than opening another save',async()=>{
  const submits=[],acked=[],reports=[];
  let unavailable=true;
  const {host}=fixture('/src/plugin-window/index.html',async(name,args)=>{
    if(name==='activity_window_bootstrap')return {artifactSnapshot:[]};
    if(name==='activity_window_submit_checkpoint'){submits.push(json(args));return args.nonce;}
    if(name==='activity_window_checkpoint_result'){
      if(unavailable)throw Error('transport unavailable');
      return {applied:true,saved:true,closeRequested:false};
    }
  },{realTimers:true});
  await host.getActivityWindowBootstrap();await host.markActivityWindowReady();
  host.configureClose(()=>({final:true}),message=>reports.push(message));
  host.configureCheckpoint(()=>({pluginState:{layout:1},artifactDelta:{upserts:[{id:'new'}],removedIds:[]}}),rows=>acked.push(...rows));
  const data=host.protectArtifacts({remove:id=>id});
  await host.requestCheckpoint(true);
  assert.equal(acked.length,0);assert.throws(()=>data.remove('new'),/已有工程数据/);
  assert.ok(reports.some(text=>text.includes('保留原检查点')));
  unavailable=false;
  await host.requestCheckpoint(true);
  assert.equal(submits.length,1);assert.equal(acked.length,1);
  assert.throws(()=>data.remove('new'),/已有工程数据/);
});

test('owner import opens only the original bound tab callback, exactly once despite lost acknowledgment',async()=>{
  const calls=[],scope={consumerId:'plugin-B',label:'B',icon:'◇',accepts:['data.table']};
  const request={projectTabId:'B',activityId:'activity-B',pluginId:'plugin-B',scope};
  let ack=0,opened=[];
  const {host,poll}=fixture('/src/index.html',async(name,payload)=>{
    if(name==='activity_window_open')return {label:'child-'+payload.request.projectTabId};
    if(name==='activity_window_take_snapshot')return payload.label==='child-B'?{state:'owner-import',token:'native',request}:{state:'open'};
    if(name==='activity_window_ack_owner_import'){calls.push(json(payload));if(!ack++)throw Error('lost response');}
  },{enabled:true});
  await host.connect({projectTabId:'A'},()=>true,()=>{},null,null,row=>{opened.push(['A',row]);return true;});
  await host.connect({projectTabId:'B'},()=>true,()=>{},null,null,row=>{opened.push(['B',row]);return true;});
  await poll();await poll();await poll();await poll();
  assert.deepEqual(opened,[['B',request]]);
  assert.deepEqual(calls,[{label:'child-B',token:'native',applied:true},{label:'child-B',token:'native',applied:true}]);
});
test('child owner import consumes one trusted Core CTA, sends no target or file seeds',async()=>{
  const calls=[];
  const {host,clickImport}=fixture('/src/plugin-window/index.html',async(name,args)=>{
    calls.push(json([name,args]));
    if(name==='activity_window_bootstrap')return {artifactSnapshot:[]};
    if(name==='activity_window_request_owner_import')return args.nonce;
    if(name==='activity_window_owner_import_result')return {applied:true,closeRequested:false};
  });
  await host.getActivityWindowBootstrap();await host.markActivityWindowReady();
  const options={source:'workbench-action',consumerId:'foreign',files:[{path:'sensitive'}]};
  assert.equal(await host.requestOwnerImport(options),false);
  clickImport(false);assert.equal(await host.requestOwnerImport(options),false);
  clickImport(true,false);assert.equal(await host.requestOwnerImport(options),false);
  clickImport();assert.equal(await host.requestOwnerImport({...options,source:'smb'}),false);
  clickImport();assert.equal(await host.requestOwnerImport(options),true);
  assert.equal(await host.requestOwnerImport(options),false);
  const submissions=calls.filter(row=>row[0]==='activity_window_request_owner_import');
  assert.equal(submissions.length,1);
  assert.deepEqual(Object.keys(submissions[0][1]).sort(),['nonce','sequence']);
  assert.deepEqual(calls.filter(row=>row[0]==='activity_window_owner_import_result').map(row=>row[1].consume),[false,true]);
});

test('cooperative ordinary child owner dispatch uses native support marker and retries reply without replaying controller',async()=>{
  const owner={pluginId:'external.cooperative.tool',ownerId:'tab',projectId:'p',tabId:'tab',activityId:'act',sessionId:'top',documentGeneration:'g',version:'1.0.0'};
  const job={ticket:'t',operation:'prepare',owner,args:{owner}};
  const receipts=[],calls=[];let lost=true;
  const {host,poll}=fixture('/src/plugin-window/index.html',async(name,payload)=>{
    if(name==='activity_window_bootstrap')return {pluginWindow:{pluginId:owner.pluginId},hotUpdateOwnerSupported:true};
    if(name==='activity_window_ready')return true;
    if(name==='activity_hot_take')return {scope:{owner,checkpointIdle:true},job};
    if(name==='activity_hot_reply'){receipts.push(json(payload));if(lost){lost=false;throw Error('lost reply');}return true;}
  });
  assert.equal(host.currentHotUpdateOwner(),null);
  host.configureHotUpdateOwner({
    prepare(request){calls.push(json(request));assert.equal(host.currentHotUpdateOwner().checkpointIdle,true);assert.equal(host.currentHotUpdateOwner().owner.documentGeneration,'g');return {ready:true,owner,leaseId:'lease'};},
    checkpoint(){throw Error('wrong operation');},verifyCheckpoint(){throw Error('wrong operation');},release(){throw Error('wrong operation');}
  });
  await host.getActivityWindowBootstrap();await host.markActivityWindowReady();
  await poll();await poll();
  assert.equal(calls.length,1);assert.deepEqual(receipts[0],receipts[1]);
  assert.equal(host.currentHotUpdateOwner(),null);
});
test('ordinary main Core registry can attach once without initiating native update',()=>{
  const calls=[],{host}=fixture('/src/index.html',name=>calls.push(name),{enabled:true});
  assert.equal(host.configureMainWorkspaceHotUpdate({}),false);
  const registry=Object.fromEntries(['stage','verify','commit','rollback','current','pending'].map(k=>[k,()=>{throw Error('must not run at registration');}]));
  assert.equal(host.configureMainWorkspaceHotUpdate(registry),true);
  assert.equal(host.configureMainWorkspaceHotUpdate(registry),false);
  assert.deepEqual(calls,[]);
});
test('main route witness is exact to the owning callback, not an unrelated project',async()=>{
  const {host}=fixture('/src/index.html',async(name,args)=>{
    if(name==='activity_window_open')return {label:args.request.projectTabId,reused:false};
  },{enabled:true});
  const old={sessionId:'bound',pluginId:'external.ordinary',projectId:'p',tabId:'bound',activityId:'a'};
  let bound={projectId:'p',projectTabId:'bound',pluginId:'external.ordinary',activityId:'a',artifactRevision:4,artifactSnapshot:[{id:'prior',y:[1,2]}],pluginState:{v:1}};
  let sibling=1;
  await host.connect({projectTabId:'bound'},()=>true,()=>{},null,null,null,()=>bound,()=>({projectId:bound.projectId,projectTabId:bound.projectTabId,pluginId:bound.pluginId,activityId:bound.activityId,artifactRevision:bound.artifactRevision,pluginState:bound.pluginState}));
  await host.connect({projectTabId:'sibling'},()=>true,()=>{},null,null,null,()=>({pluginState:sibling}),()=>({pluginState:sibling}));
  const witness=host.captureMainWorkspaceRoute({previousOwner:old,owner:{...old,sessionId:'candidate'}});
  assert.equal(witness.verify(),true);
  sibling=2;assert.equal(witness.verify(),true);
  bound={...bound,artifactRevision:5,artifactSnapshot:[{id:'prior',y:[0,2]}]};assert.equal(witness.verify(),false);
  assert.equal(host.captureMainWorkspaceRoute({previousOwner:{...old,projectId:'other'},owner:{...old,sessionId:'candidate'}}),null);
});
test('main hot owner transport uses exact native document token and label',async()=>{
  const owner={sessionId:'top-example',documentGeneration:'g'},seen=[];
  const {host}=fixture('/src/index.html',async(name,args)=>{
    seen.push(json([name,args]));
    if(name==='activity_window_open')return {label:'top-example',reused:false};
    if(name==='activity_hot_main_scope')return 'doc';
    if(name==='activity_hot_current')return {owner,checkpointIdle:true};
    if(name==='activity_hot_request')return 'ticket';
    if(name==='activity_hot_result')return false;
  },{enabled:true});
  await host.connect({projectTabId:'tab'},()=>true);
  assert.deepEqual(json(await host.hotOwnerCurrent('top-example')),{owner,checkpointIdle:true});
  await assert.rejects(host.hotOwnerRequest('top-example',{sessionId:'wrong'},'prepare',{owner}),/归属无效/);
  assert.equal(await host.hotOwnerRequest('top-example',owner,'verify-checkpoint',{owner}),false);
  assert.deepEqual(seen.filter(row=>row[0]==='activity_hot_result').at(-1)[1],{label:'top-example',ticket:'ticket',documentToken:'doc'});
});

test('lost main request and result responses replay only the exact native transaction',async()=>{
  const owner={sessionId:'top-example',documentGeneration:'g'},requests=[],results=[];
  let accepted=false,delivered=false;
  const {host,poll}=fixture('/src/index.html',async(name,args)=>{
    if(name==='activity_window_open')return {label:'top-example',reused:false};
    if(name==='activity_window_take_snapshot')return {state:'closed'};
    if(name==='activity_hot_main_scope')return 'doc';
    if(name==='activity_hot_current')return {owner,checkpointIdle:true};
    if(name==='activity_hot_request'){requests.push(json(args));if(!accepted){accepted=true;throw Error('response lost');}return 'native-ticket';}
    if(name==='activity_hot_result'){results.push(json(args));if(!delivered){delivered=true;throw Error('result response lost');}return {ready:true,owner,leaseId:'lease'};}
  },{enabled:true});
  await host.connect({projectTabId:'tab'},()=>true);
  await host.hotOwnerCurrent('top-example');
  let settled=false,value;
  const flight=host.hotOwnerRequest('top-example',owner,'prepare',{owner}).then(v=>{settled=true;value=v;});
  for(let i=0;i<8&&!settled;i++){
    for(let j=0;j<8;j++)await Promise.resolve();
    if(settled)break;
    await poll();
  }
  await flight;
  assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);
  assert.equal(results.length,2);assert.deepEqual(results[0],results[1]);
  assert.equal(value.leaseId,'lease');
});

test('isolated candidate stays locally unpublished until native publish ACK and replays lost ACK without repeating hook',async()=>{
 const owner={sessionId:'candidate',documentGeneration:'g2'},descriptor={ticket:'t',owner};
 const receipt={ticket:'t',owner,checkpointReceipt:'r',restored:true},calls=[];
 let phase='commit',lost=false;
 const {host,poll}=fixture('/src/plugin-window/index.html',async(name,args)=>{
  if(name==='activity_window_bootstrap')return {hotUpdateCandidate:descriptor};
  if(name==='activity_hot_candidate_ready')return true;
  if(name==='activity_hot_candidate_take'){
   if(phase==='published')return {status:{state:'published',ticket:'t'},job:null,observationEligible:true};
   return {status:{state:phase==='commit'?'commit-reserved':'publish-reserved'},job:{operation:phase,request:{ticket:'t',owner,checkpointReceipt:'r'}}};
  }
  if(name==='activity_hot_candidate_reply'){
   if(args.operation==='commit'){phase='publish';return false;}
   phase='published';if(!lost){lost=true;throw Error('lost native publish response');}
   return true;
  }
 });
 await host.getActivityWindowBootstrap();
 assert.deepEqual(json(host.currentHotUpdateCandidate()),descriptor);
 host.configureHotUpdateCandidate({commit(){calls.push('commit');return true;},publish(){calls.push('publish');return true;},rollback(){calls.push('rollback');return true;}},()=>{assert.equal(host.isHotUpdateCandidatePublished(),true);calls.push('local-published');return true;});
 await host.reportHotUpdateCandidateReady(receipt);
 assert.equal(host.isHotUpdateCandidatePublished(),false);
 await poll();assert.equal(host.isHotUpdateCandidatePublished(),false);
 await poll();assert.equal(host.isHotUpdateCandidatePublished(),false);
 await poll();assert.equal(host.isHotUpdateCandidatePublished(),true);
 assert.deepEqual(calls,['commit','publish','local-published']);
 assert.equal(await host.observationEligible,true);
});
test('retarget live owner polling only after exact candidate publication',async()=>{
 const old={sessionId:'old',tabId:'tab'},candidate={owner:{sessionId:'new',tabId:'tab'},ticket:'candidate-ticket'},labels=[];
 let published=false;
 const {host,poll}=fixture('/src/index.html',async(name,args)=>{
  if(name==='activity_window_open')return {label:'old',reused:false};
  if(name==='activity_hot_main_scope')return 'doc';
  if(name==='activity_hot_current')return {owner:old,checkpointIdle:true};
  if(name==='activity_hot_candidate_status')return {state:published?'published':'ready',...candidate,previousOwner:old};
  if(name==='activity_window_take_snapshot'){labels.push(args.label);return {state:'open'};}
 },{enabled:true});
 await host.connect({projectTabId:'tab'},()=>true);
 await host.hotOwnerCurrent('old');
 await assert.rejects(host.retargetHotCandidate('old',candidate),/尚未正式接管/);
 await poll();assert.deepEqual(labels,['old']);
 published=true;assert.equal(await host.retargetHotCandidate('old',candidate),true);
 await poll();assert.deepEqual(labels,['old','new']);assert.equal(host.hasTab('tab'),true);
});

test('authoritative main owner rekeys BEFORE native publication and restores exact callback on known failure',async()=>{
 const old={sessionId:'old',tabId:'tab',projectId:'p',pluginId:'plugin',activityId:'activity'};
 const candidate={owner:{...old,sessionId:'new',documentGeneration:'g2'},ticket:'candidate-ticket'};
 const workspace={projectId:'p',projectTabId:'tab',pluginId:'plugin',activityId:'activity',artifactRevision:7,
  artifactSnapshot:[{id:'existing',x:[0],y:[31]}],pluginState:{qa:{value:1}}};
 const labels=[],payloads=[];let published=false,fail=true,polls;
 const {host,poll}=fixture('/src/index.html',async(name,args)=>{
  if(name==='activity_window_open')return {label:'old',reused:false};
  if(name==='activity_hot_main_scope')return 'doc';
  if(name==='activity_hot_current')return {owner:old,checkpointIdle:true};
  if(name==='activity_hot_candidate_stage'){assert.deepEqual(json(args.workspace),workspace);return candidate;}
  if(name==='activity_hot_candidate_status')return {state:published?'published':'publish-ack',...candidate,previousOwner:old};
  if(name==='activity_hot_candidate_publish'){
    payloads.push(json(args));await polls(); // owner polling already moved before native grant
    if(fail)throw Error('known fixture publication failure');
    published=true;return {state:'published',...candidate,previousOwner:old};
  }
  if(name==='activity_window_take_snapshot'){labels.push(args.label);return {state:'open'};}
  if(name==='activity_hot_request')return 'release-ticket';
  if(name==='activity_hot_result')return {state:'released'};
 },{enabled:true});
 polls=poll;
 await host.connect({projectTabId:'tab'},()=>true,()=>{},null,null,null,()=>workspace);
 await host.hotOwnerCurrent('old');
 assert.deepEqual(json(await host.hotCandidateStage('old',old,{receipt:'r',artifactRevision:1})),candidate);
 await assert.rejects(host.hotCandidatePublish('old',candidate),/known fixture publication failure/);
 assert.ok(labels.every(label=>label==='new'));
 await poll();assert.equal(labels.at(-1),'old');
 fail=false;
 assert.equal((await host.hotCandidatePublish('old',candidate)).state,'published');
 assert.equal(labels.at(-1),'new');
 assert.ok(payloads.every(args=>JSON.stringify(args.workspace)===JSON.stringify(workspace)));
 assert.equal((await host.hotOwnerRequest('old',old,'release',{owner:old,leaseId:'lease'})).state,'released');
 assert.equal(host.hasTab('tab'),true);
});

test('ordinary dedicated coordinator uses exact reviewed digest, rolls back activation failure and retries same ZIP',async()=>{
 const id='external.cooperative.tool',old={pluginId:id,ownerId:'tab',projectId:'p',tabId:'tab',activityId:'act',sessionId:'old',documentGeneration:'g1',version:'1.0.0'};
 const pending={version:'1.1.0',packageDigest:'a'.repeat(64)},checkpoint={owner:old,leaseId:'lease',receipt:'r',artifactRevision:1,pluginState:null};
 const manifest={id,version:pending.version},workspace={projectId:'p',projectTabId:'tab',pluginId:id,activityId:'act',artifactRevision:2,artifactSnapshot:[{id:'prior',y:[1,2]}],pluginState:null};
 let phase='failed',operation,receipt=0,candidate,retired=false,stages=0,releaseCount=0,commitCount=0,registryStage=0,registryCommit=0;
 const calls=[];
 const {host}=fixture('/src/index.html',async(name,args)=>{
   calls.push(json([name,args]));
   if(name==='activity_window_open')return {label:'old'};
   if(name==='activity_hot_main_scope')return 'doc';
   if(name==='activity_hot_current')return {owner:old,checkpointIdle:true};
   if(name==='activity_hot_request'){operation=args.operation;return 'owner-'+(++receipt);}
   if(name==='activity_hot_result'){
     if(operation==='prepare')return {ready:true,owner:old,leaseId:'lease'};
     if(operation==='checkpoint')return checkpoint;
     if(operation==='verify-checkpoint')return true;
     if(operation==='release'){releaseCount++;return {state:'released'};}
   }
   if(name==='activity_hot_candidate_stage'){
     stages++;assert.equal(args.pendingVersion,pending.version);assert.equal(args.pendingDigest,pending.packageDigest);
     candidate={state:phase,owner:{...old,sessionId:'new-'+stages,documentGeneration:'g'+(stages+1),version:pending.version},previousOwner:old,
       ticket:'candidate-'+stages,packageDigest:pending.packageDigest,checkpointReceipt:'r',artifactRevision:1,isolationProven:true,manifest};
     return candidate;
   }
   if(name==='activity_hot_candidate_status')return {...candidate,state:phase};
   if(name==='activity_hot_candidate_discard'){phase='discarded';return {...candidate,state:phase};}
   if(name==='activity_hot_candidate_commit'){commitCount++;phase='publish-ack';return {...candidate,state:phase};}
   if(name==='activity_hot_candidate_publish'){phase='published';return {...candidate,state:phase};}
   if(name==='activity_hot_retire_original'){retired=true;return true;}
 },{enabled:true});
 assert.equal(host.configureMainWorkspaceHotUpdate({stage:async()=>{registryStage++;return {state:'ready'};},verify:()=>true,commit:async()=>{registryCommit++;return {state:'applied'};},rollback:async()=>true,current:()=>null,pending:()=>null}),true);
 assert.equal((await host.updateDedicatedPlugin(id,pending)).reason,'no-open-owner');
 await host.connect({projectTabId:'tab',artifactSnapshot:workspace.artifactSnapshot,artifactRevision:2},()=>true,()=>{},null,null,null,()=>workspace,()=>({...workspace,artifactSnapshot:undefined}));
 const failed=await host.updateDedicatedPlugin(id,pending);assert.equal(failed.state,'rollback');assert.equal(stages,1);assert.equal(releaseCount,1);assert.equal(commitCount,0);assert.equal(registryStage,0);
 phase='ready';
 const success=await host.updateDedicatedPlugin(id,pending);assert.equal(success.state,'applied');
 assert.equal(stages,2);assert.equal(releaseCount,2);assert.equal(commitCount,1);assert.equal(registryStage,1);assert.equal(registryCommit,1);assert.equal(retired,true);
 assert.equal(calls.filter(([name])=>name==='activity_hot_candidate_publish').length,1);
});

test('lost product publication status preserves exact callback through terminal rollback or visibility retry',async()=>{
 for(const mode of ['rollback','visibility']){
  const id='external.cooperative.tool',old={pluginId:id,ownerId:'tab',projectId:'p',tabId:'tab',activityId:'act',sessionId:'old',documentGeneration:'g1',version:'1.0.0'};
  const pending={version:'1.1.0',packageDigest:'a'.repeat(64)},checkpoint={owner:old,leaseId:'lease',receipt:'r',artifactRevision:1,pluginState:null};
  const workspace={projectId:'p',projectTabId:'tab',pluginId:id,activityId:'act',artifactRevision:2,artifactSnapshot:[{id:'prior',y:[1,2]}],pluginState:null};
  const descriptor={owner:{...old,sessionId:'new',documentGeneration:'g2',version:pending.version},previousOwner:old,
   ticket:'candidate',packageDigest:pending.packageDigest,checkpointReceipt:'r',artifactRevision:1,isolationProven:true,manifest:{id,version:pending.version}};
  let phase='ready',presentationReady=false,operation,receipt=0,publishAttempts=0,lostStatus=false,polls,registryCommits=0,registryRollbacks=0,releaseCount=0;
  const labels=[];
  const {host,poll}=fixture('/src/index.html',async(name,args)=>{
   if(name==='activity_window_open')return {label:'old'};
   if(name==='activity_hot_main_scope')return 'doc';
   if(name==='activity_hot_current')return {owner:old,checkpointIdle:true};
   if(name==='activity_hot_request'){operation=args.operation;return 'owner-'+(++receipt);}
   if(name==='activity_hot_result'){
    if(operation==='prepare')return {ready:true,owner:old,leaseId:'lease'};
    if(operation==='checkpoint')return checkpoint;if(operation==='verify-checkpoint')return true;
    if(operation==='release'){releaseCount++;return {state:'released'};}
   }
   if(name==='activity_hot_candidate_stage')return {...descriptor,state:phase};
   if(name==='activity_hot_candidate_status'){
    if(mode==='rollback'&&publishAttempts===3&&!lostStatus){lostStatus=true;throw Error('lost status');}
    return {...descriptor,state:phase,presentationReady};
   }
   if(name==='activity_hot_candidate_commit'){phase='publish-ack';return {...descriptor,state:phase};}
   if(name==='activity_hot_candidate_publish'){
    publishAttempts++;await polls();
    if(mode==='rollback')throw Error('lost native publication response');
    phase='published';if(publishAttempts<=3)throw Error('visibility unconfirmed');
    presentationReady=true;return {...descriptor,state:phase,presentationReady};
   }
   if(name==='activity_hot_candidate_discard'){phase='discarded';return {...descriptor,state:phase};}
   if(name==='activity_window_take_snapshot'){labels.push(args.label);return {state:args.label==='new'&&mode==='rollback'?'closed':'open'};}
   if(name==='activity_hot_retire_original')return true;
  },{enabled:true});
  polls=poll;
  host.configureMainWorkspaceHotUpdate({stage:async()=>({state:'ready'}),verify:()=>true,
    commit:async()=>{assert.equal(presentationReady,true);registryCommits++;return {state:'applied'};},
    rollback:async()=>{registryRollbacks++;return true;},current:()=>null,pending:()=>null});
  await host.connect({projectTabId:'tab',artifactRevision:2,artifactSnapshot:workspace.artifactSnapshot},()=>true,()=>{},null,null,null,()=>workspace,()=>({...workspace,artifactSnapshot:undefined}));
  const result=await host.updateDedicatedPlugin(id,pending);
  assert.equal(releaseCount,1);
  if(mode==='rollback'){assert.equal(result.state,'rollback');assert.equal(registryRollbacks,1);assert.equal(registryCommits,0);await poll();assert.equal(labels.at(-1),'old');}
  else{assert.equal(result.state,'applied');assert.equal(registryCommits,1);assert.equal(registryRollbacks,0);assert.equal(publishAttempts,4);assert.ok(labels.every(label=>label==='new'));}
 }
});

test('signed main factory scripts require exact native pending grant and current document',async()=>{
  const id='com.dkds.tools.pulse-sampler',ticket='exact-ticket',owner={pluginId:id,sessionId:'top-signed'},nativeGrant={ticket,packageDigest:'c'.repeat(64),mainOwner:{documentGeneration:'owner-document'},manifest:{scripts:['cooperative-hot-lifecycle.js','plugin.js']},scriptBase:'http://dkds-plugin.localhost/'+'d'.repeat(48)+'/'};
  const calls=[],loaded=[];
  const f=fixture('/src/index.html',async(name,payload)=>{calls.push(json([name,payload]));
    if(name==='activity_window_open')return {label:'top-old',reused:false};
    if(name==='activity_hot_main_scope')return 'owner-document';
    if(name==='activity_hot_current')return {};
    if(name==='activity_signed_bundled_main_package')return nativeGrant;
  },{enabled:true});
  f.window.document=f.document;f.window.addEventListener=()=>{};f.window.removeEventListener=()=>{};
  f.document.createElement=()=>({dataset:{},remove(){}});
  f.document.head={appendChild(script){loaded.push({src:script.src,source:script.dataset.dkdsPackageSource});script.onload();}};
  await f.host.connect({projectTabId:'tab'},()=>true);await f.host.hotOwnerCurrent('top-old');
  const descriptor={ticket,owner,packageDigest:nativeGrant.packageDigest};
  await assert.rejects(()=>f.host.readSignedBundledMainFactoryPackage({...descriptor,owner:{...owner,pluginId:'wrong'}}),/unavailable/);
  const grant=await f.host.readSignedBundledMainFactoryPackage(descriptor);
  assert.throws(()=>f.host.loadSignedBundledMainScript({...grant},'plugin.js'),/not in/);
  assert.throws(()=>f.host.loadSignedBundledMainScript(grant,'../plugin.js'),/not in/);
  assert.equal(await f.host.loadSignedBundledMainScript(grant,'cooperative-hot-lifecycle.js'),'cooperative-hot-lifecycle.js');
  assert.deepEqual(loaded,[{src:nativeGrant.scriptBase+'cooperative-hot-lifecycle.js',source:'override'}]);
  assert.deepEqual(calls.filter(([name])=>name==='activity_signed_bundled_main_package').map(row=>row[1]),[{label:'top-signed',ticket,documentToken:'owner-document'}]);
});

test('signed candidate rollback reports bounded structural phase but never foreign child text',async()=>{
 for(const supplied of ['page-not-mounted','C:\\private\\user\\measurement.csv']){
  const id='com.dkds.tools.pulse-sampler',old={pluginId:id,ownerId:'tab',projectId:'p',tabId:'tab',activityId:'pulse-sampler-tool',sessionId:'old',documentGeneration:'g1',version:'1.0.0'};
  const pending={version:'1.1.0',packageDigest:'a'.repeat(64)},checkpoint={owner:old,leaseId:'lease',receipt:'receipt',artifactRevision:1,pluginState:null};
  const workspace={projectId:'p',projectTabId:'tab',pluginId:id,activityId:old.activityId,artifactRevision:1,artifactSnapshot:[],pluginState:null};
  let operation,phase='failed',release=0;
  const descriptor={owner:{...old,version:pending.version,sessionId:'new',documentGeneration:'g2'},previousOwner:old,ticket:'candidate',packageDigest:pending.packageDigest,checkpointReceipt:'receipt',artifactRevision:1,isolationProven:true,signedBundledFactory:true,manifest:{id,version:pending.version}};
  const {host}=fixture('/src/index.html',async(name,args)=>{
   if(name==='activity_window_open')return {label:'old'};
   if(name==='activity_hot_main_scope')return 'doc';
   if(name==='activity_hot_current')return {owner:old,checkpointIdle:true};
   if(name==='activity_hot_request'){operation=args.operation;return operation;}
   if(name==='activity_hot_result'){if(operation==='prepare')return {ready:true,owner:old,leaseId:'lease'};if(operation==='checkpoint')return checkpoint;if(operation==='release'){release++;return {state:'released'};}}
   if(name==='activity_hot_candidate_stage'||name==='activity_hot_candidate_status')return {...descriptor,state:phase,failureCode:supplied};
   if(name==='activity_hot_candidate_discard'){phase='discarded';return {...descriptor,state:phase};}
  },{enabled:true});
  host.configureMainWorkspaceHotUpdate({stage:()=>assert.fail('failed child never stages main'),verify:()=>false,commit:()=>false,rollback:()=>false,current:()=>null,pending:()=>null});
  await host.connect({projectTabId:'tab',artifactRevision:1,artifactSnapshot:[]},()=>true,()=>{},null,null,null,()=>workspace,()=>({...workspace,artifactSnapshot:undefined}));
  const result=await host.updateDedicatedPlugin(id,pending);
  assert.equal(result.state,'rollback');assert.equal(release,1);
  assert.deepEqual(json(result.diagnostic),{phase:'child-ready',code:supplied==='page-not-mounted'?'page-not-mounted':'refused'});
  assert.equal(JSON.stringify(result).includes('measurement.csv'),false);
 }
});

test('unopened approved Pulse retries pending local route only until the existing deadline, then retires exact automatic owner',async()=>{
 for(const recover of [true,false]){
 const id='com.dkds.tools.pulse-sampler',old={pluginId:id,ownerId:'tab',projectId:'p',tabId:'tab',activityId:'pulse-sampler-tool',sessionId:'old',documentGeneration:'g1',version:'1.0.0'};
 const pending={version:'1.1.0',packageDigest:'a'.repeat(64)},checkpoint={owner:old,leaseId:'lease',receipt:'receipt',artifactRevision:1,pluginState:null},seen=[];
 const workspace={projectId:'p',projectTabId:'tab',pluginId:id,activityId:old.activityId,artifactRevision:1,artifactSnapshot:[],pluginState:null};
 let operation,phase='failed',readinessReads=0,fakeNow=0;
 const descriptor={owner:{...old,version:pending.version,sessionId:'new',documentGeneration:'g2'},previousOwner:old,ticket:'candidate',packageDigest:pending.packageDigest,checkpointReceipt:'receipt',artifactRevision:1,isolationProven:true,signedBundledFactory:true,manifest:{id,version:pending.version}};
 const f=fixture('/src/index.html',async(name,args)=>{
  if(name==='activity_window_open')return {label:'old'};
  if(name==='activity_hot_main_scope')return 'doc';
  if(name==='activity_hot_current'){if(readinessReads++===0||!recover)throw Error('Invalid local dedicated window');return {owner:old,checkpointIdle:true};}
  if(name==='activity_hot_request'){operation=args.operation;return operation;}
  if(name==='activity_hot_result'){if(operation==='prepare')return {ready:true,owner:old,leaseId:'lease'};if(operation==='checkpoint')return checkpoint;if(operation==='release')return {state:'released'};}
  if(name==='activity_hot_candidate_stage'||name==='activity_hot_candidate_status')return {...descriptor,state:phase};
  if(name==='activity_hot_candidate_discard'){phase='discarded';return {...descriptor,state:phase};}
 },{enabled:true,clock:()=>fakeNow});
 f.window.DKDSTauriPluginStageHost={signedPulse:{productAvailable:true,approvedOwner:async(...args)=>{seen.push(['approve',...args]);return true;},closeTransient:async(...args)=>{seen.push(['close',...args]);return true;}}};
 f.window.DKDSPlugins={manager:{get:()=>({active:true,isSuper:false})},activities:{set:async(activity,options)=>{
  seen.push(['open',activity,json(options)]);await f.host.connect({projectTabId:'tab',artifactRevision:1,artifactSnapshot:[]},()=>true,()=>{},null,null,null,()=>workspace,()=>({...workspace,artifactSnapshot:undefined}));return 'window';
 }}};
 f.host.configureMainWorkspaceHotUpdate({stage:()=>assert.fail('failed child never stages main'),verify:()=>false,commit:()=>false,rollback:()=>false,current:()=>null,pending:()=>null});
 const flight=f.host.updateDedicatedPlugin(id,pending);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(readinessReads,1);
 if(!recover)fakeNow=20001;
 for(let i=0;i<6&&readinessReads<2;i++){await f.poll();await new Promise(resolve=>setImmediate(resolve));}
 assert.equal(readinessReads,2);
 const result=await flight;
 assert.equal(result.state,recover?'rollback':'deferred-unsupported');
 if(!recover)assert.equal(result.reason,'owner-unavailable');
 assert.deepEqual(seen,[['approve',pending.version,pending.packageDigest],['open',old.activityId,{automaticPulse:pending}],['close','old',pending.version,pending.packageDigest]]);
 }
});
test('no mounted Pulse owner uses only exact-approved restart, never opening another activity',async()=>{
 const id='com.dkds.tools.pulse-sampler',pending={version:'1.1.0',packageDigest:'a'.repeat(64)},seen=[];
 const f=fixture('/src/index.html',async()=>assert.fail('no arbitrary IPC'),{enabled:true});
 f.host.configureMainWorkspaceHotUpdate({stage:()=>false,verify:()=>false,commit:()=>false,rollback:()=>false,current:()=>null,pending:()=>null});
 let authorized=false;
 f.window.DKDSTauriPluginStageHost={signedPulse:{productAvailable:true,approvedOwner:async()=>authorized,restartApproved:async(...args)=>{seen.push(args);return true;}}};
 f.window.DKDSPlugins={manager:{get:()=>({active:true,isSuper:true})},activities:{set:async()=>assert.fail('SUPER activity changed')}};
 assert.equal((await f.host.updateDedicatedPlugin(id,pending)).reason,'no-open-owner');
 authorized=true;
 assert.equal((await f.host.updateDedicatedPlugin(id,pending)).reason,'approved-restart-requested');
 assert.deepEqual(seen,[[pending.version,pending.packageDigest]]);
});

test('unopened ordinary route uses exact native approved opener, not a new authorization, and closes only its transient on rollback/publication',async()=>{
 for(const mode of ['rollback','applied']){
  const id='external.cooperative.tool',activity='act',old={pluginId:id,ownerId:'tab',projectId:'p',tabId:'tab',activityId:activity,sessionId:'old',documentGeneration:'g1',version:'1.0.0'};
  const pending={version:'1.1.0',packageDigest:'a'.repeat(64)},checkpoint={owner:old,leaseId:'lease',receipt:'receipt',artifactRevision:1,pluginState:null};
  const workspace={projectId:'p',projectTabId:'tab',pluginId:id,activityId:activity,artifactRevision:1,artifactSnapshot:[],pluginState:null};
  const descriptor={owner:{...old,version:pending.version,sessionId:'new',documentGeneration:'g2'},previousOwner:old,ticket:'candidate',packageDigest:pending.packageDigest,checkpointReceipt:'receipt',artifactRevision:1,isolationProven:true,manifest:{id,version:pending.version}};
  let operation,phase=mode==='rollback'?'failed':'ready',seen=[],eligible=false;
  const f=fixture('/src/index.html',async(name,args)=>{
   if(name==='activity_window_open'){seen.push(['native-open',json(args.request.automaticExternal)]);return {label:'old'};}
   if(name==='activity_hot_main_scope')return 'doc';
   if(name==='activity_hot_current')return {owner:old,checkpointIdle:true};
   if(name==='activity_hot_request'){operation=args.operation;return operation;}
   if(name==='activity_hot_result'){
    if(operation==='prepare')return {ready:true,owner:old,leaseId:'lease'};
    if(operation==='checkpoint')return checkpoint;
    if(operation==='verify-checkpoint')return true;
    if(operation==='release')return {state:'released'};
   }
   if(name==='activity_hot_candidate_stage'||name==='activity_hot_candidate_status')return {...descriptor,state:phase,presentationReady:true};
   if(name==='activity_hot_candidate_discard'){phase='discarded';return {...descriptor,state:phase};}
   if(name==='activity_hot_candidate_commit'){phase='publish-ack';return {...descriptor,state:phase};}
   if(name==='activity_hot_candidate_publish'){phase='published';return {...descriptor,state:phase,presentationReady:true};}
   if(name==='activity_hot_retire_original')return true;
   if(name==='activity_hot_close_transient'){seen.push(['close',json(args)]);return true;}
   assert.fail('Unexpected IPC '+name);
  },{enabled:true});
  f.window.DKDSPlugins={manager:{get:()=>({id,source:'external',registrationOnly:true,active:true,pluginType:'tool',workspace:{role:'top',routeOnly:true,activity},window:{activity,artifactHydration:'live'},capabilities:eligible?['top.cooperative-hot-update']:[]})},activities:{set:async(act,options)=>{
   assert.equal(act,activity);await f.host.connect({projectTabId:'tab',artifactRevision:1,artifactSnapshot:[],...options},()=>true,()=>{},null,null,null,()=>workspace,()=>({...workspace,artifactSnapshot:undefined}));return 'window';
  }}};
  f.host.configureMainWorkspaceHotUpdate({stage:async()=>({state:'ready'}),verify:()=>true,commit:async()=>({state:'applied'}),rollback:async()=>true,current:()=>null,pending:()=>null});
  assert.equal((await f.host.updateDedicatedPlugin(id,pending)).reason,'no-open-owner');
  assert.deepEqual(seen,[]);eligible=true;
  assert.equal((await f.host.updateDedicatedPlugin(id,pending)).state,mode);
  assert.deepEqual(seen,[['native-open',{pluginId:id,...pending}],['close',{label:mode==='applied'?'new':'old',pluginId:id,version:pending.version,sha256:pending.packageDigest}]]);
 }
});

test('ordinary unopened without a mounted project leaves approved restart alone; not a new project or forced close',async()=>{
 const id='external.cooperative.tool',activity='act',pending={version:'1.1.0',packageDigest:'a'.repeat(64)},seen=[];
 const f=fixture('/src/index.html',async()=>assert.fail('no arbitrary native IPC'),{enabled:true});
 f.window.DKDSPlugins={manager:{get:()=>({id,source:'external',registrationOnly:true,active:true,pluginType:'tool',workspace:{role:'top',routeOnly:true,activity},window:{activity,artifactHydration:'live'},capabilities:['top.cooperative-hot-update']})},activities:{set:async(...args)=>{seen.push(json(args));return false;}}};
 f.host.configureMainWorkspaceHotUpdate({stage:()=>false,verify:()=>false,commit:()=>false,rollback:()=>false,current:()=>null,pending:()=>null});
 assert.equal((await f.host.updateDedicatedPlugin(id,pending)).reason,'no-open-owner');
 assert.deepEqual(seen,[[activity,{automaticExternal:{pluginId:id,...pending}}]]);
});

test('hosted checkpoint fixture seeds only after the actual ordinary native Ready promise, never in staged or Electron routes',async()=>{
 const {childJS}=require('./fixtures/native-proofs/stage-tauri-top-checkpoint-proof.cjs');
 const original=fs.readFileSync(path.join(__dirname,'../src/plugin-window/runtime.js'),'utf8').replaceAll('\r\n','\n');
 const staged=childJS(original);new vm.Script(staged);
 assert.throws(()=>childJS(staged),/Unique proof seam/);
 const start=staged.indexOf('    if(candidateStaged())await hotCandidate.reportReady(T&&spec.artifactHydration===\'live\'?appendTauriOwnerArtifact:null);');
 const end=staged.indexOf('    scheduleDeclaredChartWarmup();',start);
 assert.ok(start>=0&&end>start);
 const branch=staged.slice(start,end);
 function route({candidate=false,native=true,fail=false}={}){
  let finish,decline;const ready=new Promise((resolve,reject)=>{finish=resolve;decline=reject;});
  const calls=[],rows=[],append=()=>{};
  const T=native?{markActivityWindowReady:callback=>{assert.equal(callback,append);calls.push('native-ready');return ready;}}:null;
  const ctx={T,spec:{artifactHydration:'live'},appendTauriOwnerArtifact:append,candidateStaged:()=>candidate,hotCandidate:{reportReady:callback=>{assert.equal(callback,T?append:null);calls.push('candidate-ready');return Promise.resolve();}},startupProfile:{},bootstrap:{activityId:'data-center'},
   artifactsApi:{publish:row=>{calls.push('publish');rows.push(row);}},window:{DKDSData:{createTable:row=>row},electronAPI:{markActivityWindowReady:()=>calls.push('electron-ready')}},document:{body:{focus:()=>calls.push('focus')}}};
  const pending=vm.runInNewContext('(async()=>{'+branch+'})()',ctx);
  if(fail)decline(Error('native Ready rejected'));
  return {pending,finish,calls,rows};
 }
 const native=route();assert.deepEqual(native.calls,['native-ready']);assert.equal(native.rows.length,0);
 native.finish();await native.pending;
 assert.deepEqual(native.calls,['native-ready','publish','publish','publish','focus']);
 assert.deepEqual(native.rows.map(row=>row.id),['dkts:kxci:checkpoint-fixture-final','checkpoint-fixture-generic','checkpoint-fixture-transient']);
 assert.equal(native.rows[0].metadata.dktsRun.runState,'completed');assert.equal(native.rows[1].metadata.dktsRun,undefined);assert.equal(native.rows[2].transient,true);
 const failed=route({fail:true});await assert.rejects(failed.pending,/native Ready rejected/);assert.equal(failed.rows.length,0);
 const candidate=route({candidate:true});await candidate.pending;assert.deepEqual(candidate.calls,['candidate-ready']);assert.equal(candidate.rows.length,0);
 const electron=route({native:false});await electron.pending;assert.deepEqual(electron.calls,['electron-ready']);assert.equal(electron.rows.length,0);
});

test('hosted checkpoint witness acknowledges only rows from the actual native checkpoint receipt callback',()=>{
 const {childJS}=require('./fixtures/native-proofs/stage-tauri-top-checkpoint-proof.cjs');
 const source=fs.readFileSync(path.join(__dirname,'../src/plugin-window/runtime.js'),'utf8').replaceAll('\r\n','\n');
 const staged=childJS(source);
 const start=staged.indexOf('        for(const row of rows){artifactUpserts.delete(String(row.id));artifactRemovals.delete(String(row.id));}');
 const end=staged.indexOf('      });',start);
 assert.ok(start>=0&&end>start);
 const branch=staged.slice(start,end),final='dkts:kxci:checkpoint-fixture-final',generic='checkpoint-fixture-generic',transient='checkpoint-fixture-transient';
 const upserts=new Map([final,generic,transient].map(id=>[id,{id}])),removals=new Set([final,generic,transient]),messages=[];
 const ctx={artifactUpserts:upserts,artifactRemovals:removals,BroadcastChannel:class{constructor(channel){assert.equal(channel,'dkds-checkpoint-proof');}postMessage(message){messages.push(message);}close(){}},setTimeout:fn=>fn()};
 vm.runInNewContext(branch,{...ctx,rows:[]});assert.deepEqual(messages,[]);assert.equal(upserts.size,3);
 vm.runInNewContext(branch,{...ctx,rows:[{id:final}]});assert.deepEqual(messages,['auto-ack']);assert.equal(upserts.has(final),false);assert.equal(removals.has(final),false);assert.equal(upserts.has(generic),true);assert.equal(upserts.has(transient),true);
 vm.runInNewContext(branch,{...ctx,rows:[{id:generic}]});assert.deepEqual(messages,['auto-ack','save-ack']);assert.equal(upserts.has(generic),false);assert.equal(upserts.has(transient),true);assert.equal(removals.has(transient),true);
});
