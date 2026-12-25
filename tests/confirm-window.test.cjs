'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{EventEmitter}=require('node:events');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const walk=dir=>fs.readdirSync(path.join(root,dir),{withFileTypes:true}).flatMap(e=>e.isDirectory()?(e.name==='generated'?[]:walk(dir+'/'+e.name)):/\.(c?js|html)$/.test(e.name)?[dir+'/'+e.name]:[]);
const {createConfirmWindow}=require('../desktop/main-modules/confirm-window');

function host({loads=true}={}){
  const windows=[];
  class BrowserWindow extends EventEmitter{
    constructor(options){super();this.options=options;this.dead=false;const handlers=new Map(),contents=new EventEmitter();this.handlers=handlers;
      this.webContents=Object.assign(contents,{ipc:{handle:(name,fn)=>handlers.set(name,fn)},setWindowOpenHandler:fn=>{this.opener=fn;}});windows.push(this);}
    loadFile(file){this.file=file;this.webContents.mainFrame={url:pathToFileURL(file).href};return loads?Promise.resolve():Promise.reject(new Error('missing page'));}
    isDestroyed(){return this.dead;}destroy(){this.dead=true;this.emit('closed');}
    setContentSize(w,h){this.size=[w,h];}getBounds(){return {x:0,y:0,width:460,height:200};}setPosition(){}center(){}show(){this.shown=true;}focus(){this.focused=true;}isVisible(){return true;}
  }
  return {BrowserWindow,windows};
}
const settled=()=>new Promise(resolve=>setImmediate(()=>setImmediate(resolve)));

test('no page or main process falls back to a native message box',()=>{
  const found=[...walk('src'),...walk('desktop')].filter(file=>/showMessageBox|showErrorBox|window\.(?:confirm|alert|prompt)\(/.test(read(file)));
  assert.deepEqual(found,[]);
});
test('only an explicit approval from its own window means yes',async()=>{
  for(const [reply,expected] of [[true,true],[false,false],['true',false]]){
    const {BrowserWindow,windows}=host(),parent=new BrowserWindow({});windows.length=0;
    const answer=createConfirmWindow({BrowserWindow,appRoot:root})(parent,{title:'安装更新',message:'继续？'}),win=windows[0];
    assert.equal(win.options.modal,true);assert.equal(win.options.parent,parent);assert.equal(win.options.webPreferences.sandbox,true);
    assert.deepEqual([...win.handlers.keys()].sort(),['confirm:answer','confirm:ready','confirm:view']);
    const own={sender:win.webContents,senderFrame:win.webContents.mainFrame};
    assert.equal(win.opener().action,'deny');assert.equal(win.handlers.get('confirm:view')(own).title,'安装更新');
    assert.throws(()=>win.handlers.get('confirm:answer')({sender:parent.webContents,senderFrame:win.webContents.mainFrame},true),/失效/);
    win.handlers.get('confirm:ready')(own,9999);assert.deepEqual(win.size,[460,640]);assert.equal(win.shown,true);
    if(reply===true){assert.throws(()=>win.handlers.get('confirm:answer')(own,true),/尚未就绪/);await new Promise(resolve=>setTimeout(resolve,370));}
    win.handlers.get('confirm:answer')(own,reply);
    assert.equal(await answer,expected);assert.equal(win.dead,true);assert.equal(parent.focused,true);
  }
});
test('closing or losing the page is no; one question at a time; a page that cannot open is an error',async()=>{
  const {BrowserWindow,windows}=host(),confirm=createConfirmWindow({BrowserWindow,appRoot:root});
  const first=confirm(null,{title:'a',message:'b'});
  await assert.rejects(confirm(null,{title:'c',message:'d'}),/已经打开/);
  windows[0].emit('closed');assert.equal(await first,false);
  const second=confirm(null,{title:'a',message:'b'});windows[1].webContents.emit('render-process-gone');assert.equal(await second,false);
  const broken=host({loads:false});
  await assert.rejects(createConfirmWindow({BrowserWindow:broken.BrowserWindow,appRoot:root})(null,{title:'a',message:'b'}),/missing page/);
  await settled();
});
test('the approval page takes trusted input only and loads no plugin code',()=>{
  const page=read('src/confirm-window/confirm.js'),html=read('src/confirm-window/index.html');
  assert.match(page,/event\.isTrusted\)answer\(true\)/);assert.match(page,/'Escape'/);
  assert.deepEqual([...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m=>m[1]),['./confirm.js']);
  assert.match(html,/default-src 'none'/);
});
