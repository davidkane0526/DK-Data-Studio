'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),{EventEmitter}=require('node:events'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {createAuxiliaryWindowRuntime}=require('../desktop/main-modules/auxiliary-window-runtime');
const {create:makeTransport}=require('../desktop/main-modules/auxiliary-hot-owner-transport');
const expectedUrl=pathToFileURL(path.join(process.cwd(),'src','plugin-window','index.html')).href;
function fixture(){
 const windows=[];
 class Win extends EventEmitter{
  constructor(){super();this.messages=[];this.closes=0;this.shows=0;this.webContents=new EventEmitter();this.webContents.id=windows.length+1;this.webContents.mainFrame={url:expectedUrl};this.webContents.send=(channel,payload)=>this.messages.push([channel,payload]);windows.push(this);}
  static getAllWindows(){return windows;}
  isDestroyed(){return false;}isMinimized(){return false;}setMenuBarVisibility(){}loadFile(){}show(){this.shows++;}focus(){}hide(){}close(){this.closes++;}
 }
 const owner=new Win(),other=new Win();
 const rt=createAuxiliaryWindowRuntime({BrowserWindow:Win,appRoot:process.cwd(),nativeWindowBackground:()=>'',commonWindowPreferences:()=>({}),isAppQuitting:()=>false,
 resolveConfiguredPluginWindow:()=>({pluginId:'plugin',version:'1',revision:'1',source:'external',reuse:true})});
 const open=(tab='A')=>rt.createOrFocusAuxiliaryWindow(owner,{activityId:'top',projectTabId:tab,project:{host:{projectId:'project-'+tab}}});
 open();const child=windows.at(-1);
 rt.markAuxiliaryWindowReady(child,{startupProfile:{prewarmMode:'full-open'}});
 function reply(result,overrides={},event={sender:child.webContents,senderFrame:child.webContents.mainFrame}){
  const request=child.messages.at(-1)[1];
  return rt.hotOwner.reply(event,{requestId:request.requestId,method:request.method,owner:request.owner,result,...overrides});
 }
 return {rt,child,owner,other,open,reply};
}
test('native exact owner lease blocks close/hide/role rehydrate until release',async()=>{
 const f=fixture(),h=f.rt.hotOwner,scope=h.owner(f.child);assert.equal(scope.projectId,'project-A');assert.equal(scope.tabId,'A');
 const prep=h.call(f.child,'prepare');assert.equal(h.reserved(f.child),true);
 assert.equal(f.reply({ready:true,owner:scope,leaseId:'lease'}, {},{sender:f.other.webContents,senderFrame:f.other.webContents.mainFrame}),false);
 assert.equal(f.reply({ready:true,owner:scope,leaseId:'lease'}, {owner:{...scope,documentGeneration:'old'}}),false);
 assert.equal(f.reply({ready:true,owner:scope,leaseId:'lease'}),true);assert.equal((await prep).leaseId,'lease');
 const original=f.rt.auxiliaryBootstrap.get(f.child.webContents.id);
 assert.equal(f.open('B').deferred,true);assert.equal(f.open('A').deferred,true);
 assert.equal(f.rt.auxiliaryBootstrap.get(f.child.webContents.id),original);
 assert.equal(f.rt.closeAuxiliaryWindowForReal(f.child),false);assert.equal(f.rt.hideDedicatedAuxiliaryWindow(f.child),false);
 assert.equal(await f.rt.requestAuxiliaryRoleSnapshot(f.child),null);assert.equal(f.child.closes,0);
 assert.equal(f.rt.syncPluginActivityWindows(f.owner.webContents.id,{enabled:[],disabledPlugins:['plugin']},()=>null),0);
 const cp=h.call(f.child,'checkpoint',{leaseId:'lease'});assert.equal(f.reply({owner:scope,leaseId:'lease',receipt:'cp',artifactRevision:7,pluginState:{rows:2}}),true);assert.equal((await cp).receipt,'cp');
 const verify=h.call(f.child,'verifyCheckpoint',{leaseId:'lease',receipt:'cp',artifactRevision:7});assert.equal(f.reply(true),true);assert.equal(await verify,true);
 const release=h.call(f.child,'release',{leaseId:'lease'});assert.equal(f.reply({state:'released'}),true);assert.equal((await release).state,'released');assert.equal(h.reserved(f.child),false);
 assert.equal(f.rt.closeAuxiliaryWindowForReal(f.child),true);assert.equal(f.child.closes,1);
});
test('prepare timeout fails closed, late exact receipt only permits release',async()=>{
 const f=fixture(),h=makeTransport({bootstrapFor:w=>f.rt.auxiliaryBootstrap.get(w.webContents.id),isReady:()=>true,expectedUrl,timeoutMs:10});
 const scope=h.owner(f.child),prep=h.call(f.child,'prepare');assert.equal(await prep,null);assert.equal(h.reserved(f.child),true);
 const request=f.child.messages.at(-1)[1],event={sender:f.child.webContents,senderFrame:f.child.webContents.mainFrame};
 assert.equal(h.reply(event,{requestId:request.requestId,method:'prepare',owner:scope,result:{ready:true,owner:scope,leaseId:'late'}}),true);
 assert.equal(await h.call(f.child,'checkpoint',{leaseId:'late'}),null);
 const release=h.call(f.child,'release',{leaseId:'late'});const r=f.child.messages.at(-1)[1];
 assert.equal(h.reply(event,{requestId:r.requestId,method:'release',owner:scope,result:{state:'released'}}),true);
 assert.equal((await release).state,'released');assert.equal(h.reserved(f.child),false);
});
test('navigation revokes old document and rejects stale child reply',async()=>{
 const f=fixture(),h=f.rt.hotOwner,old=h.owner(f.child),prep=h.call(f.child,'prepare');const request=f.child.messages.at(-1)[1];
 f.child.webContents.emit('did-start-navigation');assert.equal(await prep,null);assert.equal(h.reserved(f.child),false);
 assert.notEqual(h.owner(f.child).documentGeneration,old.documentGeneration);
 assert.equal(h.reply({sender:f.child.webContents,senderFrame:f.child.webContents.mainFrame},{requestId:request.requestId,method:'prepare',owner:old,result:{ready:true,owner:old,leaseId:'late'}}),false);
});

