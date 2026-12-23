'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {create}=require('../desktop/main-modules/auxiliary-hot-candidate-runtime');
const {createBridge}=require('../desktop/preload-modules/hot-candidate-bridge');
const {sameOwner}=require('../desktop/main-modules/auxiliary-hot-owner-transport');
const root=process.cwd(),entry=path.join(root,'tests','fixtures','candidate.html');
function fixture({publish=true,dropCommit=false,dropPublication=false,affirm=true,verify=true,arm=true,finalize=true,lostFinalize=false}={}){
 const owner={pluginId:'org.dkds.synthetic-candidate',ownerId:'1',projectId:'project',tabId:'tab',activityId:'top',sessionId:'old',documentGeneration:'old-document',version:'1'};
 const checkpoint={owner,leaseId:'lease',receipt:'checkpoint',artifactRevision:7,pluginState:{rows:[1,2]}};
 const oldWindow={destroyed:false};
 let selected=owner,commits=0,publishes=0,affirmations=0,dropped=false,droppedPublication=false,cas=0,authorized=false;const artifacts=new Map([['existing',{rows:[1,2]}]]);
 class Window extends EventEmitter{
  constructor(options){super();this.options=options;this.destroyed=false;this.webContents=new EventEmitter();this.webContents.id=34+cas;this.webContents.mainFrame={url:pathToFileURL(entry).href};
   this.webContents.session={webRequest:{onBeforeRequest:fn=>{this.policy=fn}},setPermissionRequestHandler:()=>{},setPermissionCheckHandler:()=>{}};
   this.webContents.setWindowOpenHandler=()=>{};}
  isDestroyed(){return this.destroyed;}
  loadFile(){this.webContents.emit('did-start-navigation');this.webContents.emit('did-finish-load');return Promise.resolve();}
  destroy(){this.destroyed=true;this.emit('closed');}
 }
 const svc=create({BrowserWindow:Window,appRoot:root,entry,preload:'restricted-preload',timeoutMs:20,
  ownerTransport:{owner:()=>owner,reserved:()=>true,leaseFor:()=>checkpoint.leaseId,call:async()=>verify},
  currentOwner:()=>selected,compareAndSwap:(expected,next)=>{if(!sameOwner(selected,expected))return false;selected=next;authorized=false;cas++;return true;},
  armAuthority:()=>arm,finalizeAuthority:()=>{authorized=finalize;if(lostFinalize)throw Error('lost durable ACK');return finalize;},authorityAllows:()=>authorized,
  canonicalize:p=>p,allowSynthetic:m=>m.id===owner.pluginId,
  authorizeSyntheticAction:(_owner,request)=>request.operation==='read-existing'?artifacts.has(request.artifactId):!artifacts.has(request.artifactId)});
 const pkg={manifest:{id:owner.pluginId,version:'2',pluginType:'workbench',window:{activity:'top'}},files:{'plugin.js':'candidate'}};
 const row=svc.stage({oldWindow,owner,checkpoint,pkg});
 const event={sender:row.win.webContents,senderFrame:row.win.webContents.mainFrame};
 const ipc=new EventEmitter();
 ipc.invoke=async(channel,payload)=>channel.endsWith('Bootstrap')?svc.bootstrap(event):svc.ready(event,payload);
 ipc.send=(channel,payload)=>{
  if(channel==='windows:hotCandidatePublicationReply'){if(dropPublication&&!droppedPublication){droppedPublication=true;return;}svc.publicationReply(event,payload);return;}
  if(dropCommit&&payload.method==='commit'&&!dropped){dropped=true;return;}svc.decisionReply(event,payload);
 };
 row.win.webContents.send=(channel,payload)=>ipc.emit(channel,{},payload);
 const bridge=createBridge(ipc);
 async function ready(){
  const bootstrap=await bridge.getActivityWindowBootstrap(),d=bridge.currentHotUpdateCandidate();
  assert.deepEqual(bootstrap.project.plugins[owner.pluginId],checkpoint.pluginState);
  assert.equal(svc.canWrite(event),false);
  assert.equal(bridge.configureHotUpdateCandidate({
   commit(){assert.equal(svc.canWrite(event),false);commits++;return true;},
   publish(){assert.equal(svc.canWrite(event),false);assert.equal(bridge.isHotUpdateCandidatePublished(),false);publishes++;return publish;},
   rollback(){throw Error('abort must destroy only candidate');}
  },()=>{if(!bridge.isHotUpdateCandidatePublished())return false;assert.equal(svc.canWrite(event),false);affirmations++;return affirm;}),true);
  const receipt={ticket:d.ticket,owner:d.owner,packageDigest:d.pending.packageDigest,checkpointReceipt:d.checkpoint.receipt,artifactRevision:d.checkpoint.artifactRevision,restored:true};
  assert.equal(svc.ready({...event,senderFrame:{}},receipt),false);
  assert.equal(svc.ready(event,{...receipt,packageDigest:'0'.repeat(64)}),false);
  assert.equal(await bridge.reportHotUpdateCandidateReady(receipt),true);
  assert.equal(await bridge.reportHotUpdateCandidateReady(receipt),true);
  return svc.waitReady(row);
 }
 return {svc,row,oldWindow,owner,checkpoint,event,ready,bridge,artifacts,get selected(){return selected;},get commits(){return commits;},get publishes(){return publishes;},get affirmations(){return affirmations;},get cas(){return cas;}};
}
test('isolated fresh candidate denies writes until exact CAS and commit/publish ACK including replay',async()=>{
 const f=fixture({dropCommit:true,dropPublication:true});assert.equal(f.row.win.options.show,false);assert.match(f.row.win.options.webPreferences.partition,/^dkds-hot-trial-/);
 assert.notEqual(f.row.owner.sessionId,f.owner.sessionId);
 await f.ready();
 assert.equal((await f.svc.commit(f.row)).state,'applied');
 assert.equal(f.commits,1);assert.equal(f.publishes,1);assert.equal(f.affirmations,2);assert.equal(f.cas,1);assert.equal(f.svc.canWrite(f.event),true);assert.equal(f.bridge.isHotUpdateCandidatePublished(),true);
 assert.equal(f.oldWindow.destroyed,false);assert.equal(f.svc.discard(f.row),false);
});
test('publish failure rolls exact provisional selection back with no candidate write or old close',async()=>{
 const f=fixture({publish:false});await f.ready();
 assert.equal((await f.svc.commit(f.row)).state,'rollback');assert.equal(f.cas,2);assert.equal(f.commits,1);assert.equal(f.publishes,1);
 assert.equal(sameOwner(f.selected,f.owner),true);assert.equal(f.svc.canWrite(f.event),false);assert.equal(f.row.win.destroyed,true);assert.equal(f.oldWindow.destroyed,false);
});
test('changed old checkpoint rejects candidate before CAS and destroys only candidate',async()=>{
 const f=fixture({verify:false});await f.ready();assert.equal((await f.svc.commit(f.row)).state,'rollback');
 assert.equal(f.cas,0);assert.equal(f.commits,0);assert.equal(f.publishes,0);assert.equal(f.row.win.destroyed,true);assert.equal(f.oldWindow.destroyed,false);
});
test('ephemeral candidate network policy denies remote and out-of-root files',()=>{
 const f=fixture();const check=url=>new Promise(resolve=>f.row.win.policy({url},v=>resolve(v.cancel)));
 return Promise.all([check('https://example.invalid/'),check(pathToFileURL(path.join(root,'..','private.txt')).href),check(pathToFileURL(entry).href)]).then(v=>assert.deepEqual(v,[true,true,false]));
});

