'use strict';
// Main-process bindings only. The existing primary-document attestation
// is supplied by the owner coordinator; there is no arbitrary IPC forwarder.
const crypto=require('node:crypto');
const failure=()=>Error('SMB 原生目录只能由当前主窗口选取。');
const shape=(value,keys)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join('|')===keys.slice().sort().join('|');
function install({ipcMain,fromEvent,host}={}){
 if(typeof ipcMain?.handle!=='function'||typeof fromEvent!=='function'||!host?.pick||!host?.revokeOwner)throw failure();
 const docs=new WeakMap();
 function owned(event){
  const win=fromEvent(event),wc=win?.webContents,frame=event?.senderFrame;
  if(!win||!wc||event.sender!==wc||!frame||frame!==wc.mainFrame)throw failure();
  let doc=docs.get(win);
  if(!doc){
   doc={owner:null};docs.set(win,doc);
   const invalidate=()=>{
    const old=doc.owner;doc.owner=null;
    if(old)void Promise.resolve(host.revokeOwner(old)).catch(()=>{});
   };
   wc.on('did-start-navigation',(_event,_url,_sameDocument,isMainFrame)=>{if(isMainFrame!==false)invalidate();});
   for(const name of ['did-navigate','did-finish-load','render-process-gone','destroyed'])wc.on(name,invalidate);
   win.on('closed',invalidate);
  }
  if(doc.owner&&doc.owner.frame!==frame){
   const old=doc.owner;doc.owner=null;void Promise.resolve(host.revokeOwner(old)).catch(()=>{});
  }
  if(!doc.owner){
   const owner={window:win,frame,document:crypto.randomUUID(),live:()=>{
    try{return doc.owner===owner&&wc.mainFrame===frame&&fromEvent({sender:wc,senderFrame:frame})===win;}catch{return false;}
   }};
   doc.owner=Object.freeze(owner);
  }
  if(!doc.owner.live())throw failure();return doc.owner;
 }
 async function run(event,fn){
  const owner=owned(event);
  try{
   const result=await fn(owner);
   if(!owner.live())throw failure();
   return result;
  }catch(error){
   if(!owner.live()){await host.revokeOwner(owner).catch(()=>{});throw failure();}
   throw error;
  }
 }
 // These are deliberately smb:* so the existing connectivity admission
 // tracks actual outstanding native work. Status/revoke don't open a picker.
 const empty=args=>{if(args.length)throw failure();};
 ipcMain.handle('smb:pickerStatus',(event,...args)=>{empty(args);owned(event);return host.supported()===true;});
 ipcMain.handle('smb:pickerPick',(event,...args)=>{empty(args);return run(event,owner=>host.pick(owner));});
 ipcMain.handle('smb:pickerList',(event,payload,...args)=>{
  if(args.length||!shape(payload,['relative'])||typeof payload.relative!=='string')throw failure();
  return run(event,owner=>host.list(owner,payload.relative));
 });
 ipcMain.handle('smb:pickerRead',(event,payload,...args)=>{
  if(args.length||!shape(payload,['paths'])||!Array.isArray(payload.paths)||payload.paths.length<1||payload.paths.length>32||payload.paths.some(path=>typeof path!=='string'))throw failure();
  return run(event,owner=>host.read(owner,payload.paths.slice()));
 });
 ipcMain.handle('smb:pickerRevoke',(event,...args)=>{empty(args);return run(event,owner=>host.revoke(owner));});
 ipcMain.handle('smb:pickerClose',(event,...args)=>{empty(args);return run(event,owner=>host.close(owner));});
}
module.exports=Object.freeze({install});