test('private preload receiver dispatches real Core owner controller only in native scope',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const {createBridge}=require('../desktop/preload-modules/auxiliary-hot-owner-bridge');
 const source=fs.readFileSync(path.join(process.cwd(),'src/core/plugins/kernel/modules/hot-update-owner.js'),'utf8');
 const childSource=fs.readFileSync(path.join(process.cwd(),'src/plugin-window/hot-update-owner.js'),'utf8');
 const coreMod={exports:{}},coreCtx=vm.createContext({require:id=>({'./context':{},'./bootstrap':{},'./lifecycle':{},'./hot-update-connection':require('../src/core/plugins/kernel/modules/hot-update-connection')}[id]),module:coreMod,console});
 vm.runInContext(source,coreCtx);
 const f=fixture(),h=f.rt.hotOwner,owner=h.owner(f.child);
 const ipc=new EventEmitter();
 ipc.send=(_channel,payload)=>h.reply({sender:f.child.webContents,senderFrame:f.child.webContents.mainFrame},payload);
 const realSend=f.child.webContents.send;
 f.child.webContents.send=(channel,payload)=>{realSend(channel,payload);if(channel==='windows:activityHotOwnerRequest')ipc.emit(channel,{},payload);};
 const bridge=createBridge(ipc),window={},body={inert:false};
 vm.runInNewContext(childSource,{window});
 const identity=[{}, {}, {}],artifactRevision=7;let seq=0,releases=0,locked=false;
 const host=window.DKDSPluginWindowHotUpdateOwner.host({bridge,body:()=>body,readScope:()=>({ready:true,pluginId:owner.pluginId,version:owner.version,projectId:owner.projectId,tabId:owner.tabId,activityId:owner.activityId,identity,artifactRevision,pendingArtifacts:false})});
 assert.equal(bridge.currentHotUpdateOwner(),null);
 const instance={prepareHotUpdate:o=>({ready:true,owner:o,release:()=>{releases++;}})};
 const exact=coreMod.exports.create({readBinding:host.readHotUpdateOwner,inspect:()=>({instance,version:owner.version}),
  lock:()=>{assert.equal(locked,false);locked=true;return()=>{locked=false;};},freeze:host.freezeHotUpdateOwner,
  snapshot:vm.runInContext('(function(){return {rows:[1,2]};})',coreCtx),nonce:()=>String(++seq)});
 assert.equal(host.registerHotUpdateOwner(exact),true);assert.equal(host.registerHotUpdateOwner(exact),false);
 const prep=await h.call(f.child,'prepare');assert.equal(prep.ready,true);assert.equal(body.inert,true);assert.equal(locked,true);assert.equal(bridge.currentHotUpdateOwner(),null);
 const cp=await h.call(f.child,'checkpoint',{leaseId:prep.leaseId});assert.equal(cp.artifactRevision,7);assert.deepEqual(JSON.parse(JSON.stringify(cp.pluginState)),{rows:[1,2]});
 assert.equal(await h.call(f.child,'verifyCheckpoint',{leaseId:prep.leaseId,receipt:cp.receipt,artifactRevision:7}),true);
 const result=await h.call(f.child,'release',{leaseId:prep.leaseId});assert.equal(result.state,'released');assert.equal(releases,1);assert.equal(locked,false);assert.equal(body.inert,false);assert.equal(h.reserved(f.child),false);
});