test('actual shared Core candidate controller and renderer host run through private native publish path',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const {create:makeCore}=require('../src/core/plugins/kernel/modules/hot-update-candidate');
 const f=fixture({dropCommit:true}),boot=await f.bridge.getActivityWindowBootstrap(),descriptor=f.bridge.currentHotUpdateCandidate();
 const window={},body={inert:false};
 vm.runInNewContext(fs.readFileSync(path.join(root,'src/plugin-window/hot-update-candidate.js'),'utf8'),{window});
 const helper=window.DKDSPluginWindowHotUpdateCandidate.create({bridge:f.bridge,bootstrap:boot,body:()=>body});
 const project={id:boot.projectTabId,projectId:boot.project.host.projectId,pluginState:boot.project.plugins};
 let snapshot=null,commit=0,publish=0,controller;
 const instance={hotUpdateReady:()=>true,commitHotUpdate:()=>{assert.equal(controller.staged(),true);assert.equal(f.svc.canWrite(f.event),false);commit++;return true;},
  publishHotUpdate:()=>{assert.equal(controller.staged(),true);assert.equal(f.svc.canWrite(f.event),false);assert.equal(f.bridge.isHotUpdateCandidatePublished(),false);publish++;return true;},rollbackHotUpdate:()=>false};
 controller=makeCore({descriptor,inspect:()=>({instance,version:descriptor.owner.version}),readProject:()=>project,
  restore:(_owner,value)=>{snapshot=JSON.parse(JSON.stringify(value));return true;},capture:()=>snapshot,release:helper.host.releaseHotUpdateCandidate});
 helper.host.registerHotUpdateCandidate(controller);
 assert.equal(helper.restore(),true);assert.equal(body.inert,true);
 await helper.reportReady();assert.equal((await f.svc.waitReady(f.row)).restored,true);assert.equal(f.svc.canWrite(f.event),false);
 assert.equal((await f.svc.commit(f.row)).state,'applied');
 assert.equal(commit,1);assert.equal(publish,1);assert.equal(body.inert,false);assert.equal(controller.staged(),false);assert.equal(f.svc.canWrite(f.event),true);
 assert.deepEqual(snapshot,{rows:[1,2]});assert.deepEqual(f.checkpoint.pluginState,{rows:[1,2]});
 assert.equal(f.svc.revoke(f.row),true);assert.equal(f.bridge.isHotUpdateCandidatePublished(),false);assert.equal(helper.staged(),true);assert.equal(body.inert,true);assert.equal(f.svc.canWrite(f.event),false);assert.equal(f.svc.discard(f.row),false);
});

