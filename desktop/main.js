const { app, BrowserWindow, dialog, ipcMain:rawIpcMain, clipboard, Menu, shell, nativeTheme, session, screen } = require('electron');
const { safeStorage } = require('electron');
let mainHotProduct=null,tcpIpcRuntime=null,startProductionServices=()=>{};
const hotBindings=require('./main-modules/main-hot-product-bindings');
const ipcMain=hotBindings.createGate({ipcMain:rawIpcMain,get:()=>mainHotProduct,listWindows:(ext,ov)=>listPluginWindows(app.getAppPath(),ext,ov),installedOverrides:()=>installedPluginOverridePackages()});
const { LanUpdateClient } = require('./update-client');
const {installOnlineUpdateIpc}=require('./main-modules/online-update-ipc');
const {decodeTextBuffer}=require('./main-modules/text-buffer-decoder');
const { ProjectFileSafety } = require('./project-file-safety');
const { resolvePluginWindow, listPluginWindows } = require('./plugin-window-manager');
const fs = require('fs');
const path = require('path');
const APP_ROOT = path.resolve(__dirname, '..');
const crypto = require('crypto');
const { validPluginId } = require('./plugin-package');
const { readPluginPackageFile, writePluginPackage } = require('./plugin-package-reader');
const SmbService = require('../services/smb-service');
const { McpServer } = require('../services/mcp-server');
const { createAppearanceRuntime } = require('./main-modules/appearance-runtime');
const { createPluginPackageRuntime } = require('./main-modules/plugin-package-runtime');
const {wire:wireGeneratedPluginApproval}=require('./main-modules/generated-plugin-approval');
const {create:createActivationRollback,sameOwner}=require('./main-modules/plugin-activation-rollback');
const { createPackagedExpiryRuntime } = require('./main-modules/packaged-expiry');
const { createAgentRuntime } = require('./main-modules/agent-runtime');
const { installTcpIpc } = require('./main-modules/tcp-ipc');
const { createAuxiliaryWindowRuntime } = require('./main-modules/auxiliary-window-runtime');
const { createVisualClosureRuntime } = require('./main-modules/visual-closure-runtime');
const { createNativeDialogBroker } = require('./main-modules/native-dialog-broker');
const { createConfirmWindow }=require('./main-modules/confirm-window');
const { createNativeSaveRuntime } = require('./main-modules/native-save-runtime');
const { createSdkExportRuntime } = require('./main-modules/sdk-export-runtime');
const { createPluginAuthoringRuntime } = require('./main-modules/plugin-authoring-runtime');
const { createShutdownRuntime } = require('./main-modules/shutdown-runtime');
const { installScreenCaptureIpc } = require('./main-modules/screen-capture-runtime');
const {installFolderIpc}=require('./main-modules/data-folder-grants');
const {collectRuntimeStatus}=require('./main-modules/runtime-status');
const {initialMainWindowOptions}=require('./main-modules/initial-main-window-options');

const DKDSProjectFormat = require('../src/core/project/format');
require('../src/project-importers/compatibility-gateway').register(DKDSProjectFormat);
const {name:APP_NAME,appId:APP_ID,olderCloseEvents}=require('../src/core/host/product-profile');

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
try { process.title = APP_NAME; } catch {}

let lanUpdater = null;
let lanWebServer = null;
let pairedNativeHost = null;
const prepareNativeReplacement=()=>pairedNativeHost?.beginUpdateDrain()||Promise.resolve({drained:true,token:0});
const nativeReplacementFailed=token=>pairedNativeHost?.failedUpdate(token);
const pendingCapabilityInvocations = new Map();
let capabilityRequestSeq = 0;
let appQuitting = false;
let primaryWindow = null;
let mcpServer = null;
let mcpRequestSeq = 0;
const pendingMcpRequests = new Map();
let projectFileSafety = null;

function getProjectFileSafety(){
  if(projectFileSafety)return projectFileSafety;
  const userData=app.getPath('userData');
  projectFileSafety=new ProjectFileSafety({
    recoveryRoot:path.join(userData,'project-recovery'),
    auditPath:path.join(userData,'project-file-audit.jsonl'),
    parseBytes:bytes=>DKDSProjectFormat.parseProjectBytes(bytes)
  });
  return projectFileSafety;
}

const appearanceRuntime=createAppearanceRuntime({app,BrowserWindow,nativeTheme});
const {readPersistedAppearanceTheme,nativeWindowBackground,applyNativeAppearance}=appearanceRuntime;
const pluginPackageRuntime=createPluginPackageRuntime({app,BrowserWindow,ipcMain});
const {
  PLUGIN_API_VERSION,pendingPluginInstalls,
  ensureExternalPluginDirectory,pluginInstallErrorPayload,sweepPendingPluginInstalls,
  algorithmPackageCatalog,readInstalledExternalPlugins,installedExternalPluginPackages,
  readInstalledPluginOverrides,installedPluginOverridePackages,
  currentPluginPackage,pluginInstallPlan,commitPluginInstall,restoreInstalledPackage,installLanPluginPackage
}=pluginPackageRuntime;
const {enforcePackagedExpiry}=createPackagedExpiryRuntime({app,appRoot:APP_ROOT});
const {storeAgentSecret,loadAgentSecret,agentHttpJson,agentCancelPdf,agentProviderRequest}=createAgentRuntime({app,safeStorage});


function resolveConfiguredPluginWindow(activityId) {
  return resolvePluginWindow(app.getAppPath(), activityId, installedExternalPluginPackages(), installedPluginOverridePackages());
}

function listConfiguredPluginWindows() {
  return listPluginWindows(app.getAppPath(), installedExternalPluginPackages(), installedPluginOverridePackages());
}

function commonWindowPreferences() {
  return {
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: false
  };
}

const auxiliaryWindowRuntime=createAuxiliaryWindowRuntime({
  app,BrowserWindow,appRoot:APP_ROOT,resolveConfiguredPluginWindow,listConfiguredPluginWindows,
  nativeWindowBackground,commonWindowPreferences,isAppQuitting:()=>appQuitting
});
const {
  auxiliaryWindows,auxiliaryBootstrap,auxiliaryReady,auxiliaryFailures,auxiliaryPendingShow,auxiliaryStartupProfiles,pendingAuxiliaryRoleSnapshots,
  projectSnapshotDigest,hideDedicatedAuxiliaryWindow,closeAuxiliaryWindowForReal,closeAuxiliaryWindowsForOwner,drainAllAuxiliaryWindows,waitForAuxiliaryWindowClosed,markAuxiliaryWindowReady,markAuxiliaryWindowFailed,
  runDiagnosticActivitySmoke,diagnosticsDirectory,diagnosticEnvironment,requestAuxiliaryRoleSnapshot,wrapAuxiliaryRoleSnapshot,routeArtifactDelta,createOrFocusAuxiliaryWindow
}=auxiliaryWindowRuntime;

