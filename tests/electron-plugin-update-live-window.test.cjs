'use strict';
const {EventEmitter}=require('node:events');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createAuxiliaryWindowRuntime}=require('../desktop/main-modules/auxiliary-window-runtime');
function fixture(){
  const windows=[];
  class Window extends EventEmitter{
    constructor(){super();this.destroyed=false;this.closes=0;this.shows=0;this.focuses=0;this.webContents=new EventEmitter();this.webContents.id=windows.length+1;this.messages=[];this.webContents.send=(...args)=>this.messages.push(args);windows.push(this);}
    static getAllWindows(){return windows.filter(w=>!w.destroyed);}
    setMenuBarVisibility(){} loadFile(){} isDestroyed(){return this.destroyed;} isMinimized(){return false;}
    show(){this.shows++;} focus(){this.focuses++;} hide(){}
    close(){this.closes++;const e={preventDefault(){}};this.emit('close',e);}
    finishClose(){this.destroyed=true;this.emit('closed');}
  }
  const owner=new Window(),otherOwner=new Window();
  let version='1',reuse=true;
  const spec=(activity)=>({activity,pluginId:activity==='other'?'other-plugin':'plugin',source:'builtin-override',version:activity==='other'?'1':version,revision:activity==='other'?'1':version,reuse,persistence:'project',packageFiles:{'old.js':version}});
  const host=createAuxiliaryWindowRuntime({app:{},BrowserWindow:Window,appRoot:'.',resolveConfiguredPluginWindow:spec,listConfiguredPluginWindows:()=>[],nativeWindowBackground:()=>'',commonWindowPreferences:()=>({}),isAppQuitting:()=>false});
  function open(activityId='main',projectTabId='A',payload={},win=owner){return host.createOrFocusAuxiliaryWindow(win,{activityId,projectTabId,project:{marker:projectTabId},artifactRevision:1,...payload});}
  return {windows,owner,otherOwner,host,open,update(){version='2';reuse=false;},ready(w,mode='full-open'){host.markAuxiliaryWindowReady(w,{startupProfile:{prewarmMode:mode}});}};
}
test('replacement pins live renderer and routes its original project checkpoint',()=>{
 const f=fixture();f.open();const old=f.windows.at(-1);f.ready(old);const bootstrap=f.host.auxiliaryBootstrap.get(old.webContents.id);old.messages=[];
 f.update();
 const r=f.open('main','A',{project:{marker:'replacement'},artifactRevision:99});
 assert.equal(r.pendingUpdate,true);assert.equal(r.reused,true);assert.equal(r.currentVersion,'1');assert.equal(r.pendingVersion,'2');assert.equal(r.ready,true);
 assert.equal(old.closes,0);assert.equal(old.focuses,2);assert.equal(f.windows.length,3);
 assert.equal(f.host.auxiliaryBootstrap.get(old.webContents.id),bootstrap);assert.equal(bootstrap.pluginWindow.packageFiles['old.js'],'1');
 assert.deepEqual(old.messages,[['windows:activityWillShow']]);
 const delta={newRows:[{value:23}]};
 assert.equal(f.host.routeArtifactDelta({sender:old.webContents},{artifactDelta:delta}),true);
 const checkpoint=f.owner.messages.at(-1);
 assert.equal(checkpoint[0],'windows:activityProjectSnapshot');assert.equal(checkpoint[1].projectTabId,'A');assert.equal(checkpoint[1].artifactDelta,delta);
});
test('new version defers prewarm and different owner, project and same-plugin activity',()=>{
 const f=fixture();f.open();const old=f.windows.at(-1);f.ready(old);old.messages=[];f.update();
 for(const r of [f.open('main','A',{prewarm:true}),f.open('main','B'),f.open('different','A'),f.open('main','A',{},f.otherOwner)]){assert.equal(r.deferred,true);assert.equal(r.reused,false);}
 assert.equal(old.closes,0);assert.equal(f.windows.length,3);assert.deepEqual(old.messages,[]);
 assert.equal(f.open('other','A').reused,false);assert.equal(f.windows.length,4);
});
test('old prewarm is never promoted using new package metadata',()=>{
 const f=fixture();f.open('main','A',{prewarm:true});const old=f.windows.at(-1);f.ready(old,'runtime-only');f.update();
 assert.equal(f.open('main','A').deferred,true);assert.equal(old.shows,0);assert.equal(old.closes,0);assert.equal(f.host.auxiliaryBootstrap.get(old.webContents.id).prewarm,true);
});
test('explicit close must finish before another revision is created',()=>{
 const f=fixture();f.open();const old=f.windows.at(-1);f.ready(old);f.update();
 f.host.closeAuxiliaryWindowForReal(old);assert.equal(old.closes,1);
 assert.equal(f.open().deferred,true);assert.equal(f.windows.length,3);
 old.finishClose();assert.equal(f.open().reused,false);assert.equal(f.windows.length,4);
 assert.equal(f.host.auxiliaryBootstrap.get(f.windows.at(-1).webContents.id).pluginWindow.version,'2');
});
test('same version retains normal reuse and project rehydration',()=>{
 const f=fixture();f.open();const old=f.windows.at(-1);f.ready(old);old.messages=[];
 assert.equal(f.open('main','B').synchronized,true);assert.equal(old.closes,0);
 assert.equal(f.host.auxiliaryBootstrap.get(old.webContents.id).projectTabId,'B');assert.equal(old.messages[0][0],'windows:activityBootstrapChanged');
});