test('failed prepare reconciliation retains the exact child lease for release only',async()=>{
 const f=fixture(),h=f.rt.hotOwner,scope=h.owner(f.child),prep=h.call(f.child,'prepare');
 assert.equal(f.reply({ready:false,owner:scope,leaseId:'reconcile',state:'reconcile-required'}),true);
 assert.equal(await prep,null);assert.equal(h.reserved(f.child),true);assert.equal(h.leaseFor(f.child),'reconcile');
 assert.equal(await h.call(f.child,'checkpoint',{leaseId:'reconcile'}),null);
 const release=h.call(f.child,'release',{leaseId:'reconcile'});assert.equal(f.reply({state:'released'}),true);
 assert.equal((await release).state,'released');assert.equal(h.reserved(f.child),false);
});

test('native resource witness is computed under owner reservation and changed epoch fails closed',async()=>{
 const f=fixture();let busy=true,epoch=7,h;
 h=makeTransport({bootstrapFor:w=>f.rt.auxiliaryBootstrap.get(w.webContents.id),isReady:()=>true,expectedUrl,dispatchWitness:(w,method,scope)=>{
  assert.equal(h.reserved(w),true);return busy?null:{connectivity:{owner:scope,resourceEpoch:epoch},allowRelease:method==='release'};
 }});
 const scope=h.owner(f.child),before=f.child.messages.length;
 assert.equal((await h.call(f.child,'prepare')).reason,'native-resources-busy');assert.equal(h.reserved(f.child),false);assert.equal(f.child.messages.length,before);
 busy=false;const prep=h.call(f.child,'prepare'),msg=f.child.messages.at(-1)[1];
 assert.equal(msg.witness.connectivity.resourceEpoch,7);assert.deepEqual(msg.witness.connectivity.owner,scope);
 const ev={sender:f.child.webContents,senderFrame:f.child.webContents.mainFrame};
 assert.equal(h.reply(ev,{requestId:msg.requestId,method:'prepare',owner:scope,result:{ready:true,owner:scope,leaseId:'hold'}}),true);
 assert.equal((await prep).ready,true);busy=true;
 assert.equal(await h.call(f.child,'verifyCheckpoint',{leaseId:'hold',receipt:'cp'}),null);assert.equal(h.reserved(f.child),true);
});


test('native repeated source identity is exact previously published document, not inferred from a fresh or wrong project',()=>{
 const wc=new EventEmitter();wc.id=17;wc.mainFrame={url:expectedUrl};wc.isDestroyed=()=>false;
 const win=new EventEmitter();win.webContents=wc;win.isDestroyed=()=>false;
 const seed={pluginId:'com.dkts.keithley-4200',ownerId:'17',projectId:'p',tabId:'t',activityId:'dkts-keithley-4200',sessionId:'published-session',documentGeneration:'published-document',version:'0.8.265'};
 const bootstrap={ownerWebContentsId:17,projectTabId:'t',project:{host:{projectId:'p'}},activityId:seed.activityId,pluginWindow:{pluginId:seed.pluginId,version:seed.version}};
 const transport=makeTransport({bootstrapFor:()=>bootstrap,isReady:()=>true,expectedUrl,initialDocumentIdentity:()=>seed});
 assert.deepEqual(transport.owner(win),seed);bootstrap.projectTabId='different';assert.equal(transport.owner(win),null);bootstrap.projectTabId='t';
 wc.emit('did-start-navigation');assert.notEqual(transport.owner(win).documentGeneration,seed.documentGeneration);
 const invalid=makeTransport({bootstrapFor:()=>bootstrap,isReady:()=>true,expectedUrl,initialDocumentIdentity:()=>({...seed,version:'0.8.999'})});assert.equal(invalid.owner(win),null);
});