const pluginHotModule=require('./main-modules/plugin-hot-runtime');
const identifyPluginDocument=pluginHotModule.createOwnerIdentity({
  primary:()=>primaryWindow,expectedUrl:require('node:url').pathToFileURL(path.join(APP_ROOT,'src','index.html')).href,
  revoke:wc=>pluginHotRuntime.revoke(wc)
});
const pluginHotRuntime=pluginHotModule.create({
  identify:identifyPluginDocument,
  lookup:id=>installedExternalPluginPackages().find(pkg=>pkg.manifest?.id===id)||null,
  planFor:pluginInstallPlan,commit:commitPluginInstall,
  hasWindow:id=>[...auxiliaryBootstrap.values()].some(row=>row.pluginWindow?.pluginId===id)
});
const activationRollback=createActivationRollback({identify:identifyPluginDocument,lookup:id=>installedExternalPluginPackages().find(pkg=>pkg.manifest.id===id),
  restore:(id,pkg)=>{const result=restoreInstalledPackage(id,pkg);return result.package?{...result,package:pluginHotModule.exposed(result.package)}:result;},encode:writePluginPackage});
const visualClosureRuntime=createVisualClosureRuntime({app,appRoot:APP_ROOT,diagnosticsDirectory});
const nativeDialogBroker=createNativeDialogBroker({BrowserWindow,logger:console});
const confirmGeneratedPlugin=createConfirmWindow({BrowserWindow,appRoot:APP_ROOT});
const nativeSaveRuntime=createNativeSaveRuntime({session,nativeDialogBroker});
const sdkExportRuntime=createSdkExportRuntime({app,appRoot:APP_ROOT,dialog,nativeSaveRuntime,nativeDialogBroker});
const pluginAuthoringRuntime=createPluginAuthoringRuntime({app,appRoot:APP_ROOT,dialog,nativeSaveRuntime,nativeDialogBroker,pluginInstallPlan,commitPluginInstall,identify:identifyPluginDocument});
nativeSaveRuntime.installIntentTrace(ipcMain);

const shutdownRuntime=createShutdownRuntime({app,
  prepareToQuit:()=>require('./main-modules/close-guard').preparePrimaryWindowClose(primaryWindow,['dkds:prepare-to-close',...olderCloseEvents]),
  relaunch:()=>app.relaunch({execPath:process.env.PORTABLE_EXECUTABLE_FILE||process.execPath}),
  setAppQuitting:v=>{appQuitting=!!v;},drainAuxiliaryWindows:drainAllAuxiliaryWindows,
  prepareProjectSafety:()=>projectFileSafety?.prepareForQuit('app-before-quit'),
  stopLanUpdater:()=>lanUpdater?.stop(),stopLanWebServer:()=>lanWebServer?.stop(false),
  stopPairedNative:()=>pairedNativeHost?.stopForQuit(),
  stopMcpServer:()=>mcpServer?.stop?.(),shutdownSmbSessions:()=>SmbService.shutdownSmbSessions?.(),
  pendingRequestMaps:[pendingCapabilityInvocations,pendingMcpRequests]});


function dispatchMcpToRenderer(request){
  const win=primaryWindow&&!primaryWindow.isDestroyed()?primaryWindow:BrowserWindow.getAllWindows().find(candidate=>!candidate.isDestroyed()&&!auxiliaryBootstrap.has(candidate.webContents.id));
  if(!win)throw new Error('Studio Core 尚未就绪。');
  hotBindings.rendererAccepts(mainHotProduct,win);
  const id=`mcp-${Date.now()}-${++mcpRequestSeq}`;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pendingMcpRequests.delete(id);reject(new Error('Studio MCP Core 响应超时。'));},120000);
    pendingMcpRequests.set(id,{resolve,reject,timer,webContentsId:win.webContents.id});
    win.webContents.send('mcp:request',{id,...request});
  });
}

function createWindow() {
  const win = new BrowserWindow({
    ...initialMainWindowOptions(screen),
    frame: false,
    backgroundColor: nativeWindowBackground(),
    title: APP_NAME,
    icon: path.join(APP_ROOT, 'assets', 'dkds-icon.png'),
    autoHideMenuBar: true,
    webPreferences: commonWindowPreferences()
  });
  win.setMenuBarVisibility(false);
  primaryWindow = win;
  mainHotProduct?.protectWindow(win);
  const publishMaximizedState=()=>{
    if(!win.isDestroyed())win.webContents.send('windows:maximizedChanged',win.isMaximized());
  };
  win.on('maximize',publishMaximizedState);
  win.on('unmaximize',publishMaximizedState);
  win.on('close',event=>{
    if(primaryWindow!==win||shutdownRuntime.isReadyForQuit())return;
    if(mainHotProduct&&!['ordinary','live'].includes(mainHotProduct.mode({sender:win.webContents,senderFrame:win.webContents.mainFrame}))){event.preventDefault();return;}
    event.preventDefault();
    shutdownRuntime.requestQuit('primary-window-close');
  });
  win.on('closed',()=>{ if(primaryWindow===win) primaryWindow=null; });
  hotBindings.loadWindow(mainHotProduct,win,startProductionServices,nativeWindowBackground,()=>win.loadFile(path.join(APP_ROOT,'src','index.html'),visualClosureRuntime.loadFileOptions()));
  return win;
}

