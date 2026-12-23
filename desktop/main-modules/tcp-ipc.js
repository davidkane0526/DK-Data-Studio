'use strict';
const {createTcpRuntime}=require('./tcp-runtime');
function installTcpIpc(ipcMain,options={}){
 const tcpRuntime=createTcpRuntime({certifiedHotOwner:options.certifiedHotOwner});
 const origins=new WeakMap();
 function currentOrigin(wc,frame,create=false){
  if(!wc||wc.isDestroyed?.()||frame!==wc.mainFrame)return null;
  let row=origins.get(wc);
  if(row&&row.frame===frame&&row.valid)return row;
  if(!create)return null;
  row={frame,valid:true,opaque:Object.freeze({})};origins.set(wc,row);
  const invalidate=()=>{row.valid=false;};wc.once('did-start-navigation',invalidate);wc.once('render-process-gone',invalidate);wc.once('destroyed',invalidate);
  return row;
 }
 ipcMain.handle('tcp:open',(event,payload={})=>tcpRuntime.open(payload,currentOrigin(event?.sender,event?.senderFrame,true)?.opaque||null));
 ipcMain.handle('tcp:exchange',(event,payload={})=>tcpRuntime.exchange(payload,options.credentialFor?.(event)||null));
 ipcMain.handle('tcp:close',(event,payload={})=>tcpRuntime.close(payload,options.credentialFor?.(event)||null));
 return Object.freeze({closeAll:()=>tcpRuntime.closeAll(),sessionCount:()=>tcpRuntime.sessionCount(),hotAuthority:tcpRuntime.hotAuthority,soleSessionId:origin=>tcpRuntime.soleSessionId(origin),nativeOrigin:wc=>currentOrigin(wc,wc?.mainFrame)?.opaque||null});
}
module.exports={installTcpIpc};
