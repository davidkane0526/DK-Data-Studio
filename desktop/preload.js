const { contextBridge, ipcRenderer } = require('electron');
const resourceRetryIntent=require('./preload-modules/plugin-resource-retry-intent').create({document,eligible:process.isMainFrame&&location.protocol==='file:'&&/\/src\/index\.html$/.test(location.pathname)});
const {createBridge:createHotOwnerBridge}=require('./preload-modules/auxiliary-hot-owner-bridge');
const mainHotBridge=process.isMainFrame&&location.protocol==='file:'&&/\/src\/index\.html$/.test(location.pathname)?require('./preload-modules/main-hot-update-bridge').createMainBridge(ipcRenderer):{};
const hotOwnerBridge=process.isMainFrame&&location.protocol==='file:'&&/\/src\/plugin-window\/index\.html$/.test(location.pathname)?createHotOwnerBridge(ipcRenderer):{};
const {createNativeSaveIntentController,installNativeSaveIntentCapture,isConcreteNativePath}=require('./preload-modules/native-save-intent');
const {createNativeClipboardIntentController,installNativeClipboardIntentCapture}=require('./preload-modules/native-clipboard-intent');
const {createSmbPickerBridge}=require('./preload-modules/smb-picker-intent');
const smbPickerBridge=createSmbPickerBridge({ipcRenderer,document,eligible:process.isMainFrame&&location.protocol==='file:'&&/\/src\/index\.html$/.test(location.pathname)});

const nativeSaveIntent=createNativeSaveIntentController({report:meta=>ipcRenderer.send('files:saveIntentBlocked',meta)});
installNativeSaveIntentCapture(nativeSaveIntent);
const nativeClipboardIntent=createNativeClipboardIntentController();
installNativeClipboardIntentCapture(nativeClipboardIntent);
const withSaveIntent=(kind,payload={})=>{
  const clean={...(payload||{})};delete clean.__dkdsNativeSaveIntent;
  const intent=nativeSaveIntent.consume(kind,{source:clean.source||''});
  return intent?{...clean,__dkdsNativeSaveIntent:intent}:null;
};

const jsDraftBridge=require('./preload-modules/js-draft-intent').createJsDraftBridge({ipcRenderer,document,eligible:process.isMainFrame&&location.protocol==='file:'&&/\/src\/index\.html$/.test(location.pathname),authorizeSave:payload=>withSaveIntent('export',payload)});

// One exact trusted local click authorizes starting the native browser or
// requesting the framework-owned current-project consent. Page scripts
// cannot manufacture an isTrusted event or reuse the consumed intent.
let lanProjectClick=null,pairedProjectClick=null,pairedPanelOpened=false;
const pairedClickIds=Object.freeze({pairedProjectInitialize:'initialize',pairedProjectPair:'pair',pairedProjectRevoke:'revoke',pairedProjectShare:'share',pairedProjectReceive:'receive',pairedProjectStopShare:'stop_share',pairedProjectCloseView:'close_view'});
if(process.isMainFrame&&location.protocol==='file:'&&/\/src\/index\.html$/.test(location.pathname)){
 document.addEventListener('click',event=>{
  const id=event.target?.closest?.('button')?.id;
  if(event.isTrusted&&['lanWebOpenBtn','lanWebSharePublicTablesBtn'].includes(id))lanProjectClick={id,expires:Date.now()+1500};
  if(event.isTrusted&&id==='lanProjectPeerBtn')pairedPanelOpened=true;
  if(event.isTrusted&&Object.prototype.hasOwnProperty.call(pairedClickIds,id)){pairedPanelOpened=true;pairedProjectClick={action:pairedClickIds[id],expires:Date.now()+1500};}
 },true);
}
function lanClick(id,channel){
 const intent=lanProjectClick;lanProjectClick=null;
 return intent?.id===id&&Date.now()<=intent.expires?ipcRenderer.invoke(channel):Promise.resolve(null);
}