test('native pure supports query has exact source frame, no record/witness/gate and timeout cleanup',async()=>{
 const wc=new EventEmitter();wc.id=9;wc.mainFrame={url:expectedUrl};wc.isDestroyed=()=>false;
 const win=new EventEmitter();win.webContents=wc;win.isDestroyed=()=>false;
 const bootstrap={ownerWebContentsId:9,projectTabId:'t',project:{host:{projectId:'p'}},activityId:'top',pluginWindow:{pluginId:'plugin',version:'1'}};
 let packet,holds=0;wc.send=(_channel,p)=>{packet=p;};const transport=makeTransport({bootstrapFor:()=>bootstrap,isReady:()=>true,expectedUrl,timeoutMs:10,dispatchWitness:()=>{holds++;throw Error('support must not hold');}});
 const event={sender:wc,senderFrame:wc.mainFrame},reply=(result,e=event)=>transport.reply(e,{requestId:packet.requestId,method:packet.method,owner:packet.owner,result});
 const query=transport.call(win,'supports');assert.equal(packet.supportOnly,true);assert.equal(packet.checkpointIdle,false);assert.equal(packet.witness,null);assert.equal(transport.reserved(win),false);assert.equal(transport.localPending(win),false);
 assert.equal(reply({supported:true},{sender:wc,senderFrame:{url:expectedUrl}}),false);assert.equal(reply({supported:true}),true);assert.deepEqual(await query,{supported:true});assert.equal(holds,0);
 const scopeFields={pluginId:'plugin',version:'1',projectId:'p',tabId:'t',activityId:'top'};const current=transport.call(win,'currentScope');assert.equal(packet.checkpointIdle,false);assert.equal(reply(scopeFields),true);assert.deepEqual(await current,scopeFields);const mismatch=transport.call(win,'currentScope');assert.equal(reply({...scopeFields,projectId:'foreign'}),true);assert.equal(await mismatch,null);
 const wrong=transport.call(win,'supports');assert.equal(reply({supported:true,ready:true}),true);assert.equal(await wrong,null);
 const timeout=transport.call(win,'supports');assert.equal(await timeout,null);assert.equal(transport.reserved(win),false);assert.equal(transport.localPending(win),false);
 const nav=transport.call(win,'supports');wc.emit('did-start-navigation');assert.equal(await nav,null);assert.equal(holds,0);
 transport.dispose(win);assert.equal(wc.listenerCount('did-start-navigation'),0);
});
test('main-only private preload supports query never advertises checkpoint idle or invokes prepare',()=>{
 const {createBridge}=require('../desktop/preload-modules/auxiliary-hot-owner-bridge'),ipc=new EventEmitter(),out=[];
 ipc.send=(_channel,p)=>out.push(p);
 const owner={pluginId:'plugin',ownerId:'9',projectId:'p',tabId:'t',activityId:'top',sessionId:'s',documentGeneration:'d',version:'1'};
 let called=0;const bridge=createBridge(ipc,{allowPreflight:true});assert.equal(bridge.configureHotUpdateOwner({prepare(){throw Error('must not prepare');},checkpoint(){},verifyCheckpoint(){},release(){},supports(scope){called++;assert.deepEqual(scope,owner);assert.equal(bridge.currentHotUpdateOwner().checkpointIdle,false);return {supported:true};},currentScope(){assert.equal(bridge.currentHotUpdateOwner().checkpointIdle,false);return {pluginId:'plugin',version:'1',projectId:'p',tabId:'t',activityId:'top'};}}),true);
 const packet={requestId:'q',method:'supports',owner,supportOnly:true,checkpointIdle:false,witness:null,args:{owner}};ipc.emit('windows:activityHotOwnerRequest',{},packet);assert.equal(called,1);assert.deepEqual(out[0].result,{supported:true});assert.equal(bridge.currentHotUpdateOwner(),null);
 ipc.emit('windows:activityHotOwnerRequest',{},{...packet,method:'currentScope'});assert.equal(out[1].result.projectId,'p');ipc.emit('windows:activityHotOwnerRequest',{},{...packet,checkpointIdle:true});assert.equal(called,1);
 const other=new EventEmitter(),dedicated=createBridge(other);other.send=()=>{throw Error('dedicated must not reply');};assert.equal(dedicated.configureHotUpdateOwner({prepare(){},checkpoint(){},verifyCheckpoint(){},release(){},supports(){throw Error('must not supports');}}),true);other.emit('windows:activityHotOwnerRequest',{},packet);
});
