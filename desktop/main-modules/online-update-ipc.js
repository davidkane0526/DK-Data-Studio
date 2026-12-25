'use strict';
const path=require('path');
const {createPortableUpdater}=require('../native-update');
const {createUiHotUpdater}=require('../ui-hot-update');
const requireCurrentOwner=identify=>event=>{if(!identify?.(event))throw Error('Update requires the current main document.');};
function installOnlineUpdateIpc({ipcMain,app,getProjectFileSafety,prepareNativeReplacement,nativeReplacementFailed,identify}){
  const requireOwner=requireCurrentOwner(identify);
  const userData=app.getPath('userData'),currentVersion=app.getVersion();
  const portable=createPortableUpdater({app,userData,scriptPath:path.join(__dirname,'../apply-portable-update.ps1'),currentVersion,prepareNativeReplacement,nativeReplacementFailed});
  const hot=createUiHotUpdater({userData,currentVersion});
  ipcMain.handle('onlineUpdate:status',()=>portable.status());
  ipcMain.handle('onlineUpdate:check',async event=>{requireOwner(event);return portable.check();});
  ipcMain.handle('onlineUpdate:install',async event=>{
    requireOwner(event);
    const info=portable.status();if(!['available','ready'].includes(info.status))return info;
    const safety=getProjectFileSafety();
    safety.prepareForQuit('explicit-online-update-install');
    const inside=safety.pathsInside(path.dirname(process.env.PORTABLE_EXECUTABLE_FILE||process.execPath));
    if(inside.length)throw Error('当前打开的工程位于更新目标目录中，请先另存到独立位置。');
    return portable.install();
  });
  ipcMain.handle('uiHot:status',()=>hot.state());
  ipcMain.handle('uiHot:check',async event=>{requireOwner(event);return hot.check();});
  ipcMain.handle('uiHot:css',()=>hot.css());
}
function installLanUpdateIpc({ipcMain,getLanUpdater,getProjectFileSafety,identify}){
  ipcMain.handle('update:getStatus', async () => getLanUpdater()?.getStatus() || null);
  ipcMain.handle('update:getSettings', async () => getLanUpdater()?.getSettings() || null);
  const localUpdate=requireCurrentOwner(identify);
  ipcMain.handle('update:setSettings', async (event, settings) => {localUpdate(event);return getLanUpdater()?.setSettings(settings) || null;});
  ipcMain.handle('update:checkNow', async event => {localUpdate(event);return getLanUpdater()?.checkNow() || null;});
  ipcMain.handle('update:downloadNow', async event => {localUpdate(event);return getLanUpdater()?.downloadNow() || false;});
  ipcMain.handle('update:installNow', async event => {
    localUpdate(event);
    const safety=getProjectFileSafety();
    safety.prepareForQuit('explicit-update-install');
    const installRoot=path.dirname(process.execPath);
    const risky=safety.pathsInside(installRoot);
    if(risky.length){
      console.error('[DKDS project safety] Refusing update install because an open project is inside the application install directory:',risky);
      return false;
    }
    return getLanUpdater()?.installNow() || false;
  });
}
module.exports={installOnlineUpdateIpc,installLanUpdateIpc};
