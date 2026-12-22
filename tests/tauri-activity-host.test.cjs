'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createTransfer}=require('../src/app/modules/tauri-activity-project');
const modelWindow={};
for(const name of ['edit-memory','model'])vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/core/data',name+'.js'),'utf8'),{window:modelWindow});
const model=modelWindow.DKDSData;
const source=fs.readFileSync(path.join(__dirname,'../src/core/host/tauri-activity-host.js'),'utf8');
const json=data=>JSON.parse(JSON.stringify(data));
function fixture(page,invoke,{enabled=false,hostname='tauri.localhost'}={}){
  const document={documentElement:{dataset:{dkdsTauriTop:enabled?'enabled':''}},body:{inert:false}},queue=[];
  const window={location:{protocol:'http:',hostname,pathname:page},__TAURI__:{core:{invoke}}};
  vm.runInNewContext(source,{window,document,setTimeout:fn=>queue.push(fn)});
  return {window,document,host:window.DKDSTauriActivityHost,poll:()=>queue.shift()()};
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
