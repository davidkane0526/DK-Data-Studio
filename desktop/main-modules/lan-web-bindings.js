'use strict';
const path=require('node:path');
const QRCode=require('qrcode');
const {LanWebServer}=require('../lan-web-server');
const {create}=require('./lan-project-owner');
const {createConfirmWindow}=require('./confirm-window');
function install({app,BrowserWindow,ipcMain,shell,primary,accept,ownerCoordinator,confirmWindow}){
 const service=new LanWebServer({app,BrowserWindow});
 const owner=ownerCoordinator||create({primary,accept,entry:path.join(app.getAppPath(),'src','index.html')});
 const confirm=confirmWindow||createConfirmWindow({BrowserWindow,appRoot:app.getAppPath()});
 let transition=Promise.resolve(),sharing=false;
 const serial=fn=>{
  const next=transition.then(fn,fn);transition=next.catch(()=>{});return next;
 };
 const local=e=>{const win=owner.fromEvent(e);if(!win)throw Error('请在主窗口操作当前工程共享。');return win;};
 ipcMain.handle('lanweb:getStatus',()=>service.getStatus());
 ipcMain.handle('lanweb:makeQr',async (_event,payload)=>{
  const text=String(payload?.text||'').trim();if(!text)return null;
  if(text.length>2048)throw Error('QR content too long.');
  return QRCode.toDataURL(text,{errorCorrectionLevel:'M',type:'image/png',width:320,margin:2,color:{dark:'#172033',light:'#ffffff'}});
 });
 ipcMain.handle('lanweb:getSettings',()=>service.getSettings());
 ipcMain.handle('lanweb:setSettings',(event,settings)=>{
  // Existing independent mode settings stay compatible. Starting the private
  // project mode, or switching its binding back to LAN, requires main owner.
  return serial(()=>{
   if(settings?.mode==='project'||service.settings.mode==='project')local(event);
   return service.setSettings(settings);
  });
 });
 ipcMain.handle('lanweb:start',event=>{if(service.settings.mode==='project')local(event);return serial(()=>service.start());});
 ipcMain.handle('lanweb:stop',()=>serial(()=>service.stop()));
 ipcMain.handle('lanweb:regenerateKey',event=>{if(service.settings.mode==='project')local(event);return serial(()=>service.regenerateKey());});
 ipcMain.handle('lanweb:openProjectBrowser',async event=>{
  local(event);const follower=service.projectFollower;
  if(!follower)throw Error('请先启动本机当前工程模式。');
  await shell.openExternal(follower.origin+'/');return service.getStatus();
 });
 ipcMain.handle('lanweb:stopCurrentProject',event=>{
  local(event);service.projectFollower?.revoke();return service.getStatus();
 });
 ipcMain.handle('lanweb:sharePublicProjectTables',async event=>{
  const win=local(event),follower=service.projectFollower,paired=follower?.paired();
  if(!paired)throw Error('请先在本机浏览器完成配对。');
  if(sharing)throw Error('已有当前工程共享确认窗口。');
  sharing=true;
  try{
   const captured=await owner.capture(win);
   const initial=await captured?.read({kind:'index',cursor:{offset:0,revision:null}});
   if(!captured||initial?.status!==200||service.projectFollower!==follower||follower.paired()!==paired)throw Error('当前工程或浏览器配对不可用。');
   if(!await confirm(win,{title:'共享当前工程',message:'向本机已配对浏览器共享当前工程的流程、测试类型及现有和后续提交的公开科学数值表？浏览器只读；不包含私有列、仪器原始命令、设置和凭据。工程切换、配对变更或停止共享时授权撤销。',accept:'共享'}))return service.getStatus();
   if(local(event)!==win||service.projectFollower!==follower||follower.paired()!==paired||!captured.live()||
      (await captured.read({kind:'index',cursor:{offset:0,revision:null}})).status!==200||
      service.projectFollower!==follower||follower.paired()!==paired||!captured.live())throw Error('确认期间工程或浏览器配对已变更。');
   const url=follower.grantTo(paired,captured);
   try{await shell.openExternal(url);}catch{follower.revoke();throw Error('无法打开本机项目浏览器。');}
   return service.getStatus();
  }finally{sharing=false;}
 });
 return service;
}
module.exports=Object.freeze({install});