// Fixed paired-project Unit actions. Native main independently re-attests
// the exact primary document/mount; no renderer path, shell or approve bit.
const pairedPeerKeys=Object.freeze({status:['action'],initialize:['action'],pair:['action','card'],revoke:['action','peer','fingerprint','revision']});
const pairedProjectKeys=Object.freeze({status:['action'],share:['action','peer','fingerprint','revision','index','address','port'],receive:['action','peer','fingerprint','revision','index','address','target','port'],stop_share:['action'],close_view:['action'],read_index:['action','offset'],read_workflows:['action','offset'],select_table:['action','artifact_id','lifetime','revision'],read_rows:['action','start','limit']});
const pairedMutations=new Set(['initialize','pair','revoke','share','receive','stop_share','close_view']);
function pairedInvoke(domain,request){
 const table=domain==='peer'?pairedPeerKeys:pairedProjectKeys;
 const action=request?.action;
 const expected=Object.prototype.hasOwnProperty.call(table,action)?table[action]:null;
 if(!expected||!request||typeof request!=='object'||Array.isArray(request))return Promise.reject(Error('不支持的配对工程操作。'));
 const keys=Object.keys(request).sort();
 const optional=['read_index','read_workflows'].includes(action)&&Object.prototype.hasOwnProperty.call(request,'revision')?['revision']:[];
 if(keys.join('|')!==[...expected,...optional].sort().join('|'))return Promise.reject(Error('配对工程请求格式无效。'));
 if(domain==='peer'&&action==='status'&&!pairedPanelOpened)return Promise.reject(Error('请先打开跨电脑工程面板。'));
 if(pairedMutations.has(action)){
  const intent=pairedProjectClick;pairedProjectClick=null;
  if(intent?.action!==action||Date.now()>intent.expires)return Promise.reject(Error('请在跨电脑工程面板直接操作。'));
 }
 return ipcRenderer.invoke(domain==='peer'?'pairedNative:peer':'pairedNative:project',request);
}

