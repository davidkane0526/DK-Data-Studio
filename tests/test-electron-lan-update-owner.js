'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const {createOwnerIdentity}=require('../desktop/main-modules/plugin-hot-runtime');
test('actual LAN update mutation handlers require current main document; status/settings remain read-only and ordinary main remains functional',async()=>{
 const wc=new EventEmitter();wc.isDestroyed=()=>false;wc.mainFrame={url:'file:///fixture/src/index.html'};
 const owner={sender:wc,senderFrame:wc.mainFrame},foreign={sender:{},senderFrame:{url:wc.mainFrame.url}},child={sender:wc,senderFrame:{url:wc.mainFrame.url}};
 const identifyPluginDocument=createOwnerIdentity({primary:()=>({webContents:wc}),expectedUrl:wc.mainFrame.url,revoke:()=>{}});
 const handlers={},effects=[];
 const lanUpdater={getStatus:()=>({running:true}),getSettings:()=>({serverUrl:'fixture'}),
   setSettings:settings=>effects.push(['settings',settings]),checkNow:()=>effects.push(['check']),
   downloadNow:()=>effects.push(['download']),installNow:()=>effects.push(['install'])};
 let risky=false;const safety={prepareForQuit:reason=>effects.push(['prepare',reason]),pathsInside:()=>risky?['/fixture/project.dkds.json']:[]};
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.js'),'utf8');
 assert.match(main,/installLanUpdateIpc\(\{ipcMain,getLanUpdater:\(\)=>lanUpdater,getProjectFileSafety,identify:identifyPluginDocument\}\)/);
 const file=path.join(__dirname,'../desktop/main-modules/online-update-ipc.js'),source=fs.readFileSync(file,'utf8'),module={exports:{}};
 vm.runInNewContext(source,{module,exports:module.exports,require:name=>name==='path'?path:{},process,console:{error:()=>{}}});
 module.exports.installLanUpdateIpc({ipcMain:{handle:(name,fn)=>handlers[name]=fn},getLanUpdater:()=>lanUpdater,identify:identifyPluginDocument,getProjectFileSafety:()=>safety});
 assert.equal((await handlers['update:getStatus'](foreign)).running,true);assert.equal((await handlers['update:getSettings'](foreign)).serverUrl,'fixture');
 const names=['setSettings','checkNow','downloadNow','installNow'];
 for(const event of [foreign,child])for(const name of names)await assert.rejects(handlers['update:'+name](event,{}),/current main document/);
 wc.emit('did-start-navigation');wc.mainFrame={url:wc.mainFrame.url};
 for(const name of names)await assert.rejects(handlers['update:'+name](owner,{}),/current main document/);
 assert.deepEqual(effects,[]);
 const current={sender:wc,senderFrame:wc.mainFrame};
 for(const name of names)await handlers['update:'+name](current,{serverUrl:'chosen-by-main'});
 assert.deepEqual(effects,[['settings',{serverUrl:'chosen-by-main'}],['check'],['download'],['prepare','explicit-update-install'],['install']]);
 risky=true;
 assert.equal(await handlers['update:installNow'](current),false);
 assert.deepEqual(effects.at(-1),['prepare','explicit-update-install']);
 assert.equal(effects.filter(row=>row[0]==='install').length,1,'Open install-tree project must prevent another native replacement');
});

test('actual online and CSS mutation routes require current main without altering paired replacement or detached read-only status',async()=>{
 const wc=new EventEmitter();wc.isDestroyed=()=>false;wc.mainFrame={url:'file:///fixture/src/index.html'};
 const owner={sender:wc,senderFrame:wc.mainFrame},foreign={sender:{},senderFrame:{url:wc.mainFrame.url}},child={sender:wc,senderFrame:{url:wc.mainFrame.url}};
 const identify=createOwnerIdentity({primary:()=>({webContents:wc}),expectedUrl:wc.mainFrame.url,revoke:()=>{}});
 const handlers={},effects=[],portable={status:()=>({status:'available'}),check:()=>effects.push('check'),install:()=>effects.push('install')},hot={state:()=>({status:'current'}),css:()=>'.fixture{}',check:()=>effects.push('css-check')};
 const prepareNativeReplacement=()=>{},nativeReplacementFailed=()=>{};
 let risky=false;const safety={prepareForQuit:reason=>effects.push(reason),pathsInside:()=>risky?['/fixture/project.dkds.json']:[]};
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.js'),'utf8');
 assert.match(main,/installOnlineUpdateIpc\(\{ipcMain,app,getProjectFileSafety,prepareNativeReplacement,nativeReplacementFailed,identify:identifyPluginDocument\}\)/);
 const file=path.join(__dirname,'../desktop/main-modules/online-update-ipc.js'),source=fs.readFileSync(file,'utf8'),module={exports:{}};
 vm.runInNewContext(source,{module,exports:module.exports,require:name=>{
  if(name==='path')return path;
  if(name==='../native-update')return{createPortableUpdater:opts=>{assert.equal(opts.prepareNativeReplacement,prepareNativeReplacement);assert.equal(opts.nativeReplacementFailed,nativeReplacementFailed);return portable;}};
  if(name==='../ui-hot-update')return{createUiHotUpdater:()=>hot};
  throw Error(name);
 },__dirname:path.dirname(file),process});
 module.exports.installOnlineUpdateIpc({ipcMain:{handle:(name,fn)=>handlers[name]=fn},app:{getPath:()=>'/fixture',getVersion:()=> '3.72.104'},getProjectFileSafety:()=>safety,identify,prepareNativeReplacement,nativeReplacementFailed});
 assert.equal(handlers['onlineUpdate:status'](foreign).status,'available');assert.equal(handlers['uiHot:status'](foreign).status,'current');assert.equal(handlers['uiHot:css'](foreign),'.fixture{}');
 const names=['onlineUpdate:check','onlineUpdate:install','uiHot:check'];
 for(const event of [foreign,child])for(const name of names)await assert.rejects(handlers[name](event),/current main document/);
 wc.emit('did-start-navigation');wc.mainFrame={url:wc.mainFrame.url};
 for(const name of names)await assert.rejects(handlers[name](owner),/current main document/);
 assert.deepEqual(effects,[]);
 const current={sender:wc,senderFrame:wc.mainFrame};
 for(const name of names)await handlers[name](current);
 assert.deepEqual(effects,['check','explicit-online-update-install','install','css-check']);
 risky=true;await assert.rejects(handlers['onlineUpdate:install'](current),/当前打开的工程位于更新目标目录中/);
 assert.equal(effects.at(-1),'explicit-online-update-install');
 assert.equal(effects.filter(row=>row==='install').length,1,'Open install-tree project must prevent another native replacement');
});
