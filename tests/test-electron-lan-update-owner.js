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
 const safety={prepareForQuit:reason=>effects.push(['prepare',reason]),pathsInside:()=>[]};
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.js'),'utf8');
 const a=main.indexOf("  ipcMain.handle('update:getStatus'"),b=main.indexOf("  ipcMain.handle('plugins:listExternal'",a);
 assert(a>=0&&b>a);
 vm.runInNewContext(main.slice(a,b),{ipcMain:{handle:(name,fn)=>handlers[name]=fn},lanUpdater,identifyPluginDocument,getProjectFileSafety:()=>safety,path,process,console});
 assert.equal((await handlers['update:getStatus'](foreign)).running,true);assert.equal((await handlers['update:getSettings'](foreign)).serverUrl,'fixture');
 const names=['setSettings','checkNow','downloadNow','installNow'];
 for(const event of [foreign,child])for(const name of names)await assert.rejects(handlers['update:'+name](event,{}),/current main document/);
 wc.emit('did-start-navigation');wc.mainFrame={url:wc.mainFrame.url};
 for(const name of names)await assert.rejects(handlers['update:'+name](owner,{}),/current main document/);
 assert.deepEqual(effects,[]);
 const current={sender:wc,senderFrame:wc.mainFrame};
 for(const name of names)await handlers['update:'+name](current,{serverUrl:'chosen-by-main'});
 assert.deepEqual(effects,[['settings',{serverUrl:'chosen-by-main'}],['check'],['download'],['prepare','explicit-update-install'],['install']]);
});
