'use strict';
// R-20261208-007: built-in screenshot and screen recording of the app's own window.
// Screenshots go to Pictures/<app name>, recordings to Videos/<app name>.
const fs=require('fs'),path=require('path');
const {randomUUID}=require('node:crypto');

const NAME=/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,80}\.(png|mp4|webm)$/u;
function safeName(value,ext){
  const name=path.basename(String(value||''));
  if(NAME.test(name)&&name.toLowerCase().endsWith('.'+ext))return name;
  if(ext!=='png'&&NAME.test(name)&&/\.(mp4|webm)$/i.test(name))return name;
  const d=new Date(),p=n=>String(n).padStart(2,'0');
  return `capture-${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}
async function writeCapture(dir,name,buffer){
  const ext=path.extname(name),base=name.slice(0,-ext.length);
  for(let n=1;;n++){
    const file=path.join(dir,n===1?name:`${base}-${n}${ext}`);
    try{await fs.promises.writeFile(file,buffer,{flag:'wx'});return {path:file};}
    catch(error){if(error.code!=='EEXIST')throw error;}
  }
}
function installScreenCaptureIpc({app,ipcMain,BrowserWindow,desktopCapturer,session,webContents,dialog}){
  const destinations=new WeakMap();
  async function folder(sender,kind,id){
    if(id){
      const selected=destinations.get(sender);
      if(selected?.id!==id)throw new Error('请重新选择采集保存文件夹。');
      return selected.path;
    }
    const dir=path.join(app.getPath(kind),app.getName());
    await fs.promises.mkdir(dir,{recursive:true});
    return dir;
  }
  ipcMain.handle('capture:pickDirectory',async event=>{
    const win=BrowserWindow.fromWebContents(event.sender);
    if(!win||win.isDestroyed())return null;
    const picked=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory']});
    if(picked.canceled||!picked.filePaths[0])return null;
    const selected={id:randomUUID(),path:picked.filePaths[0]};
    destinations.set(event.sender,selected);
    return {id:selected.id,name:selected.path};
  });
  ipcMain.handle('capture:screenshot',async(event,payload={})=>{
    const win=BrowserWindow.fromWebContents(event.sender);
    if(!win||win.isDestroyed())throw new Error('找不到要截取的窗口');
    const image=await win.webContents.capturePage();
    if(image.isEmpty())throw new Error('窗口画面为空');
    return writeCapture(await folder(event.sender,'pictures',payload.directoryId),safeName(payload.name,'png'),image.toPNG());
  });
  ipcMain.handle('capture:saveRecording',async(event,payload={})=>{
    const bytes=payload?.bytes;
    if(!(bytes instanceof Uint8Array)||!bytes.length)throw new Error('录屏没有画面');
    const name=safeName(payload?.name,/\.mp4$/i.test(String(payload?.name||''))?'mp4':'webm');
    return writeCapture(await folder(event.sender,'videos',payload.directoryId),name,Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength));
  });
  // getDisplayMedia from a window records that window only; no picker, no other windows or screens.
  session.defaultSession.setDisplayMediaRequestHandler(async(request,callback)=>{
    try{
      const contents=request.frame?webContents.fromFrame(request.frame):null;
      const win=contents?BrowserWindow.fromWebContents(contents.hostWebContents||contents):null;
      if(!win||win.isDestroyed())return callback({});
      const id=win.getMediaSourceId();
      const sources=await desktopCapturer.getSources({types:['window'],thumbnailSize:{width:0,height:0}});
      const source=sources.find(row=>row.id===id);
      callback(source?{video:source}:{});
    }catch{callback({});}
  });
}
module.exports={installScreenCaptureIpc,safeName};