app.whenReady().then(async () => {
  require('./main-modules/interface-layout-runtime').installInterfaceLayout({ipcMain,primary:()=>primaryWindow,auxiliaryBootstrap,BrowserWindow});
  nativeSaveRuntime.installRendererDownloadGuard();
  enforcePackagedExpiry();
  const persistedAppearance=readPersistedAppearanceTheme();
  if(persistedAppearance)applyNativeAppearance(persistedAppearance,{persist:false,broadcast:false});
  else try{nativeTheme.themeSource='system';}catch{}
  Menu.setApplicationMenu(null);
  require('./main-modules/ai-window-observer').installElectron(()=>primaryWindow,auxiliaryBootstrap,{ipcMain,BrowserWindow});
  installScreenCaptureIpc({app,ipcMain,BrowserWindow,desktopCapturer:require('electron').desktopCapturer,session,webContents:require('electron').webContents,dialog});

  ipcMain.handle('windows:openActivity', async (event, payload) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner) throw new Error('Unable to resolve the main application window.');
    return createOrFocusAuxiliaryWindow(owner, payload || {});
  });
  ipcMain.handle('windows:listPluginWindows', async () => listConfiguredPluginWindows().map(spec => ({
    pluginId:spec.pluginId,
    mode:spec.mode||'dedicated',
    version:spec.version,
    revision:spec.revision,
    activity:spec.activity,
    title:spec.title,
    prewarm:spec.prewarm,
    reuse:spec.reuse,
    persistence:spec.persistence,
    artifactHydration:spec.artifactHydration
  })));
  ipcMain.handle('diagnostics:getEnvironment', async () => diagnosticEnvironment());
  ipcMain.handle('diagnostics:runActivitySmoke', async (event,payload={}) => {
    const owner=BrowserWindow.fromWebContents(event.sender);
    if(!owner)throw new Error('Unable to resolve the main application window.');
    return runDiagnosticActivitySmoke(owner,payload);
  });
  ipcMain.handle('diagnostics:writeAutomationReport', async (_event,report={}) => {
    const dir=diagnosticsDirectory();
    const appVersion=String(report?.appVersion||app.getVersion()||'runtime').replace(/[^0-9A-Za-z._-]+/g,'-');
    const stamp=new Date().toISOString().replace(/[:.]/g,'-');
    const name=`dkds-automation-${appVersion}-${stamp}.json`;
    const target=path.join(dir,name);
    const payload={...report,desktopEnvironment:diagnosticEnvironment()};
    fs.writeFileSync(target,JSON.stringify(payload,null,2)+'\n','utf8');
    return {name,path:target,size:fs.statSync(target).size};
  });
  ipcMain.handle('diagnostics:openFolder', async () => {
    const dir=diagnosticsDirectory();
    const error=await shell.openPath(dir);
    if(error)throw new Error(error);
    return true;
  });
  ipcMain.handle('diagnostics:completeVisualClosure', async (_event,payload={}) => visualClosureRuntime.complete(payload));

  ipcMain.handle('windows:prewarmActivity', async (event, payload) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner) throw new Error('Unable to resolve the main application window.');
    const activityId = String(payload?.activityId || '').trim();
    const spec = resolveConfiguredPluginWindow(activityId);
    if (!spec) return { skipped:true, reason:'not-dedicated' };
    return createOrFocusAuxiliaryWindow(owner, { ...(payload || {}), prewarm:true },spec);
  });
  ipcMain.handle('windows:getActivityBootstrap', async event => auxiliaryBootstrap.get(event.sender.id) || null);
  ipcMain.handle('capabilities:publishSnapshot', async (event, payload = {}) => {
    const ownerId=event.sender.id;
    const snapshot=payload?.snapshot||null;
    const nextRevision=Number(payload?.revision??snapshot?.revision)||0;
    let updated=0;
    for(const win of BrowserWindow.getAllWindows()){
      if(win.isDestroyed())continue;
      const current=auxiliaryBootstrap.get(win.webContents.id);
      if(!current||Number(current.ownerWebContentsId)!==ownerId)continue;
      if(Number(current.capabilityRevision||0)===nextRevision)continue;
      auxiliaryBootstrap.set(win.webContents.id,{...current,capabilitySnapshot:snapshot,capabilityRevision:nextRevision});
      try{win.webContents.send('windows:activityBootstrapChanged');updated+=1;}catch{}
    }
    return {updated,revision:nextRevision};
  });
  ipcMain.handle('capabilities:invokeOwner', async (event, payload = {}) => {
    const bootstrap=auxiliaryBootstrap.get(event.sender.id);
    const ownerId=Number(bootstrap?.ownerWebContentsId)||0;
    const ownerWindow=BrowserWindow.getAllWindows().find(win=>!win.isDestroyed()&&win.webContents.id===ownerId);
    if(!ownerWindow)throw new Error('Capability owner window is unavailable.');
    const requestId=`cap-${process.pid}-${Date.now()}-${++capabilityRequestSeq}`;
    const request={requestId,id:String(payload.id||''),method:String(payload.method||'invoke'),args:Array.isArray(payload.args)?payload.args:[]};
    return await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pendingCapabilityInvocations.delete(requestId);reject(new Error(`Capability invocation timed out: ${request.id}.${request.method}`));},60000);
      pendingCapabilityInvocations.set(requestId,{resolve,reject,timer,ownerId});
      try{ownerWindow.webContents.send('capabilities:invokeRequest',request);}
      catch(err){clearTimeout(timer);pendingCapabilityInvocations.delete(requestId);reject(err);}
    });
  });
  ipcMain.on('capabilities:invokeResponse', (event, payload = {}) => {
    const requestId=String(payload.requestId||'');
    const pending=pendingCapabilityInvocations.get(requestId);
    if(!pending||pending.ownerId!==event.sender.id)return;
    pendingCapabilityInvocations.delete(requestId);clearTimeout(pending.timer);
    if(payload.ok===false)pending.reject(new Error(String(payload.error||'Capability invocation failed.')));
    else pending.resolve(payload.result);
  });
  ipcMain.handle('windows:prepareSuperTransition', async (event, payload = {}) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const ownerId=owner?.webContents?.id;
    const activityId=String(payload?.activityId||'').trim();
    if(!ownerId||!activityId)return {activityId,snapshots:[],closed:0};
    const targets=[];
    for(const win of auxiliaryWindows.values()){
      if(!win||win.isDestroyed())continue;
      const row=auxiliaryBootstrap.get(win.webContents.id);
      if(row?.ownerWebContentsId===ownerId&&String(row?.activityId||'')===activityId)targets.push(win);
    }
    const snapshots=[];
    for(const win of targets){
      const row=auxiliaryBootstrap.get(win.webContents.id);
      const snapshot=await requestAuxiliaryRoleSnapshot(win,'promote-to-super');
      if(snapshot&&row)snapshots.push(wrapAuxiliaryRoleSnapshot(row,snapshot));
    }
    for(const win of targets)closeAuxiliaryWindowForReal(win);
    return {activityId,snapshots,closed:targets.length};
  });
  ipcMain.on('windows:activityRoleSnapshotResponse', (event, payload = {}) => {
    const requestId=String(payload?.requestId||'');
    const pending=pendingAuxiliaryRoleSnapshots.get(requestId);
    if(!pending||pending.webContentsId!==event.sender.id)return;
    pendingAuxiliaryRoleSnapshots.delete(requestId);
    clearTimeout(pending.timer);
    pending.resolve(payload?.snapshot||null);
  });
  ipcMain.handle('windows:disposeProjectActivities', async (event, projectTabId) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const ownerId = owner?.webContents?.id;
    const targetProjectId = String(projectTabId || '').trim();
    if (!ownerId || !targetProjectId) return 0;
    const doomed = [];
    for (const win of auxiliaryWindows.values()) {
      if (!win || win.isDestroyed()) continue;
      const row = auxiliaryBootstrap.get(win.webContents.id);
      if (row?.ownerWebContentsId === ownerId && row?.projectTabId === targetProjectId) doomed.push(win);
    }
    for (const win of doomed) closeAuxiliaryWindowForReal(win);
    return doomed.length;
  });
  ipcMain.handle('windows:syncPluginActivities', async (event, payload) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const ownerId = owner?.webContents?.id;
    if (!ownerId) return 0;
    return auxiliaryWindowRuntime.syncPluginActivityWindows(ownerId,payload,currentPluginPackage);
  });
  // Exact native hot-owner reply guard.
  hotBindings.bind({rawIpcMain,ipcMain,get:()=>mainHotProduct,auxiliaryOwner:(e,p)=>auxiliaryWindowRuntime.hotOwner.reply(e,p)});
  ipcMain.on('windows:activityReady', (event,payload={}) => {
    markAuxiliaryWindowReady(BrowserWindow.fromWebContents(event.sender),payload);
  });
  ipcMain.on('windows:activityFailed', (event,payload={}) => {
    markAuxiliaryWindowFailed(BrowserWindow.fromWebContents(event.sender),payload);
  });
  ipcMain.handle('windows:closeCurrent', async event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return false;
    if(win===primaryWindow){shutdownRuntime.requestQuit('primary-window-command');return true;}
    const bootstrap = auxiliaryBootstrap.get(event.sender.id);
    if (bootstrap?.pluginWindow?.reuse !== false) return hideDedicatedAuxiliaryWindow(win);
    win.close();
    return true;
  });
  ipcMain.handle('windows:releaseActivity', async (event,payload={}) => {
    const owner=BrowserWindow.fromWebContents(event.sender),ownerId=owner?.webContents?.id;
    if(!ownerId)return {released:0};
    const activityId=String(payload?.activityId||'').trim(),projectTabId=String(payload?.projectTabId||'').trim(),pid=Number(payload?.pid)||0,targets=[];
    for(const win of auxiliaryWindows.values()){
      if(!win||win.isDestroyed()||win.isVisible())continue;
      const row=auxiliaryBootstrap.get(win.webContents.id);
      if(row?.ownerWebContentsId!==ownerId||!row?.pluginWindow)continue;
      if(activityId&&String(row.activityId||'')!==activityId)continue;
      if(projectTabId&&String(row.projectTabId||'')!==projectTabId)continue;
      if(pid&&Number(win.webContents?.getOSProcessId?.())!==pid)continue;
      targets.push(win);
    }
    const waits=targets.map(win=>waitForAuxiliaryWindowClosed(win));for(const win of targets)closeAuxiliaryWindowForReal(win);
    const closed=await Promise.all(waits),released=closed.filter(Boolean).length;return {released,requested:targets.length,pending:Math.max(0,targets.length-released),activityId,projectTabId,pid};
  });
  ipcMain.handle('windows:minimizeCurrent', async event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return false;
    win.minimize();
    return true;
  });
  ipcMain.handle('windows:toggleMaximizeCurrent', async event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return { maximized:false };
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return { maximized:win.isMaximized() };
  });
  ipcMain.handle('windows:getCurrentState', async event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return { maximized:!!(win && !win.isDestroyed() && win.isMaximized()) };
  });
  ipcMain.on('windows:requestProjectSave', (event, payload={}) => {
    const bootstrap = auxiliaryBootstrap.get(event.sender.id);
    if (!bootstrap) return;
    const owner = BrowserWindow.getAllWindows().find(w => w.webContents?.id === bootstrap.ownerWebContentsId);
    if (!owner || owner.isDestroyed()) return;
    owner.webContents.send('windows:requestProjectSave', {
      projectTabId: bootstrap.projectTabId,
      activityId: bootstrap.activityId,
      pluginId: bootstrap.pluginWindow?.pluginId || '',
      persistence: bootstrap.pluginWindow?.persistence || 'project',
      project: payload?.project || null,
      pluginState: payload?.pluginState ?? null,
      artifactDelta: payload?.artifactDelta || null,
      final: true
    });
  });
  ipcMain.on('windows:requestImportWorkbench', (event, payload={}) => {
    const bootstrap = auxiliaryBootstrap.get(event.sender.id);
    if (!bootstrap) return;
    const owner = BrowserWindow.getAllWindows().find(w => w.webContents?.id === bootstrap.ownerWebContentsId);
    if (!owner || owner.isDestroyed()) return;
    if (owner.isMinimized()) owner.restore();
    owner.show();owner.focus();
    owner.webContents.send('windows:requestImportWorkbench', {
      projectTabId: bootstrap.projectTabId,
      activityId: bootstrap.activityId,
      pluginId: bootstrap.pluginWindow?.pluginId || '',
      options: payload?.options && typeof payload.options === 'object' ? payload.options : payload || {}
    });
  });
  ipcMain.on('windows:ownerArtifactDelta', (event, payload={}) => { routeArtifactDelta(event,payload); });
  ipcMain.on('windows:activityProjectSnapshot', (event, payload) => {
    const bootstrap = auxiliaryBootstrap.get(event.sender.id);
    if (!bootstrap) return;
    if (payload?.project && typeof payload.project === 'object') {
      bootstrap.project = payload.project;
      bootstrap.projectDigest = projectSnapshotDigest(payload.project);
    }
    const owner = BrowserWindow.getAllWindows().find(w => w.webContents?.id === bootstrap.ownerWebContentsId);
    if (!owner || owner.isDestroyed()) return;
    owner.webContents.send('windows:activityProjectSnapshot', {
      projectTabId: bootstrap.projectTabId,
      activityId: bootstrap.activityId,
      pluginId: bootstrap.pluginWindow?.pluginId || '',
      persistence: bootstrap.pluginWindow?.persistence || 'project',
      project: payload?.project || null,
      pluginState: payload?.pluginState ?? null,
      artifactDelta: payload?.artifactDelta || null,
      final: payload?.final !== false
    });
  });

  installOnlineUpdateIpc({ipcMain,app,getProjectFileSafety,prepareNativeReplacement,nativeReplacementFailed,identify:identifyPluginDocument});
  ipcMain.handle('update:getStatus', async () => lanUpdater?.getStatus() || null);
  ipcMain.handle('update:getSettings', async () => lanUpdater?.getSettings() || null);
  const localUpdate=event=>{if(!identifyPluginDocument(event))throw Error('Update requires the current main document.');};
  ipcMain.handle('update:setSettings', async (event, settings) => {localUpdate(event);return lanUpdater?.setSettings(settings) || null;});
  ipcMain.handle('update:checkNow', async event => {localUpdate(event);return lanUpdater?.checkNow() || null;});
  ipcMain.handle('update:downloadNow', async event => {localUpdate(event);return lanUpdater?.downloadNow() || false;});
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
    return lanUpdater?.installNow() || false;
  });

  ipcMain.handle('plugins:listExternal', async () => {const result=readInstalledExternalPlugins();return {...result,packages:(result.packages||[]).map(pluginHotModule.exposed)};});
  ipcMain.handle('plugins:hotBegin', (event,args)=>pluginHotRuntime.begin(event,args));
  ipcMain.handle('plugins:hotFinish', (event,args)=>pluginHotRuntime.finish(event,args));
  ipcMain.handle('plugins:listOverrides', async () => {const result=readInstalledPluginOverrides();return {...result,packages:(result.packages||[]).map(pkg=>({...pkg,effective:true})),shadowed:[]};});
  const installPlanError=(err,manifest=null,fallbackCode='PLUGIN_PACKAGE_INVALID',fallbackTitle='无法读取插件包')=>pluginInstallErrorPayload(err,{code:String(err?.code||fallbackCode),title:String(err?.title||fallbackTitle),manifest});
  ipcMain.handle('plugins:selectPackage', async event => {
    sweepPendingPluginInstalls();let manifest=null;const hotOwner=identifyPluginDocument(event);
    try{
      if(!hotOwner)throw Error('Plugin selection requires the current main document.');
      const result=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{title:'选择 DK Data Studio 插件',properties:['openFile'],filters:[{name:'DK Data Studio Plugin (ZIP)',extensions:['dkplugin','zip']}]});
      if(result.canceled||!result.filePaths.length)return {ok:true,canceled:true};
      if(!sameOwner(hotOwner,identifyPluginDocument(event)))throw Error('Plugin selection document changed.');
      const raw=readPluginPackageFile(result.filePaths[0]);manifest=raw?.manifest||null;const plan=pluginInstallPlan(raw);manifest=plan.manifest;
      const token=crypto.randomUUID();pendingPluginInstalls.set(token,{...plan,hotOwner,createdAt:Date.now()});
      return {ok:true,canceled:false,token,manifest,exists:plan.exists,installationKind:plan.installationKind,requiresRestart:plan.requiresRestart,previousVersion:plan.previousVersion,bundledVersion:plan.bundledVersion};
    }catch(err){return {ok:false,error:installPlanError(err,manifest)};}
  });
  ipcMain.handle('plugins:cancelInstall', (event, token) => {
    const key=String(token||''),pending=pendingPluginInstalls.get(key);
    return sameOwner(pending?.hotOwner,identifyPluginDocument(event))&&pendingPluginInstalls.delete(key);
  });
  ipcMain.handle('plugins:installPackage', async (event, token) => {
    sweepPendingPluginInstalls();const key=String(token||''),pending=pendingPluginInstalls.get(key);
    if(!pending||!sameOwner(pending.hotOwner,identifyPluginDocument(event)))return {ok:false,error:pluginInstallErrorPayload('安装会话已失效，请重新选择插件包。',{code:'PLUGIN_INSTALL_SESSION_EXPIRED',title:'安装会话已失效'})};
    pendingPluginInstalls.delete(key);const manifest=pending.pkg.manifest;
    try{
      const plan=pluginInstallPlan(pending.pkg);
      if(plan.installationKind==='external'&&plan.previousPackage&&pluginHotModule.requestsStage(plan.previousPackage.manifest,plan.manifest)){
        const staged=pluginHotRuntime.stage(event,plan,pending);
        if(staged)return staged;
      }
      const installed=commitPluginInstall(plan,{confirmedPlan:pending});return {ok:true,package:plan.installationKind==='external'?activationRollback.attach(event,pluginHotModule.exposed(installed)):installed,installationKind:plan.installationKind,requiresRestart:plan.requiresRestart};
    }
    catch(err){
      return {ok:false,error:installPlanError(err,manifest,'PLUGIN_INSTALL_FAILED','插件安装失败')};
    }
  });
  ipcMain.handle('plugins:validateGeneratedPackage', async (_event, raw) => {
    let manifest=null;try{const serialized=JSON.stringify(raw||{});if(Buffer.byteLength(serialized,'utf8')>10*1024*1024)return {ok:false,error:pluginInstallErrorPayload('插件包超过 10 MB 限制。',{code:'PLUGIN_PACKAGE_TOO_LARGE',title:'插件包过大'})};manifest=raw?.manifest||null;const plan=pluginInstallPlan(raw);manifest=plan.manifest;return {ok:true,package:plan.pkg,manifest,installationKind:plan.installationKind,requiresRestart:plan.requiresRestart,previousVersion:plan.previousVersion,bundledVersion:plan.bundledVersion};}
    catch(err){return {ok:false,error:installPlanError(err,manifest,'PLUGIN_PACKAGE_INVALID','生成插件包无效')};}
  });
  wireGeneratedPluginApproval({ipcMain,identify:identifyPluginDocument,planFor:pluginInstallPlan,commit:commitPluginInstall,
    encode:writePluginPackage,confirm:confirmGeneratedPlugin,nativeDialogBroker,installPlanError,exposed:(pkg,event)=>activationRollback.attach(event,pluginHotModule.exposed(pkg))});
  ipcMain.handle('plugins:algorithmCatalog', async (_event, ref) => algorithmPackageCatalog(ref||{}));
  ipcMain.handle('plugins:restorePackage', (event,payload)=>activationRollback.rollback(event,payload));
  ipcMain.handle('plugins:finishInstallRollback', (event,token)=>activationRollback.finish(event,token));
  ipcMain.handle('plugins:uninstall', async (event, id) => {
    if(!identifyPluginDocument(event))throw Error('Plugin uninstall requires the current main document.');
    const pluginId=String(id||'');if(!validPluginId(pluginId))throw new Error('无效的插件 ID。');
    return restoreInstalledPackage(pluginId,null);
  });
  ipcMain.handle('plugins:exportPackage', async (event, payload={}) => {
    const pluginId=String(payload?.id||'');if(!validPluginId(pluginId))throw new Error('无效的插件 ID。');
    if(!nativeSaveRuntime.authorized(payload,'export')){nativeSaveRuntime.blockMissing({...payload,source:payload?.source||'core.plugin-manager.export-package'},'export');return null;}
    const pkg=currentPluginPackage(pluginId);if(!pkg)throw new Error(`未找到插件包：${pluginId}`);
    const safeId=pluginId.replace(/[^0-9A-Za-z._-]/g,'_'),safeVersion=String(pkg.manifest.version||'0.0.0').replace(/[^0-9A-Za-z._-]/g,'_');
    const defaultName=`${safeId}-${safeVersion}.dkplugin`;
    const result=await nativeDialogBroker.run(event,{kind:'pluginExportPackage',source:payload?.source||'core.plugin-manager.export-package',defaultName},async parent=>{
      const options={title:`导出插件 · ${pkg.manifest.name||pluginId}`,defaultPath:path.join(app.getPath('downloads'),defaultName),filters:[{name:'DK Data Studio Plugin',extensions:['dkplugin']}]};
      return parent?dialog.showSaveDialog(parent,options):dialog.showSaveDialog(options);
    },{blockedValue:null});
    if(!result||result.canceled||!result.filePath)return null;fs.writeFileSync(result.filePath,writePluginPackage(pkg));return {id:pluginId,name:pkg.manifest.name||pluginId,version:pkg.manifest.version||'',path:result.filePath};
  });
  sdkExportRuntime.install(ipcMain);
  pluginAuthoringRuntime.installIpc(ipcMain);

  ipcMain.handle('plugins:readBuiltinScript', async (_event, rawSrc) => {
    const src=String(rawSrc||'').replace(/\\/g,'/').replace(/^\.\//,'');
    if(!/^plugins\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.js$/.test(src))throw new Error('Invalid built-in plugin script path.');
    const pluginRoot=path.resolve(APP_ROOT,'src','plugins');
    const target=path.resolve(APP_ROOT,'src',src);
    if(target===pluginRoot||!target.startsWith(pluginRoot+path.sep))throw new Error('Built-in plugin script path escaped plugin root.');
    if(!fs.existsSync(target)||!fs.statSync(target).isFile())throw new Error(`Built-in plugin script not found: ${src}`);
    return {src,text:fs.readFileSync(target,'utf8')};
  });

  ipcMain.handle('plugins:openFolder', async () => {
    const dir=ensureExternalPluginDirectory();
    const error=await shell.openPath(dir);
    if(error)throw new Error(error);
    return dir;
  });


  ipcMain.handle('smb:discover', async () => SmbService.safeSmbOperation(()=>SmbService.discoverSmbServers(),'SMB 设备发现失败'));
  ipcMain.handle('smb:listShares', async (_event, connection={}) => SmbService.safeSmbOperation(()=>SmbService.scanDesktopSmbShares(connection),'SMB 共享枚举失败'));
  ipcMain.handle('smb:list', async (_event, payload={}) => SmbService.safeSmbOperation(()=>SmbService.listDesktopSmb(payload.connection||{},payload.path||''),'SMB 目录读取失败'));
  ipcMain.handle('smb:read', async (_event, payload={}) => SmbService.safeSmbOperation(()=>SmbService.readDesktopSmb(payload.connection||{},Array.isArray(payload.paths)?payload.paths:[]),'SMB 文件读取失败'));

  tcpIpcRuntime=installTcpIpc(ipcMain,hotBindings.tcpOptions(()=>mainHotProduct));

  ipcMain.handle('agent:getSecret', async (_event,key) => loadAgentSecret(key));
  ipcMain.handle('agent:setSecret', async (_event,payload={}) => storeAgentSecret(payload.key,payload.value));
  ipcMain.handle('agent:pdfHttpJson', (_event,payload={}) => agentHttpJson(payload,String(payload.requestId||'')));
  ipcMain.handle('agent:providerRequest', (event,payload={})=>agentProviderRequest(payload,update=>{
    if(!event.sender.isDestroyed())event.sender.send('agent:providerEvent',update);
  }));
  ipcMain.handle('agent:cancelPdf', (_event,id) => agentCancelPdf(id));
  ipcMain.handle('agent:httpJson', async (_event,payload={}) => agentHttpJson(payload));

  ipcMain.handle('mcp:getStatus', async () => mcpServer?.status?.()||{running:false,port:8766,url:'',localUrl:'',lanUrl:'',tokenHeader:'x-dkds-token',protocolVersion:'2025-06-18'});
  ipcMain.handle('mcp:start', async (_event,payload={}) => {
    if(!mcpServer)mcpServer=new McpServer({dispatch:dispatchMcpToRenderer,log:message=>console.log(message)});
    return mcpServer.start(String(payload.token||''));
  });
  ipcMain.handle('mcp:stop', async () => mcpServer?.stop?.()||{running:false});
  ipcMain.on('mcp:response',(event,payload={})=>{
    const row=pendingMcpRequests.get(String(payload.id||''));if(!row||row.webContentsId!==event.sender.id)return;
    clearTimeout(row.timer);pendingMcpRequests.delete(String(payload.id));
    if(payload.ok===false)row.reject(new Error(String(payload.error||'MCP Core request failed')));else row.resolve(payload.value);
  });

  const DATA_READ_CHUNK_MAX=512*1024,DATA_READ_SESSION_TTL_MS=10*60*1000,dataReadSessions=new Map();
  function sweepDataReadSessions(){const cutoff=Date.now()-DATA_READ_SESSION_TTL_MS;for(const [token,row] of dataReadSessions)if(Number(row.lastAccess||row.createdAt||0)<cutoff)dataReadSessions.delete(token);}
  function dataReadSession(event,token){sweepDataReadSessions();const row=dataReadSessions.get(String(token||''));if(!row||row.senderId!==event.sender.id)throw new Error('Data read token is invalid or expired.');row.lastAccess=Date.now();return row;}

  ipcMain.handle('files:pickPdfReference',async()=>{
    const result=await dialog.showOpenDialog({title:'选择 PDF 文档引用',properties:['openFile'],
      filters:[{name:'PDF',extensions:['pdf']}]});
    const selected=result.canceled?null:result.filePaths[0];
    if(!selected||path.extname(selected).toLowerCase()!=='.pdf')return null;
    try{
      const stat=fs.statSync(selected,{throwIfNoEntry:false});
      return stat?.isFile()?{name:path.basename(selected),size:stat.size}:null;
    }catch{throw Error('无法读取所选 PDF 的文件元数据。');}
  });

  ipcMain.handle('files:openData', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择数据 / 项目文件', properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '项目 / 数据（自动识别）', extensions: ['json', 'csv', 'txt', 'dat', 'tsv', 'asc', 'xy', 'iv', 'prn', 'out', 'log'] },
        { name: '项目文件', extensions: ['json'] },
        { name: 'Data / Text', extensions: ['csv', 'txt', 'dat', 'tsv', 'asc', 'xy', 'iv', 'prn', 'out', 'log'] },
        { name: 'CSV', extensions: ['csv'] },
        { name: 'Text / DAT', extensions: ['txt', 'dat', 'tsv', 'asc', 'xy', 'iv', 'prn', 'out', 'log'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    });
    if (result.canceled) return [];
    return result.filePaths.map(filePath => {
      const stat = fs.statSync(filePath);
      return { path: filePath, name: path.basename(filePath), size: stat.size };
    });
  });

  installFolderIpc({ipcMain,dialog,mainWindow:()=>primaryWindow});
  ipcMain.handle('files:openDataDirectory', async () => {
    const result=await dialog.showOpenDialog({title:'选择数据文件夹',properties:['openDirectory','createDirectory']});
    if(result.canceled||!result.filePaths.length)return null;
    const folder=result.filePaths[0];return {path:folder,name:path.basename(folder)||folder};
  });

  ipcMain.handle('files:listDataDirectory', async (_event,payload={}) => {
    const root=path.resolve(String(payload.root||payload.path||''));
    const relative=String(payload.relativePath||'').replace(/\\/g,'/').replace(/^\/+|\/+$/g,'');
    if(!root||!fs.existsSync(root)||!fs.statSync(root).isDirectory())throw new Error('数据文件夹不存在。');
    if(relative.split('/').includes('..'))throw new Error('文件夹路径无效。');
    const target=path.resolve(root,relative);if(target!==root&&!target.startsWith(root+path.sep))throw new Error('文件夹路径越界。');
    const entries=fs.readdirSync(target,{withFileTypes:true}).map(row=>{
      const full=path.join(target,row.name),stat=fs.statSync(full),rel=path.relative(root,full).replace(/\\/g,'/');
      return {name:row.name,path:full,relativePath:rel,directory:row.isDirectory(),size:row.isDirectory()?0:stat.size,modifiedAt:stat.mtime?.toISOString?.()||null};
    }).filter(row=>row.directory||/\.(csv|tsv|txt|dat|json|asc|xy|iv|prn|out|log|png|jpe?g)$/i.test(row.name));
    return {root,relativePath:relative,entries};
  });

  ipcMain.handle('files:openDataRead', async (event,payload={}) => {
    sweepDataReadSessions();const filePath=path.resolve(String(payload.path||''));if(!filePath||!fs.existsSync(filePath))throw new Error('Data file not found.');const stat=fs.statSync(filePath);if(!stat.isFile())throw new Error('Data path is not a file.');const token=crypto.randomUUID();dataReadSessions.set(token,{token,path:filePath,name:path.basename(filePath),size:stat.size,mtimeMs:stat.mtimeMs,senderId:event.sender.id,createdAt:Date.now(),lastAccess:Date.now()});return {token,name:path.basename(filePath),size:stat.size,maxChunkBytes:DATA_READ_CHUNK_MAX};
  });
  ipcMain.handle('files:readDataChunk', async (event,payload={}) => {
    const row=dataReadSession(event,payload.token),offset=Math.max(0,Math.floor(Number(payload.offset)||0)),requested=Math.floor(Number(payload.length)||0);if(!(requested>0&&requested<=DATA_READ_CHUNK_MAX))throw new Error(`Chunk length must be 1..${DATA_READ_CHUNK_MAX} bytes.`);const stat=fs.statSync(row.path);if(stat.size!==row.size||stat.mtimeMs!==row.mtimeMs)throw new Error('Source file changed during read session.');if(offset>=row.size)return {token:row.token,offset,nextOffset:offset,size:row.size,bytesRead:0,eof:true,base64:''};const length=Math.min(requested,row.size-offset),buffer=Buffer.allocUnsafe(length),handle=await fs.promises.open(row.path,'r');let bytesRead=0;try{({bytesRead}=await handle.read(buffer,0,length,offset));}finally{await handle.close();}const nextOffset=offset+bytesRead;return {token:row.token,offset,nextOffset,size:row.size,bytesRead,eof:nextOffset>=row.size,base64:buffer.subarray(0,bytesRead).toString('base64')};
  });
  ipcMain.handle('files:closeDataRead', async (event,payload={}) => {const token=String(payload.token||''),row=dataReadSessions.get(token);if(!row||row.senderId!==event.sender.id)return false;dataReadSessions.delete(token);return true;});

  ipcMain.handle('files:readDataText', async (_event, payload) => {
    const filePath = String(payload?.path || '');
    if (!filePath || !fs.existsSync(filePath)) throw new Error('Data file not found.');
    const buffer = fs.readFileSync(filePath);
    const decoded = decodeTextBuffer(buffer, payload?.encoding || 'auto');
    return {path:filePath,name:path.basename(filePath),size:buffer.length,text:decoded.text,encoding:decoded.encoding};
  });

  ipcMain.handle('files:openCsv', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择 I-V CSV 数据', properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Data / Text', extensions: ['csv', 'txt', 'dat', 'tsv', 'asc', 'xy', 'iv', 'prn', 'out', 'log'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    });
    if (result.canceled) return [];
    return result.filePaths.map(filePath => {
      const buffer = fs.readFileSync(filePath);
      const decoded = decodeTextBuffer(buffer, 'auto');
      return { path: filePath, name: path.basename(filePath), text: decoded.text };
    });
  });

  ipcMain.handle('clipboard:writeText', async (_event, payload) => {
    const intent=payload?.__dkdsClipboardIntent;
    if(intent?.authorized!==true||intent?.kind!=='clipboard')return false;
    clipboard.writeText(String(payload?.text??''));
    return true;
  });

  ipcMain.handle('files:saveText', async (event, payload={}) => {
    if(!nativeSaveRuntime.authorized(payload,'export')){nativeSaveRuntime.blockMissing(payload,'export');return false;}
    return nativeDialogBroker.run(event,{
    kind:'saveText',source:payload.source||'renderer.saveText',defaultName:payload.defaultName||'export.txt'
  },async parent=>{
    const options={defaultPath:payload.defaultName||'export.txt',filters:payload.filters || [{ name: 'Text', extensions: ['txt'] }]};
    const result = parent ? await dialog.showSaveDialog(parent,options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return false;
    fs.writeFileSync(result.filePath, String(payload.content??''), 'utf8');
    return true;
  },{blockedValue:false});
  });

  ipcMain.handle('files:saveBase64', async (event, payload={}) => {
    if(!nativeSaveRuntime.authorized(payload,'export')){nativeSaveRuntime.blockMissing(payload,'export');return false;}
    return nativeDialogBroker.run(event,{
    kind:'saveBase64',source:payload.source||'renderer.saveBase64',defaultName:payload.defaultName||'dk_data.png'
  },async parent=>{
    const options={defaultPath:payload.defaultName || 'dk_data.png',filters:payload.filters || [{ name: 'PNG Image', extensions: ['png'] }]};
    const result = parent ? await dialog.showSaveDialog(parent,options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return false;
    fs.writeFileSync(result.filePath, Buffer.from(String(payload.base64||''), 'base64'));
    return result.filePath;
  },{blockedValue:false});
  });

  ipcMain.handle('files:saveProject', async (event, payload = {}) => {
    const mode = payload.mode === 'saveAs' ? 'saveAs' : 'current';
    const currentPath = typeof payload.path === 'string' && !/^(?:web|webfs|native):\/\//i.test(payload.path)
      ? payload.path
      : null;
    let filePath = mode === 'current' ? currentPath : null;
    if (!filePath) {
      if(!nativeSaveRuntime.authorized(payload,'project')){nativeSaveRuntime.blockMissing(payload,'project');return null;}
      const defaultName=currentPath || payload.defaultName || 'dk_data_project.dkds.json';
      const result=await nativeDialogBroker.run(event,{kind:'saveProject',source:payload.source||'core.project.save',defaultName},async parent=>{
        const options={
          title: mode === 'saveAs' ? '项目另存为' : '保存 DK Data Studio 项目',
          defaultPath: defaultName,
          filters: [{ name: 'DK Data Studio Project', extensions: ['dkds.json', 'json'] }]
        };
        return parent ? dialog.showSaveDialog(parent,options) : dialog.showSaveDialog(options);
      },{blockedValue:null});
      if (!result || result.canceled || !result.filePath) return null;
      filePath = result.filePath;
    }
    const serialized=DKDSProjectFormat.serializeProject(payload.project || {});
    return getProjectFileSafety().safeWrite(filePath, serialized);
  });

  ipcMain.handle('system:getShutdownSmokeMode', async () => process.env.DKDS_WINDOW_COMMAND_CLOSE_SMOKE === '1');
  ipcMain.handle('system:getDevToolsState', async event => {
    const win=BrowserWindow.fromWebContents(event.sender);
    if(!win||win.isDestroyed())return {available:false,open:false};
    return {available:true,open:!!win.webContents?.isDevToolsOpened?.()};
  });
  ipcMain.handle('system:toggleDevTools', async event => {
    const win=BrowserWindow.fromWebContents(event.sender);
    if(!win||win.isDestroyed())return {available:false,open:false};
    const contents=win.webContents;if(contents?.isDevToolsOpened?.())contents.closeDevTools();else contents?.openDevTools?.({mode:'detach',activate:true});
    return {available:true,open:!!contents?.isDevToolsOpened?.()};
  });

  ipcMain.handle('system:getAppearanceTheme', async () => appearanceRuntime.currentAppearance() || null);
  ipcMain.handle('system:setAppearanceTheme', async (_event, value) => {
    const next=String(value||'').toLowerCase();
    if(!['light','dark'].includes(next))throw new Error('Invalid appearance theme.');
    if(appearanceRuntime.currentAppearance()===next){
      // Re-assert nativeTheme: Windows can recreate native chrome when a
      // BrowserWindow is restored or moved between displays.
      return applyNativeAppearance(next,{persist:true,broadcast:false});
    }
    return applyNativeAppearance(next,{persist:true,broadcast:true});
  });

  ipcMain.handle('system:getRuntimeStatus', async () => ({
    ...collectRuntimeStatus({app,BrowserWindow,auxiliaryBootstrap,APP_NAME}),
    nativeDialogs:nativeDialogBroker.diagnostics()
  }));

  ipcMain.handle('files:openProject', async () => {
    const result = await dialog.showOpenDialog({
      title: '打开 DK Data Studio 项目', properties: ['openFile'],
      filters: [{ name: 'DK Data Studio Project', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePaths.length) return null;
    const filePath = result.filePaths[0];
    const bytes=fs.readFileSync(filePath);
    const parsed=DKDSProjectFormat.parseProjectBytes(bytes);
    getProjectFileSafety().registerOpen(filePath);
    return {path:filePath,project:parsed.project,encoding:parsed.encoding};
  });

  const primary=()=>primaryWindow,accept=win=>hotBindings.rendererAccepts(mainHotProduct,win);
  const ownerCoordinator=require('./main-modules/lan-project-owner').create({primary,accept,entry:path.join(app.getAppPath(),'src','index.html')});
  const confirmWindow=require('./main-modules/confirm-window').createConfirmWindow({BrowserWindow,appRoot:app.getAppPath()});
  pairedNativeHost=require('./main-modules/paired-native-launcher').create({app,ownerCoordinator,confirm:confirmWindow});
  require('./main-modules/paired-native-bindings').install({ipcMain,ownerCoordinator,host:pairedNativeHost});
  lanUpdater = new LanUpdateClient({ app, BrowserWindow, installPluginPackage:installLanPluginPackage,prepareNativeReplacement,nativeReplacementFailed });
  lanWebServer=require('./main-modules/lan-web-bindings').install({app,BrowserWindow,ipcMain,shell,primary,accept,ownerCoordinator,confirmWindow});
  startProductionServices=await hotBindings.start(hotEnvironment(),{requestRestart:shutdownRuntime.requestRestart,lanUpdater,lanWebServer,defaultSession:session.defaultSession,loadOrdinary:win=>win.loadFile(path.join(APP_ROOT,'src','index.html'),visualClosureRuntime.loadFileOptions())});

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', event => shutdownRuntime.beforeQuit(event));

function hotEnvironment(){return {app,appRoot:APP_ROOT,productAppId:APP_ID,BrowserWindow,rawIpcMain,ipcMain,primary:()=>primaryWindow,packageRuntime:pluginPackageRuntime,lookupExternal:id=>installedExternalPluginPackages().find(p=>p.manifest?.id===id),listExternal:readInstalledExternalPlugins,planFor:pluginInstallPlan,commit:commitPluginInstall,tcp:()=>tcpIpcRuntime,mcp:()=>mcpServer,pendingMcpRequests,pendingCapabilityInvocations,get:()=>mainHotProduct,set:value=>{mainHotProduct=value;}};}
module.exports=app.isPackaged?Object.freeze({}):hotBindings.offlineEntry(hotEnvironment());