test('negative native publication callback keeps candidate denied and restores exact old authority',async()=>{
 const f=fixture({affirm:false});await f.ready();assert.equal((await f.svc.commit(f.row)).state,'rollback');
 assert.equal(f.commits,1);assert.equal(f.publishes,1);assert.equal(f.affirmations,2);assert.equal(f.cas,2);
 assert.equal(f.bridge.isHotUpdateCandidatePublished(),false);assert.equal(f.svc.canWrite(f.event),false);assert.equal(f.row.win.destroyed,true);assert.equal(sameOwner(f.selected,f.owner),true);
});

test('durable arm/finalize failure never grants candidate writes; exact lost finalize ACK reconciles',async()=>{
 for(const options of [{arm:false},{finalize:false}]){
  const f=fixture(options);await f.ready();assert.equal((await f.svc.commit(f.row)).state,'rollback');
  assert.equal(f.svc.canWrite(f.event),false);assert.equal(f.bridge.isHotUpdateCandidatePublished(),false);
  assert.equal(sameOwner(f.selected,f.owner),true);assert.equal(f.row.win.destroyed,true);
 }
 const f=fixture({lostFinalize:true});await f.ready();assert.equal((await f.svc.commit(f.row)).state,'applied');
 assert.equal(f.commits,1);assert.equal(f.publishes,1);assert.equal(f.svc.canWrite(f.event),true);
});

test('native owner-bound synthetic SDK route denies wrong scope and existing-data mutation',async()=>{
 const f=fixture(),action={capability:'synthetic.artifacts',operation:'append-new',artifactId:'new',pluginId:f.owner.pluginId,projectId:f.owner.projectId,tabId:f.owner.tabId};
 await f.ready();assert.equal(f.svc.authorizeBoundAction(f.event,action),false);
 assert.equal((await f.svc.commit(f.row)).state,'applied');
 assert.equal(f.svc.authorizeBoundAction(f.event,{...action,tabId:'wrong'}),false);
 assert.equal(f.svc.authorizeBoundAction(f.event,{...action,operation:'delete',artifactId:'existing'}),false);
 assert.equal(f.svc.authorizeBoundAction(f.event,{...action,artifactId:'existing'}),false);
 assert.equal(f.svc.authorizeBoundAction(f.event,{...action,operation:'read-existing',artifactId:'existing'}),true);
 assert.equal(f.svc.authorizeBoundAction(f.event,action),true);f.artifacts.set('new',{synthetic:true});
 assert.equal(f.svc.authorizeBoundAction(f.event,action),false);assert.deepEqual(f.artifacts.get('existing'),{rows:[1,2]});
 assert.equal(f.svc.revoke(f.row),true);assert.equal(f.svc.authorizeBoundAction(f.event,{...action,artifactId:'another'}),false);
});