contextBridge.exposeInMainWorld('electronAPI', {
  isElectronApp: true,
  ...hotOwnerBridge,
  ...mainHotBridge,
  ...smbPickerBridge,
  ...jsDraftBridge,
  interfaceLayout: Object.freeze({
    request:(action,value)=>ipcRenderer.invoke('interface:layout',action,value),
    listen:callback=>{
      const receive=async (_event,id,message)=>{
        let ok=false;
        try{ok=await callback(message)===true;}
        finally{ipcRenderer.send('interface:ack',id,ok);}
      };
      ipcRenderer.on('interface:project',receive);
      return ()=>ipcRenderer.removeListener('interface:project',receive);
    }
  }),
  openCsvFiles: () => ipcRenderer.invoke('files:openCsv'),
  openDataFiles: () => ipcRenderer.invoke('files:openData'),
  pickPdfReference: () => ipcRenderer.invoke('files:pickPdfReference'),
  pickDataFolder:()=>ipcRenderer.invoke('files:pickDataFolder'),
  folderPage:payload=>ipcRenderer.invoke('files:folderPage',payload||{}),
  folderReadOpen:payload=>ipcRenderer.invoke('files:folderReadOpen',payload||{}),
  folderReadChunk:payload=>ipcRenderer.invoke('files:folderReadChunk',payload||{}),
  folderReadClose:payload=>ipcRenderer.invoke('files:folderReadClose',payload||{}),
  releaseDataFolder:payload=>ipcRenderer.invoke('files:releaseDataFolder',payload||{}),
  openDataDirectory: () => ipcRenderer.invoke('files:openDataDirectory'),
  listDataDirectory: payload => ipcRenderer.invoke('files:listDataDirectory', payload || {}),
  readDataText: payload => ipcRenderer.invoke('files:readDataText', payload),
  openDataRead: payload => ipcRenderer.invoke('files:openDataRead', payload || {}),
  readDataChunk: payload => ipcRenderer.invoke('files:readDataChunk', payload || {}),
  closeDataRead: payload => ipcRenderer.invoke('files:closeDataRead', payload || {}),
  readDataDocument: payload => ipcRenderer.invoke('files:readDataText', payload),
  smbDiscover: () => ipcRenderer.invoke('smb:discover'),
  smbListShares: connection => ipcRenderer.invoke('smb:listShares', connection || {}),
  smbList: payload => ipcRenderer.invoke('smb:list', payload || {}),
  smbRead: payload => ipcRenderer.invoke('smb:read', payload || {}),
  tcpOpen: payload => ipcRenderer.invoke('tcp:open', payload || {}),
  tcpExchange: payload => ipcRenderer.invoke('tcp:exchange', payload || {}),
  tcpClose: payload => ipcRenderer.invoke('tcp:close', payload || {}),
  agentGetSecret: key => ipcRenderer.invoke('agent:getSecret', key),
  agentSetSecret: payload => ipcRenderer.invoke('agent:setSecret', payload || {}),
  agentPdfHttpJson: payload => ipcRenderer.invoke('agent:pdfHttpJson', payload || {}),
  agentProviderRequest: payload => ipcRenderer.invoke('agent:providerRequest',payload||{}),
  onAgentEvent: callback => {
    const handler=(_event,payload)=>callback(payload||{});
    ipcRenderer.on('agent:providerEvent',handler);
    return ()=>ipcRenderer.removeListener('agent:providerEvent',handler);
  },
  agentCancelPdf: id => ipcRenderer.invoke('agent:cancelPdf', id),
  agentHttpJson: payload => ipcRenderer.invoke('agent:httpJson', payload || {}),
  aiControlWindows:{
    inspect:args=>ipcRenderer.invoke('ai-controls:inspect-focused',args||{}),
    prepareAction:args=>ipcRenderer.invoke('ai-controls:prepare-action',args||{}),
    commitAction:args=>ipcRenderer.invoke('ai-controls:commit-action',args||{}),
    listen:callback=>{const h=(_event,payload)=>callback(payload);ipcRenderer.on('ai-controls:request',h);return ()=>ipcRenderer.removeListener('ai-controls:request',h);},
    reply:(id,snapshot)=>ipcRenderer.send('ai-controls:reply',{id,snapshot}),
    announce:({id,source,phase,operationId,related})=>ipcRenderer.send('ai-controls:activity',{id,source,phase,operationId,...(phase==='related'?{related}: {})}),
    onActivity:callback=>{const h=(_event,payload)=>callback(payload);ipcRenderer.on('ai-controls:activity',h);return ()=>ipcRenderer.removeListener('ai-controls:activity',h);}
  },
  mcpGetStatus: () => ipcRenderer.invoke('mcp:getStatus'),
  mcpStart: payload => ipcRenderer.invoke('mcp:start', payload || {}),
  mcpStop: () => ipcRenderer.invoke('mcp:stop'),
  mcpRespond: payload => ipcRenderer.send('mcp:response', payload || {}),
  onMcpRequest: callback => {
    const handler = (_event, payload) => callback(payload || {});
    ipcRenderer.on('mcp:request', handler);
    return () => ipcRenderer.removeListener('mcp:request', handler);
  },
  copyText: text => { const intent=nativeClipboardIntent.consume({source:'renderer.copyText'}); return intent?ipcRenderer.invoke('clipboard:writeText',{text:String(text??''),__dkdsClipboardIntent:intent}):Promise.resolve(false); },
  saveText: payload => { const next=withSaveIntent('export',payload); return next?ipcRenderer.invoke('files:saveText',next):Promise.resolve(false); },
  saveBase64: payload => { const next=withSaveIntent('export',payload); return next?ipcRenderer.invoke('files:saveBase64',next):Promise.resolve(false); },
  saveProject: payload => {
    const clean={...(payload||{})};delete clean.__dkdsNativeSaveIntent;
    const direct=clean.mode!=='saveAs'&&isConcreteNativePath(clean.path);
    if(direct)return ipcRenderer.invoke('files:saveProject',clean);
    const next=withSaveIntent('project',clean);return next?ipcRenderer.invoke('files:saveProject',next):Promise.resolve(null);
  },
  getRuntimeStatus: () => ipcRenderer.invoke('system:getRuntimeStatus'),
  getDevToolsState: () => ipcRenderer.invoke('system:getDevToolsState'),
  toggleDevTools: () => ipcRenderer.invoke('system:toggleDevTools'),
  pickCaptureDirectory: () => ipcRenderer.invoke('capture:pickDirectory'),
  captureScreenshot: payload => ipcRenderer.invoke('capture:screenshot', {name:String(payload?.name||''),directoryId:String(payload?.directoryId||'')}),
  saveRecording: payload => ipcRenderer.invoke('capture:saveRecording', {name:String(payload?.name||''),bytes:payload?.bytes,directoryId:String(payload?.directoryId||'')}),
  appearanceGetTheme: () => ipcRenderer.invoke('system:getAppearanceTheme'),
  appearanceSetTheme: theme => ipcRenderer.invoke('system:setAppearanceTheme', theme),
  onAppearanceThemeChanged: callback => {
    const handler = (_event, theme) => callback(theme);
    ipcRenderer.on('system:appearanceThemeChanged', handler);
    return () => ipcRenderer.removeListener('system:appearanceThemeChanged', handler);
  },
  diagnosticsGetEnvironment: () => ipcRenderer.invoke('diagnostics:getEnvironment'),
  diagnosticsRunActivitySmoke: payload => ipcRenderer.invoke('diagnostics:runActivitySmoke', payload || {}),
  diagnosticsWriteAutomationReport: report => ipcRenderer.invoke('diagnostics:writeAutomationReport', report || {}),
  diagnosticsOpenFolder: () => ipcRenderer.invoke('diagnostics:openFolder'),
  diagnosticsCompleteVisualClosure: payload => ipcRenderer.invoke('diagnostics:completeVisualClosure', payload || {}),
  openProject: () => ipcRenderer.invoke('files:openProject'),
  openActivityWindow: payload => ipcRenderer.invoke('windows:openActivity', payload),
  listPluginWindows: () => ipcRenderer.invoke('windows:listPluginWindows'),
  prewarmActivityWindow: payload => ipcRenderer.invoke('windows:prewarmActivity', payload),
  prepareSuperTransition: payload => ipcRenderer.invoke('windows:prepareSuperTransition', payload),
  getActivityWindowBootstrap: () => ipcRenderer.invoke('windows:getActivityBootstrap'),
  markActivityWindowReady: payload => ipcRenderer.send('windows:activityReady', payload || {}),
  markActivityWindowFailed: payload => ipcRenderer.send('windows:activityFailed', payload || {}),
  disposeProjectActivityWindows: projectTabId => ipcRenderer.invoke('windows:disposeProjectActivities', projectTabId),
  syncPluginActivityWindows: activityIds => ipcRenderer.invoke('windows:syncPluginActivities', activityIds),
  shutdownSmokeMode: process.env.DKDS_WINDOW_COMMAND_CLOSE_SMOKE === '1',
  getShutdownSmokeMode: () => ipcRenderer.invoke('system:getShutdownSmokeMode'),
  closeCurrentWindow: () => ipcRenderer.invoke('windows:closeCurrent'),
  releaseActivityWindow: payload => ipcRenderer.invoke('windows:releaseActivity', payload || {}),
  minimizeCurrentWindow: () => ipcRenderer.invoke('windows:minimizeCurrent'),
  toggleMaximizeCurrentWindow: () => ipcRenderer.invoke('windows:toggleMaximizeCurrent'),
  getCurrentWindowState: () => ipcRenderer.invoke('windows:getCurrentState'),
  onCurrentWindowMaximizedChanged: callback => {
    const handler = (_event, maximized) => callback(!!maximized);
    ipcRenderer.on('windows:maximizedChanged', handler);
    return () => ipcRenderer.removeListener('windows:maximizedChanged', handler);
  },
  pushActivityProjectSnapshot: payload => ipcRenderer.send('windows:activityProjectSnapshot', payload),
  pushActivityArtifactDelta: payload => ipcRenderer.send('windows:ownerArtifactDelta', payload || {}),
  requestOwnerProjectSave: payload => ipcRenderer.send('windows:requestProjectSave', payload || {}),
  requestOwnerImportWorkbench: payload => ipcRenderer.send('windows:requestImportWorkbench', payload || {}),
  onOwnerProjectSaveRequest: callback => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('windows:requestProjectSave', handler);
    return () => ipcRenderer.removeListener('windows:requestProjectSave', handler);
  },
  onOwnerImportWorkbenchRequest: callback => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('windows:requestImportWorkbench', handler);
    return () => ipcRenderer.removeListener('windows:requestImportWorkbench', handler);
  },
  onOwnerArtifactDelta: callback => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('windows:ownerArtifactDelta', handler);
    return () => ipcRenderer.removeListener('windows:ownerArtifactDelta', handler);
  },
  onActivityProjectSnapshot: callback => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('windows:activityProjectSnapshot', handler);
    return () => ipcRenderer.removeListener('windows:activityProjectSnapshot', handler);
  },
  onActivityWindowFailed: callback => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('windows:activityFailed', handler);
    return () => ipcRenderer.removeListener('windows:activityFailed', handler);
  },
  onActivityBootstrapChanged: callback => {
    const handler = () => callback();
    ipcRenderer.on('windows:activityBootstrapChanged', handler);
    return () => ipcRenderer.removeListener('windows:activityBootstrapChanged', handler);
  },
  onActivityRoleSnapshotRequest: callback => {
    const handler = (_event, payload) => callback(payload || {});
    ipcRenderer.on('windows:activityRoleSnapshotRequest', handler);
    return () => ipcRenderer.removeListener('windows:activityRoleSnapshotRequest', handler);
  },
  respondActivityRoleSnapshot: payload => ipcRenderer.send('windows:activityRoleSnapshotResponse', payload || {}),

  onActivityWillHide: callback => {
    const handler = () => callback();
    ipcRenderer.on('windows:activityWillHide', handler);
    return () => ipcRenderer.removeListener('windows:activityWillHide', handler);
  },
  onActivityWillShow: callback => {
    const handler = () => callback();
    ipcRenderer.on('windows:activityWillShow', handler);
    return () => ipcRenderer.removeListener('windows:activityWillShow', handler);
  },
  publishCapabilitySnapshot: payload => ipcRenderer.invoke('capabilities:publishSnapshot', payload),
  invokeOwnerCapability: payload => ipcRenderer.invoke('capabilities:invokeOwner', payload),
  onCapabilityInvokeRequest: callback => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('capabilities:invokeRequest', handler);
    return () => ipcRenderer.removeListener('capabilities:invokeRequest', handler);
  },
  respondCapabilityInvoke: payload => ipcRenderer.send('capabilities:invokeResponse', payload),
  pluginInstallSupportsSnapshot: true,
  officialDktsUpdateAvailable:()=>ipcRenderer.sendSync('plugins:officialDktsSupported')===true,
  officialDktsUpdate:args=>ipcRenderer.invoke('plugins:officialDktsUpdate',args||{}),
  onOfficialDktsHotStatus:callback=>{const handler=(_event,payload)=>callback(payload);ipcRenderer.on('plugins:officialDktsHotStatus',handler);return()=>ipcRenderer.removeListener('plugins:officialDktsHotStatus',handler);},
  pluginExternalList: () => ipcRenderer.invoke('plugins:listExternal'),
  pluginHotBegin: args => ipcRenderer.invoke('plugins:hotBegin', args || {}),
  pluginHotFinish: args => ipcRenderer.invoke('plugins:hotFinish', args || {}),
  pluginOverrideList: () => ipcRenderer.invoke('plugins:listOverrides'),
  pluginReadPackage: (bytes, pin) => require('./plugin-package-reader').readPinnedPluginPackage(bytes, pin),
  pluginSelectPackage: () => ipcRenderer.invoke('plugins:selectPackage'),
  pluginResourceStatus: () => ipcRenderer.invoke('plugins:resourceStatus'),
  pluginResourceRetry: pluginId => resourceRetryIntent.consume(pluginId)?ipcRenderer.invoke('plugins:resourceRetry',pluginId):Promise.resolve(false),
  pluginInstallPackage: token => ipcRenderer.invoke('plugins:installPackage', token),
  pluginValidateGeneratedPackage: pkg => ipcRenderer.invoke('plugins:validateGeneratedPackage', pkg || {}),
  pluginApproveGeneratedPackage: payload => ipcRenderer.invoke('plugins:approveGeneratedPackage', payload || {}),
  pluginCancelGeneratedPackage: token => ipcRenderer.invoke('plugins:cancelGeneratedPackage', token),
  pluginInstallGeneratedPackage: payload => ipcRenderer.invoke('plugins:installGeneratedPackage', payload || {}),
  pluginAuthoringStatus: () => ipcRenderer.invoke('plugins:authoringStatus'),
  pluginAuthoringSelectSource: () => ipcRenderer.invoke('plugins:authoringSelectSource'),
  pluginAuthoringSelectRoots: payload => ipcRenderer.invoke('plugins:authoringSelectRoots', payload || {}),
  pluginAuthoringBuild: payload => ipcRenderer.invoke('plugins:authoringBuild', payload || {}),
  pluginAuthoringInstall: payload => ipcRenderer.invoke('plugins:authoringInstall', payload || {}),
  pluginAuthoringExport: payload => { const next=withSaveIntent('export',{...(payload||{}),source:'core.plugin-manager.python-authoring'}); return next?ipcRenderer.invoke('plugins:authoringExport',next):Promise.resolve(null); },
  pluginCancelInstall: token => ipcRenderer.invoke('plugins:cancelInstall', token),
  pluginRestorePackage: payload => ipcRenderer.invoke('plugins:restorePackage', payload),
  pluginFinishInstallRollback: token => ipcRenderer.invoke('plugins:finishInstallRollback', token),
  pluginAlgorithmCatalog: ref => ipcRenderer.invoke('plugins:algorithmCatalog', ref),
  pluginUninstall: id => ipcRenderer.invoke('plugins:uninstall', id),
  pluginExportPackage: id => { const payload=withSaveIntent('export',{id,source:'core.plugin-manager.export-package'}); return payload?ipcRenderer.invoke('plugins:exportPackage',payload):Promise.resolve(null); },
  exportSdkBundle: () => { const payload=withSaveIntent('export',{source:'core.plugin-manager.export-sdk'}); return payload?ipcRenderer.invoke('sdk:exportBundle',payload):Promise.resolve(null); },
  pluginOpenFolder: () => ipcRenderer.invoke('plugins:openFolder'),
  pluginReadBuiltinScript: src => ipcRenderer.invoke('plugins:readBuiltinScript', String(src || '')),
  uiHotStatus: () => ipcRenderer.invoke('uiHot:status'),
  uiHotCheck: () => ipcRenderer.invoke('uiHot:check'),
  uiHotCss: () => ipcRenderer.invoke('uiHot:css'),
  onlineUpdateStatus: () => ipcRenderer.invoke('onlineUpdate:status'),
  onlineUpdateCheck: () => ipcRenderer.invoke('onlineUpdate:check'),
  onlineUpdateInstall: () => ipcRenderer.invoke('onlineUpdate:install'),
  updateGetStatus: () => ipcRenderer.invoke('update:getStatus'),
  updateGetSettings: () => ipcRenderer.invoke('update:getSettings'),
  updateSetSettings: settings => ipcRenderer.invoke('update:setSettings', settings),
  updateCheckNow: () => ipcRenderer.invoke('update:checkNow'),
  updateDownloadNow: () => ipcRenderer.invoke('update:downloadNow'),
  updateInstallNow: () => ipcRenderer.invoke('update:installNow'),
  onPluginLanUpdate: callback => {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on('plugins:lanUpdate', handler);
    return () => ipcRenderer.removeListener('plugins:lanUpdate', handler);
  },
  onUpdateStatus: callback => {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on('update:status', handler);
    return () => ipcRenderer.removeListener('update:status', handler);
  },
  lanWebGetStatus: () => ipcRenderer.invoke('lanweb:getStatus'),
  lanWebMakeQr: payload => ipcRenderer.invoke('lanweb:makeQr', payload),
  lanWebGetSettings: () => ipcRenderer.invoke('lanweb:getSettings'),
  lanWebSetSettings: settings => ipcRenderer.invoke('lanweb:setSettings', settings),
  lanWebStart: () => ipcRenderer.invoke('lanweb:start'),
  lanWebStop: () => ipcRenderer.invoke('lanweb:stop'),
  lanWebRegenerateKey: () => ipcRenderer.invoke('lanweb:regenerateKey'),
  lanWebOpen:()=>lanClick('lanWebOpenBtn','lanweb:openProjectBrowser'),
  lanWebSharePublicTables:()=>lanClick('lanWebSharePublicTablesBtn','lanweb:sharePublicProjectTables'),
  lanWebStopCurrent:()=>ipcRenderer.invoke('lanweb:stopCurrentProject'),
  pairedPeer:request=>pairedInvoke('peer',request),
  pairedProject:request=>pairedInvoke('project',request),
  onLanWebStatus: callback => {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on('lanweb:status', handler);
    return () => ipcRenderer.removeListener('lanweb:status', handler);
  }
});