test('Core activity caller distinguishes pinned old focus from deferred open',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(process.cwd(),'src/core/plugins/kernel/modules/activity/shell.js'),'utf8');
 let response={pendingUpdate:true,deferred:true,currentVersion:'1',pendingVersion:'2'};
 const statuses=[];
 const state={host:{openActivityWindow:async()=>response,setStatus:s=>statuses.push(s)}};
 const stubs={'../context':{state},'../bootstrap':{},'../events/history':{activityRows:()=>[{pluginId:'plugin',value:{id:'main',role:'top'}}]},'../shell/context-toolbar':{},'../host-facade':{}};
 const module={exports:{}};
 vm.runInNewContext(source,{module,require:id=>stubs[id],console});
 assert.equal(await module.exports.setActiveActivity('main'),false);
 assert.match(statuses.at(-1),/暂未打开新工作区/);
 response={pendingUpdate:true,deferred:false,reused:true,currentVersion:'1',pendingVersion:'2'};
 assert.equal(await module.exports.setActiveActivity('main'),'window');
 assert.match(statuses.at(-1),/继续使用当前旧工作区/);
});

test('registry sync never mistakes a replaced/missing definition for owning lifecycle',()=>{
 const f=fixture();f.open();const old=f.windows.at(-1),id=f.owner.webContents.id;f.ready(old);
 const sync=(payload,pkg)=>f.host.syncPluginActivityWindows(id,payload,()=>pkg);
 assert.equal(sync({enabled:['main'],prewarm:[]},null),0);
 for(const pkg of [null,{manifest:{version:'2'},installedAt:'2'},{manifest:{version:'1'},installedAt:'new-generation'}])assert.equal(sync({enabled:[],prewarm:[]},pkg),0);
 assert.equal(old.closes,0);
 assert.equal(sync({enabled:[],prewarm:[]},{manifest:{version:'1'},installedAt:'1'}),1);
 assert.equal(old.closes,1);
});
test('changed version can still close through explicit owner disable and stale prewarm preference',()=>{
 const f=fixture(),id=f.owner.webContents.id;f.open();const old=f.windows.at(-1);f.update();
 assert.equal(f.host.syncPluginActivityWindows(id,{enabled:[],disabledPlugins:['plugin']},()=>null),1);assert.equal(old.closes,1);
 const g=fixture();g.open('main','A',{prewarm:true});const pre=g.windows.at(-1);g.ready(pre,'runtime-only');g.update();
 assert.equal(g.host.syncPluginActivityWindows(g.owner.webContents.id,{enabled:['main'],prewarm:[],disabledPrewarmPlugins:['plugin']},()=>null),1);assert.equal(pre.closes,1);
});
