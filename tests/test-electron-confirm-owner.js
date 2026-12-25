'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {createConfirmWindow}=require('../desktop/main-modules/confirm-window');
test('shared framework confirmation is isolated to its own exact main frame and trusted armed button window',async()=>{
 let current;
 class Window extends EventEmitter{
   constructor(options){super();current=this;this.options=options;this.handlers={};this.webContents=new EventEmitter();
     this.webContents.ipc={handle:(k,fn)=>this.handlers[k]=fn};this.webContents.setWindowOpenHandler=fn=>this.open=fn;
     this.webContents.mainFrame={};this.destroyed=false;}
   isDestroyed(){return this.destroyed;}destroy(){this.destroyed=true;this.emit('closed');}
   setContentSize(){}setPosition(){}center(){}show(){this.shown=true;}getBounds(){return {x:0,y:0,width:480,height:640};}
   loadFile(file){this.webContents.mainFrame.url=pathToFileURL(file).href;return Promise.resolve();}
 }
 const parent={isDestroyed:()=>false,isVisible:()=>true,focus(){},getBounds:()=>({x:0,y:0,width:900,height:700})};
 const confirm=createConfirmWindow({BrowserWindow:Window,appRoot:path.resolve(__dirname,'..')});
 const pending=confirm(parent,{title:'确认安装生成插件',tone:'warning',message:'exact',meta:[['SHA-256','a'.repeat(64)]],accept:'安装',cancel:'取消'});
 const win=current,wc=win.webContents;
 assert.equal(win.options.parent,parent);assert.equal(win.options.modal,true);assert.equal(win.options.webPreferences.sandbox,true);
 assert.match(win.options.webPreferences.preload,/confirm-preload\.js$/);assert.equal(win.options.webPreferences.nodeIntegration,false);
 assert.equal(win.open().action,'deny');
 const own={sender:wc,senderFrame:wc.mainFrame},foreign={sender:{},senderFrame:wc.mainFrame},child={sender:wc,senderFrame:{url:wc.mainFrame.url}};
 for(const event of [foreign,child])for(const key of ['confirm:view','confirm:ready','confirm:answer'])assert.throws(()=>win.handlers[key](event,true),/失效/);
 const expected=wc.mainFrame.url;wc.mainFrame.url='https://example.invalid/';
 assert.throws(()=>win.handlers['confirm:view'](own),/失效/);wc.mainFrame.url=expected;
 assert.equal(win.handlers['confirm:view'](own).meta[0][1],'a'.repeat(64));
 assert.throws(()=>win.handlers['confirm:answer'](own,true),/尚未就绪/);
 win.handlers['confirm:ready'](own,220);assert(win.shown);
 assert.throws(()=>win.handlers['confirm:answer'](own,true),/尚未就绪/);
 await new Promise(resolve=>setTimeout(resolve,370));win.handlers['confirm:answer'](own,true);
 assert.equal(await pending,true);assert(win.destroyed);
 assert.throws(()=>win.handlers['confirm:answer'](own,true),/失效/);
 const second=confirm(parent,{title:'Cancel',message:'exact'}),next=current;
 next.handlers['confirm:answer']({sender:next.webContents,senderFrame:next.webContents.mainFrame},false);
 assert.equal(await second,false);
});
