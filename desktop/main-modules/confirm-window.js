'use strict';
const path=require('path');
const {pathToFileURL}=require('node:url');
const WIDTH=460,MIN_HEIGHT=140,MAX_HEIGHT=640,OPEN_TIMEOUT_MS=10000;
// Asks a person in the framework's own dialog style, outside the main page.
// The three channels exist only on this window's own webContents, so scripts in
// the main page cannot answer. Closing the window means "no".
function createConfirmWindow({BrowserWindow,appRoot,backgroundColor=()=>undefined}){
  let open=false;
  return function confirm(parent,{tone='info',title,message,meta=[],accept='确定',cancel='取消'}){
    if(open)return Promise.reject(new Error('另一个确认窗口已经打开。'));
    open=true;
    return new Promise((resolve,reject)=>{
      const owner=parent&&!parent.isDestroyed()?parent:null;
      let win=null,timer=null,settled=false,readyAt=null;
      const settle=(value,error)=>{
        if(settled)return;settled=true;open=false;clearTimeout(timer);
        if(win&&!win.isDestroyed())win.destroy();
        if(owner&&!owner.isDestroyed()&&owner.isVisible())owner.focus();
        if(error)reject(error);else resolve(value);
      };
      try{
        win=new BrowserWindow({width:WIDTH,height:MAX_HEIGHT,useContentSize:true,show:false,frame:false,resizable:false,minimizable:false,maximizable:false,fullscreenable:false,
          skipTaskbar:!!owner,title:String(title),backgroundColor:backgroundColor(),...(owner?{parent:owner,modal:true}:{}),
          webPreferences:{preload:path.join(appRoot,'desktop','confirm-preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
        const {webContents}=win,file=path.join(appRoot,'src','confirm-window','index.html');
        const expected=pathToFileURL(file).href;
        const local=event=>{
          const frame=event?.senderFrame;
          if(settled||event?.sender!==webContents||!frame||frame!==webContents.mainFrame||frame.url!==expected||owner?.isDestroyed())throw Error('确认窗口已失效。');
        };
        webContents.setWindowOpenHandler(()=>({action:'deny'}));
        webContents.on('will-navigate',event=>event.preventDefault());
        webContents.on('render-process-gone',()=>settle(false));
        win.on('closed',()=>settle(false));
        webContents.ipc.handle('confirm:view',event=>{local(event);return {tone,title:String(title),message:String(message),meta,accept,cancel};});
        webContents.ipc.handle('confirm:ready',(event,height)=>{
          local(event);if(readyAt!==null)throw Error('确认窗口已打开。');
          clearTimeout(timer);
          win.setContentSize(WIDTH,Math.max(MIN_HEIGHT,Math.min(MAX_HEIGHT,Math.ceil(Number(height)||MIN_HEIGHT))));
          if(owner&&!owner.isDestroyed()){
            const a=owner.getBounds(),b=win.getBounds();
            win.setPosition(Math.round(a.x+(a.width-b.width)/2),Math.round(a.y+(a.height-b.height)/2));
          }else win.center();
          win.show();readyAt=Date.now();
        });
        webContents.ipc.handle('confirm:answer',(event,accepted)=>{
          local(event);if(accepted===true&&(readyAt===null||Date.now()-readyAt<350))throw Error('确认操作尚未就绪。');
          setImmediate(()=>settle(accepted===true));
        });
        timer=setTimeout(()=>settle(false,new Error('确认窗口未能打开。')),OPEN_TIMEOUT_MS);
        win.loadFile(file).catch(error=>settle(false,error));
      }catch(error){settle(false,error);}
    });
  };
}
module.exports=Object.freeze({createConfirmWindow});
