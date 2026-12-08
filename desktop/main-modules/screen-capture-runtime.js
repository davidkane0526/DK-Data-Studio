'use strict';
// R-20261208-007: built-in screenshot and screen recording of the app's own window.
// Screenshots go to Pictures/<app name>, recordings to Videos/<app name>.
const fs=require('fs'),path=require('path');

const NAME=/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,80}\.(png|mp4|webm)$/u;
function safeName(value,ext){
  const name=path.basename(String(value||''));
  if(NAME.test(name)&&name.toLowerCase().endsWith('.'+ext))return name;
  if(ext!=='png'&&NAME.test(name)&&/\.(mp4|webm)$/i.test(name))return name;
  const d=new Date(),p=n=>String(n).padStart(2,'0');
  return `capture-${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}
function uniquePath(dir,name){
  fs.mkdirSync(dir,{recursive:true});
  const ext=path.extname(name),base=name.slice(0,-ext.length);
  let file=path.join(dir,name),n=2;
  while(fs.existsSync(file))file=path.join(dir,`${base}-${n++}${ext}`);
  return file;
}
function installScreenCaptureIpc({app,ipcMain,BrowserWindow,desktopCapturer,session,webContents}){
  const folder=kind=>path.join(app.getPath(kind),app.getName());
  ipcMain.handle('capture:screenshot',async(event,payload={})=>{
    const win=BrowserWindow.fromWebContents(event.sender);
    if(!win||win.isDestroyed())throw new Error('找不到要截取的窗口');
    const image=await win.webContents.capturePage();
    if(image.isEmpty())throw new Error('窗口画面为空');
    const file=uniquePath(folder('pictures'),safeName(payload?.name,'png'));
    await fs.promises.writeFile(file,image.toPNG());
    return {path:file};
  });
  ipcMain.handle('capture:saveRecording',async(_event,payload={})=>{
    const bytes=payload?.bytes;
    if(!(bytes instanceof Uint8Array)||!bytes.length)throw new Error('录屏没有画面');
    const name=safeName(payload?.name,/\.mp4$/i.test(String(payload?.name||''))?'mp4':'webm');
    const file=uniquePath(folder('videos'),name);
    await fs.promises.writeFile(file,Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength));
    return {path:file};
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
