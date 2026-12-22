'use strict';
const {$, state, status}=require('./context');
const {createOwner}=require('./style-gate');
const style=createOwner('app.floating-docks','runtime-floating-docks');
const {copyTextToClipboard, ensureFloatingPanelVisible, floatingSafeBounds, hideLanWebPanel, importActiveItem, importProvider, lanWebApi, lanWebShareUrl, loadLanWebSettings, normalizeLanWebBaseUrl, renderLanWebQr, renderLanWebStatus, setStatus, showLanWebPanel}=require('./foundation');
let deps=null;
function configure(next){deps=next;return module.exports;}
const activeProjectTab=(...args)=>deps.projectTabs.activeProjectTab(...args);
const createProjectTab=(...args)=>deps.projectTabs.createProjectTab(...args);
const projectHistorySnapshot=(...args)=>deps.projectTabs.projectHistorySnapshot(...args);
const redoProjectHistory=(...args)=>deps.projectTabs.redoProjectHistory(...args);
const undoProjectHistory=(...args)=>deps.projectTabs.undoProjectHistory(...args);
const addImportFiles=(...args)=>deps.imports.addImportFiles(...args);
const applyCurrentImportSettingsToAll=(...args)=>deps.imports.applyCurrentImportSettingsToAll(...args);
const applyImportColumnFieldFilter=(...args)=>deps.imports.applyImportColumnFieldFilter(...args);
const closeImportWorkbench=(...args)=>deps.imports.closeImportWorkbench(...args);
const commitImportWorkbench=(...args)=>deps.imports.commitImportWorkbench(...args);
const handleImportListShortcut=(...args)=>deps.imports.handleImportListShortcut(...args);
const invertImportChecked=(...args)=>deps.imports.invertImportChecked(...args);
const readImportItemText=(...args)=>deps.imports.readImportItemText(...args);
const recomputeImportItem=(...args)=>deps.imports.recomputeImportItem(...args);
const renderImportWorkbench=(...args)=>deps.imports.renderImportWorkbench(...args);
const resetCurrentImportAuto=(...args)=>deps.imports.resetCurrentImportAuto(...args);
const updateImportSetting=(...args)=>deps.imports.updateImportSetting(...args);
const openImportWorkbench=(...args)=>deps.imports.openImportWorkbench(...args);
const closeAnalysisPage=(...args)=>deps.workspace.closeAnalysisPage(...args);
const resetMainView=(...args)=>deps.workspace.resetMainView(...args);
const scheduleMainPlotRelayout=(...args)=>deps.workspace.scheduleMainPlotRelayout(...args);
const syncAnalysisPageViewport=(...args)=>deps.workspace.syncAnalysisPageViewport(...args);
const saveProject=(...args)=>deps.projects.saveProject(...args);
const openPluginActivityWindow=(...args)=>deps.windows.openPluginActivityWindow(...args);
const isTypingTarget=target=>{
  if(!target)return false;
  const tag=String(target.tagName||'').toLowerCase();
  return ['input','textarea','select'].includes(tag)||target.isContentEditable===true;
};

function makeFloating(panel){
  const head=panel.querySelector('.drag-handle');if(!head)return;let drag=null;
  style.set(head,'touch-action','none',{component:'floating-panel-header'});head.dataset.dkdsTouchGestureOwner='floating-panel-drag';
  head.addEventListener('pointerdown',e=>{if((e.button!==undefined&&e.button!==0)||e.target.closest('button')||panel.classList.contains('docked')||panel.classList.contains('docked-right'))return;const r=panel.getBoundingClientRect();style.patch(panel,{transform:'none',left:`${r.left}px`,top:`${r.top}px`,right:'auto',bottom:'auto'},{component:'floating-panel'});drag={id:e.pointerId,dx:e.clientX-r.left,dy:e.clientY-r.top};head.setPointerCapture?.(e.pointerId);e.preventDefault();});
  window.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const bounds=floatingSafeBounds(panel),r=panel.getBoundingClientRect(),maxLeft=Math.max(bounds.left,bounds.right-r.width),maxTop=Math.max(bounds.top,bounds.bottom-r.height);style.patch(panel,{left:`${Math.min(maxLeft,Math.max(bounds.left,e.clientX-drag.dx))}px`,top:`${Math.min(maxTop,Math.max(bounds.top,e.clientY-drag.dy))}px`},{component:'floating-panel'});if(e.cancelable)e.preventDefault();},{passive:false});
  const finish=e=>{
    if(!drag||(e?.pointerId!==undefined&&e.pointerId!==drag.id))return;
    head.releasePointerCapture?.(drag.id);
    panel.dataset.dkdsUserMoved='1';
    ensureFloatingPanelVisible(panel);
    drag=null;
  };
  window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',finish);
}
document.querySelectorAll('.floating-panel').forEach(makeFloating);
document.querySelectorAll('.panel-close').forEach(b=>b.onclick=()=>{
  const panel=$('#'+b.dataset.target);panel.classList.add('hidden');
  if(b.dataset.target==='lanWebPanel')setStatus('局域网网页版面板已隐藏到状态栏；服务状态不受影响。');
});

// Controls
const tauriPreview=window.DKDSPlatform?.isTauriPreview?.()===true;
const tauriUpdateHost=window.DKDSTauriPreviewUpdateHost;
const tauriUiHotHost=window.DKDSTauriUiHotHost;
let tauriUpdateEnabled=false,tauriUiHotEnabled=false;
async function enableTauriUpdateChannel(){
  if(!tauriPreview||!tauriUpdateHost)return false;
  try{
    const info=await tauriUpdateHost.status();
    if(info?.enabled!==true)return false;
    tauriUpdateEnabled=true;
    const button=$('#updateBtn');if(button){button.classList.remove('hidden');button.disabled=false;}
    const badge=$('#appVersionBtn');if(badge){
      badge.disabled=false;badge.setAttribute('aria-controls','updatePanel');badge.removeAttribute('aria-description');
      const versionText=badge.querySelector('.version');
      if(versionText){versionText.textContent='v'+info.version;versionText.dataset.dkdsTooltip='检查 Tauri 独立更新通道';}
    }
    // Separate native capability: signed app updates do not imply UI assets.
    try{tauriUiHotEnabled=(await tauriUiHotHost?.status())?.enabled===true;}
    catch{tauriUiHotEnabled=false;}
    $('#uiHotStatus')?.closest('.update-status-card')?.classList.toggle('hidden',!tauriUiHotEnabled);
    return true;
  }catch{return false;}
}
if(tauriPreview){
  // Keep both update surfaces unavailable until the signed native host reports support.
  $('#uiHotStatus')?.closest('.update-status-card')?.classList.add('hidden');
  // Unsigned feature previews have no native updater.
  for(const id of window.DKDSTauriLanWebHost?['#updateBtn']:['#updateBtn','#lanWebBtn']){
    const button=$(id);if(button){button.classList.add('hidden');button.disabled=true;}
  }
  // Keep the title bar geometry identical. The tooltip and native window
  // name still distinguish the unsigned preview from the release channel.
  const badge=$('#appVersionBtn');
  if(badge){
    const unavailable='Tauri 预览，暂不提供应用内更新。';
    badge.disabled=true;badge.removeAttribute('aria-controls');delete badge.dataset.dkdsUpdate;
    badge.removeAttribute('title');
    // The platform tooltip normalizer strips title. Keep the version's text
    // and give the existing Core tooltip service an explicit hover target.
    badge.setAttribute('aria-description',unavailable);
    const versionText=badge.querySelector('.version');
    if(versionText)versionText.dataset.dkdsTooltip=unavailable;
  }
}
$('#openBtn').onclick=()=>openImportWorkbench(); $('#saveProjectBtn').onclick=saveProject;
const dataCenterSystemBtn=$('#dataCenterSystemBtn');if(dataCenterSystemBtn)dataCenterSystemBtn.onclick=()=>openPluginActivityWindow('data-center');
$('#importChooseFilesBtn').onclick=addImportFiles;
const chooseFolder=$('#importChooseFolderBtn');
if(chooseFolder&&window.DKDSIO?.canOpenDataFolder?.()){
  chooseFolder.classList.remove('hidden');
  chooseFolder.onclick=()=>void deps.imports.openDirectoryAuto();
}
const tauriOpen=$('#tauriOpenProjectBtn');
if(tauriOpen&&window.DKDSTauriProjectHost){
  tauriOpen.classList.remove('hidden');
  tauriOpen.onclick=async()=>{if(await deps.projects.openProject())closeImportWorkbench();};
}
const addDocumentReference=$('#importDocumentReferenceBtn');
if(addDocumentReference&&window.DKDSIO?.canPickPdfReference()){
  addDocumentReference.classList.remove('hidden');
  addDocumentReference.onclick=()=>void deps.references.addSelected();
}
$('#importCloseBtn').onclick=closeImportWorkbench;
$('#importCancelBtn').onclick=closeImportWorkbench;
$('#importCommitBtn').onclick=commitImportWorkbench;
$('#importCheckAllBtn').onclick=()=>{state.importDraft.files.forEach(f=>f.checked=true);renderImportWorkbench();};
$('#importInvertBtn').onclick=invertImportChecked;
$('#importUncheckAllBtn').onclick=()=>{state.importDraft.files.forEach(f=>f.checked=false);renderImportWorkbench();};
$('#importFileList')?.addEventListener('keydown',handleImportListShortcut);
$('#importRemoveBtn').onclick=()=>{
  const active=importActiveItem();
  if(!active)return;
  if(active.directoryLazy||window.DKDSTauriDataHost?.ownsPath(active.path))
    void window.DKDSIO.releaseSelectedDataFile(active.path).catch(()=>{});
  state.importDraft.files=state.importDraft.files.filter(f=>f.path!==active.path);
  if(state.importDraft.selectionAnchorPath===active.path)state.importDraft.selectionAnchorPath=null;
  state.importDraft.activePath=state.importDraft.files[0]?.path||null;
  renderImportWorkbench();
};
$('#importResetAutoBtn').onclick=resetCurrentImportAuto;
$('#importApplyAllBtn').onclick=applyCurrentImportSettingsToAll;

$('#importProvider').onchange=async e=>{
  const item=importActiveItem();if(!item)return;
  const provider=importProvider(e.target.value);if(!provider)return;
  item.importerId=provider.id;item.importerTouched=true;item.settings=provider.defaultOptions?.()||{};item.mappingTouched=false;
  await readImportItemText(item,true);recomputeImportItem(item,true);renderImportWorkbench();
};
$('#importEncoding').onchange=e=>updateImportSetting('encoding',e.target.value,{reload:true});
$('#importSkipRows').onchange=e=>updateImportSetting('skipRows',Math.max(0,Number(e.target.value)||0));
$('#importEndRow').onchange=e=>updateImportSetting('endRow',Math.max(0,Number(e.target.value)||0));
$('#importDelimiter').onchange=e=>updateImportSetting('delimiter',e.target.value);
$('#importHeaderMode').onchange=e=>updateImportSetting('headerMode',e.target.value);
$('#importDecimal').onchange=e=>updateImportSetting('decimalSeparator',e.target.value);
$('#importCommentPrefix').onchange=e=>updateImportSetting('commentPrefix',e.target.value.trim()||'auto');
$('#importLayout').onchange=e=>{
  const item=importActiveItem();
  if(!item)return;
  item.settings.layout=e.target.value;
  item.mappingTouched=true;
  if(item.settings.layout==='sharedX'&&!item.settings.yCols.length){
    item.settings.yCols=(item.inspection?.suggestedYCols||[]).slice();
  }
  if(state.importDraft.columnFieldFilter)applyImportColumnFieldFilter(item);
  renderImportWorkbench();
};
$('#importXCol').onchange=e=>{
  const item=importActiveItem();if(!item)return;
  item.settings.xCol=Number(e.target.value);item.mappingTouched=true;
  item.settings.yCols=(item.settings.yCols||[]).filter(c=>c!==item.settings.xCol);
  if(state.importDraft.columnFieldFilter)applyImportColumnFieldFilter(item);
  renderImportWorkbench();
};
$('#importYCol').onchange=e=>{state.importDraft.columnFieldFilter='';updateImportSetting('yCol',Number(e.target.value),{mapping:true});};
$('#importPairStart').onchange=e=>updateImportSetting('pairStart',Number(e.target.value),{mapping:true});
$('#importVoltageUnit').onchange=e=>updateImportSetting('voltageUnit',e.target.value,{mapping:true});
$('#importCurrentUnit').onchange=e=>updateImportSetting('currentUnit',e.target.value,{mapping:true});
$('#importVgMode').onchange=e=>updateImportSetting('vgMode',e.target.value,{mapping:true});
$('#importManualVg').onchange=e=>updateImportSetting('manualVg',e.target.value===''?null:Number(e.target.value),{mapping:true});
$('#importYAllBtn').onclick=()=>{
  const item=importActiveItem();if(!item?.inspection)return;state.importDraft.columnFieldFilter='';
  item.settings.yCols=item.inspection.columns
    .filter(c=>c.index!==Number(item.settings.xCol)&&c.numericFraction>=.5)
    .map(c=>c.index);
  item.mappingTouched=true;
  renderImportWorkbench();
};
$('#importYNoneBtn').onclick=()=>{
  const item=importActiveItem();if(!item)return;state.importDraft.columnFieldFilter='';
  item.settings.yCols=[];item.mappingTouched=true;renderImportWorkbench();
};

$('#lanWebBtn').onclick=async()=>{
  if(!lanWebApi()?.lanWebGetStatus||(!window.DKDSTauriLanWebHost&&window.electronAPI?.isWebClient))return;
  const panel=$('#lanWebPanel');
  if(panel.classList.contains('hidden'))await showLanWebPanel();
  else hideLanWebPanel({announce:false});
};
$('#lanWebMinimizeBtn').onclick=()=>hideLanWebPanel();
$('#lanWebApplyBtn').onclick=async()=>{
  const api=lanWebApi();
  if(!api?.lanWebSetSettings)return;
  try{
    const options={enabled:$('#lanWebEnabled').checked,noKey:$('#lanWebNoKey').checked,port:Number($('#lanWebPort').value)||45910};
    if(window.DKDSTauriLanWebHost)options.address=$('#lanWebBindAddress').value;
    const status=await api.lanWebSetSettings(options);
    renderLanWebStatus(status);
    if(window.DKDSTauriLanWebHost&&status?.error){setStatus(status.error);return;}
    await loadLanWebSettings();
  }catch(error){setStatus(`局域网网页版启动失败：${error?.message||error}`);}
};
$('#lanWebEnabled').onchange=()=>{};
const stepLanWebPort=delta=>{
  const input=$('#lanWebPort');if(!input)return;
  const min=Number(input.min)||1024,max=Number(input.max)||65535,current=Number(input.value);
  const next=Math.max(min,Math.min(max,(Number.isFinite(current)?current:45910)+Number(delta||0)));
  input.value=String(next);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));input.focus();
};
$('#lanWebPortUp').onclick=()=>stepLanWebPort(1);
$('#lanWebPortDown').onclick=()=>stepLanWebPort(-1);
$('#lanWebNoKey').onchange=()=>{
  const pendingNoKey=$('#lanWebNoKey').checked;
  $('#lanWebNewKeyBtn').disabled=pendingNoKey||!state.lanWebStatusState?.running;
  $('#lanWebKeyHint').textContent=pendingNoKey
    ? '应用设置后将关闭 Key；局域网设备可直接访问。'
    : '应用设置后启用 4 位 Key；二维码可自动携带 Key 完成配对。';
};
$('#lanWebStopBtn').onclick=async()=>{
  if(!lanWebApi()?.lanWebStop)return;
  const status=await lanWebApi().lanWebStop();
  $('#lanWebEnabled').checked=false;
  renderLanWebStatus(status);
};
$('#lanWebOpenBtn').onclick=async(event)=>{
  const api=lanWebApi();
  if(!api?.lanWebOpen)return;
  try{
    if(window.DKDSTauriLanWebHost){
      const status=await api.lanWebOpen(event);
      if(status)renderLanWebStatus(status);
    }else if(!tauriPreview){
      await api.lanWebOpen();
      renderLanWebStatus(await api.lanWebGetStatus());
    }
  }catch(error){setStatus(error?.message||String(error));}
};
const startPrivateBtn=$('#lanWebStartPrivateBtn');
if(startPrivateBtn)startPrivateBtn.onclick=async event=>{
  startPrivateBtn.disabled=true;
  try{
    const login=$('#lanWebPrivateLogin')?.value.trim()||'';
    const result=await lanWebApi()?.lanWebStartPrivate?.(event,{port:Number($('#lanWebPort').value),login});
    if(result)renderLanWebStatus(result);
  }catch(error){setStatus(error?.message||String(error));}
  finally{startPrivateBtn.disabled=false;}
};
const shareCurrentBtn=$('#lanWebShareCurrentBtn'),stopCurrentBtn=$('#lanWebStopCurrentBtn');
if(shareCurrentBtn)shareCurrentBtn.onclick=async event=>{
  shareCurrentBtn.disabled=true;
  try{const status=await lanWebApi()?.lanWebShareCurrent?.(event);
    if(status){renderLanWebStatus(status);if(status.privateProjectLinkCopied)setStatus('私有项目链接已复制，请在已配对的电脑上打开。');}}
  catch(error){setStatus(error?.message||String(error));}
  finally{shareCurrentBtn.disabled=false;}
};
const sharePublicTablesBtn=$('#lanWebSharePublicTablesBtn');
if(sharePublicTablesBtn)sharePublicTablesBtn.onclick=async event=>{
  sharePublicTablesBtn.disabled=true;
  try{const status=await lanWebApi()?.lanWebSharePublicTables?.(event);
    if(status){renderLanWebStatus(status);if(status.privateProjectLinkCopied)setStatus('私有项目链接已复制，请在已配对的电脑上打开。');}}
  catch(error){setStatus(error?.message||String(error));}
  finally{sharePublicTablesBtn.disabled=false;}
};
if(stopCurrentBtn)stopCurrentBtn.onclick=async()=>{
  try{const status=await lanWebApi()?.lanWebStopCurrent?.();if(status)renderLanWebStatus(status);}
  catch(error){setStatus(error?.message||String(error));}
};
$('#lanWebNewKeyBtn').onclick=async()=>{
  if(!lanWebApi()?.lanWebRegenerateKey)return;
  renderLanWebStatus(await lanWebApi().lanWebRegenerateKey());
};
$('#lanWebCopyBaseUrlBtn').onclick=()=>{
  const url=normalizeLanWebBaseUrl(state.lanWebSelectedBaseUrl);
  if(url)copyTextToClipboard(url,'网页版局域网地址');
};
$('#lanWebCopyShareLinkBtn').onclick=()=>{
  const url=lanWebShareUrl();
  if(url)copyTextToClipboard(url,'网页版扫码链接');
};
$('#lanWebRefreshQrBtn').onclick=()=>{
  void renderLanWebQr(state.lanWebStatusState);
};

async function checkUiHotUpdate(){
  if(tauriPreview&&!tauriUiHotEnabled)return {status:'unsupported'};
  const label=$('#uiHotStatus');if(label)label.textContent='正在检查界面更新…';
  try{
    const info=(tauriPreview?await tauriUiHotHost.check():await window.electronAPI?.uiHotCheck?.())||{status:'unsupported'};
    if(info.status==='updated'){
      const applied=await window.DKDSUIHot?.refresh?.();
      if(tauriPreview&&!applied)throw new Error('已校验的界面样式未能应用');
    }
    const names={updated:'界面热更新已应用，无需重启',current:'当前已是最新界面',error:'更新失败',unsupported:'当前平台不支持此更新'};
    const identity=info.appVersion&&info.buildId?' · V'+info.appVersion+' '+info.buildId:(info.version?' · V'+info.version:'');
    if(label)label.textContent=(names[info.status]||info.status)+identity+(info.error?'：'+info.error:'');
    return info;
  }catch(error){if(label)label.textContent='热更新失败：'+String(error.message||error).slice(0,150);return {status:'error'};}
}
async function displayOnlineUpdate(result={}){
  const raw=String(result?.status||'unsupported');
  const state=({announced:'available',verified:'ready',installing:'restarting'})[raw]||raw;
  const label={
    unsupported:'此运行环境不支持应用内替换',
    idle:'点击检查 GitHub 上的完整程序版本',
    checking:'正在检查 GitHub Releases…',
    current:'当前程序已是最新版本',
    available:'发现程序更新',
    ready:'已下载并通过校验，准备安装',
    downloading:'正在下载程序更新',
    verifying:'正在校验下载文件',
    restarting:'正在关闭旧版并安装',
    error:'检查或安装失败'
  };
  const el=$('#onlineUpdateStatus');
  if(el)el.textContent=(label[state]||state)+(result.version?' · V'+result.version:'')+
    (state==='downloading'&&result.progress!=null&&Number.isFinite(Number(result.progress))?' · '+Math.max(0,Math.min(100,Number(result.progress)))+'%':'')+
    (result.error?'：'+String(result.error).slice(0,160):'');
  const installButton=$('#onlineUpdateInstallBtn');
  installButton?.classList.toggle('hidden',!(state==='available'||state==='ready'));
  if(tauriPreview&&installButton)installButton.textContent=state==='ready'?'安装并重启':'下载并安装';
  const version=$('#appVersionBtn');
  if(version){if(state==='available'||state==='ready')version.dataset.dkdsUpdate='available';else if(state!=='downloading'&&state!=='verifying'&&state!=='checking')delete version.dataset.dkdsUpdate;}
}
async function checkOnlineUpdate(){
  if(tauriPreview&&!tauriUpdateEnabled)return {status:'unsupported'};
  await displayOnlineUpdate({status:'checking'});
  try{const info=tauriPreview?await tauriUpdateHost.check():await window.electronAPI?.onlineUpdateCheck?.()||{status:'unsupported'};await displayOnlineUpdate(info);return info;}
  catch(error){await displayOnlineUpdate({status:'error',error:String(error.message||error)});return {status:'error'};}
}
async function openUpdatePanel({check=false}={}){
  if(tauriPreview&&!tauriUpdateEnabled)return;
  const panel=$('#updatePanel');
  panel.classList.remove('hidden');
  globalThis.DKDSMaterialSurface?.apply?.(panel,'elevated');
  ensureFloatingPanelVisible(panel);
  await displayOnlineUpdate(tauriPreview?await tauriUpdateHost.status():await window.electronAPI?.onlineUpdateStatus?.()||{status:'unsupported'});
  ensureFloatingPanelVisible(panel);
  if(check){void checkOnlineUpdate();if(!tauriPreview||tauriUiHotEnabled)void checkUiHotUpdate();}
}
let startupUpdateChecked=false;
async function checkUpdatesOnStartup(){
  // One silent check per window launch. It never opens the update panel: a
  // program update only lights the dot on the version number.
  if(startupUpdateChecked)return;
  if(tauriPreview){
    if(!await enableTauriUpdateChannel())return;
    startupUpdateChecked=true;
    await Promise.allSettled([checkOnlineUpdate(),...(tauriUiHotEnabled?[checkUiHotUpdate()]:[])]);
    return;
  }
  if(!window.electronAPI?.onlineUpdateCheck)return;
  startupUpdateChecked=true;
  await Promise.allSettled([checkOnlineUpdate(),checkUiHotUpdate()]);
}
setTimeout(()=>{void checkUpdatesOnStartup();},2000);
$('#updateBtn').onclick=()=>void openUpdatePanel({check:false});
$('#appVersionBtn')?.addEventListener('click',()=>void openUpdatePanel({check:true}));
$('#onlineUpdateCheckBtn')?.addEventListener('click',()=>void checkOnlineUpdate());
$('#uiHotCheckBtn')?.addEventListener('click',()=>void checkUiHotUpdate());
$('#onlineUpdateInstallBtn')?.addEventListener('click',async(event)=>{
  if(tauriPreview){
    if(!tauriUpdateEnabled||event.isTrusted!==true)return;
    const button=$('#onlineUpdateInstallBtn'),check=$('#onlineUpdateCheckBtn');
    button.disabled=true;if(check)check.disabled=true;
    try{
      let info=await tauriUpdateHost.status();
      if(info.status!=='verified'){
        await displayOnlineUpdate({status:'downloading'});
        info=await tauriUpdateHost.download();
        await displayOnlineUpdate(info);
        if(info.status!=='verified')return;
      }
      info=await tauriUpdateHost.install();
      await displayOnlineUpdate(info);
      if(info.status==='installing'){
        // Native all-tab project close guard owns consent, not this panel.
        const deadline=Date.now()+65000;
        do{
          await new Promise(resolve=>setTimeout(resolve,500));
          info=await tauriUpdateHost.status();
          await displayOnlineUpdate(info);
        }while(info.status==='installing'&&Date.now()<deadline);
      }
    }catch(error){await displayOnlineUpdate({status:'error',error:String(error.message||error)});}
    finally{button.disabled=false;if(check)check.disabled=false;}
    return;
  }
  const saved=await saveProject();
  if(!saved&&!state.projectPath&&!window.confirm('当前项目尚未保存。仍然继续安装更新？'))return;
  const button=$('#onlineUpdateInstallBtn'),check=$('#onlineUpdateCheckBtn');button.disabled=true;if(check)check.disabled=true;
  // The install call returns only when it is done: read the download progress meanwhile.
  await displayOnlineUpdate({status:'downloading',progress:0});
  let finished=false;
  const poll=setInterval(async()=>{const info=await window.electronAPI.onlineUpdateStatus?.().catch(()=>null);if(info&&!finished)await displayOnlineUpdate(info);},400);
  try{const info=await window.electronAPI.onlineUpdateInstall();finished=true;await displayOnlineUpdate(info);}
  catch(error){finished=true;await displayOnlineUpdate({status:'error',error:String(error.message||error)});}
  finally{clearInterval(poll);button.disabled=false;if(check)check.disabled=false;}
});
$('#newProjectTabBtn').onclick=()=>createProjectTab(null,true);
const historyRowTime=row=>Number(row?.updatedAt||row?.createdAt)||0;
const normalizeEditHistory=value=>{
  const row=value&&typeof value==='object'?value:{};
  return {scope:'workspace',source:String(row.source||row.pluginId||window.DKDSPlugins?.edit?.activePlugin?.()||'workspace'),canUndo:row.canUndo===true,canRedo:row.canRedo===true,undoLabel:String(row.undoLabel||row.past?.at?.(-1)?.label||''),redoLabel:String(row.redoLabel||row.future?.at?.(-1)?.label||''),past:Array.isArray(row.past)?row.past:[],future:Array.isArray(row.future)?row.future:[]};
};
const activeEditHistorySnapshot=async()=>{
  const edit=window.DKDSPlugins?.edit;if(!edit?.activePlugin?.()||typeof edit.history!=='function')return normalizeEditHistory(null);
  try{return normalizeEditHistory(await Promise.resolve(edit.history()));}catch(err){console.warn('[DKDS edit history]',err);return normalizeEditHistory(null);}
};
const activeEditHistorySnapshotSync=()=>{
  const edit=window.DKDSPlugins?.edit;if(!edit?.activePlugin?.()||typeof edit.history!=='function')return normalizeEditHistory(null);
  try{const value=edit.history();return value&&typeof value.then==='function'?normalizeEditHistory(null):normalizeEditHistory(value);}catch{return normalizeEditHistory(null);}
};
const historyCandidate=(snapshot,direction,source)=>{
  const rows=direction==='undo'?snapshot?.past:snapshot?.future,row=Array.isArray(rows)?rows.at(-1):null;
  const allowed=direction==='undo'?snapshot?.canUndo:snapshot?.canRedo;
  return allowed&&row?{source,row,time:historyRowTime(row),label:String(row.label||direction)}:null;
};
const systemHistorySnapshotSync=()=>{
  const project=projectHistorySnapshot(),workspace=activeEditHistorySnapshotSync();
  const undoCandidates=[historyCandidate(project,'undo','project'),historyCandidate(workspace,'undo','workspace')].filter(Boolean).sort((a,b)=>b.time-a.time);
  const redoCandidates=[historyCandidate(project,'redo','project'),historyCandidate(workspace,'redo','workspace')].filter(Boolean).sort((a,b)=>b.time-a.time);
  return {version:'2.0.0',project,workspace,canUndo:undoCandidates.length>0,canRedo:redoCandidates.length>0,undoLabel:undoCandidates[0]?.label||'',redoLabel:redoCandidates[0]?.label||'',undoSource:undoCandidates[0]?.source||'',redoSource:redoCandidates[0]?.source||''};
};
const runSystemHistory=async direction=>{
  const edit=window.DKDSPlugins?.edit,project=projectHistorySnapshot(),workspace=await activeEditHistorySnapshot();
  const candidates=[historyCandidate(project,direction,'project'),historyCandidate(workspace,direction,'workspace')].filter(Boolean).sort((a,b)=>b.time-a.time);
  for(const candidate of candidates){
    try{
      if(candidate.source==='workspace'&&edit?.supports?.(direction)){
        if(typeof edit.can==='function'&&edit.can(direction)===false)continue;
        const handled=await Promise.resolve(edit.invoke(direction));if(handled!==false)return true;
      }else if(candidate.source==='project'){
        const handled=direction==='undo'?await undoProjectHistory():await redoProjectHistory();if(handled)return true;
      }
    }catch(err){console.error(`[DKDS history:${direction}:${candidate.source}]`,err);setStatus(`${direction==='undo'?'撤销':'重做'}失败：${err?.message||err}`);return false;}
  }
  if(edit?.activePlugin?.()&&edit.supports?.(direction)&&!candidates.some(row=>row.source==='workspace')){
    const handled=await Promise.resolve(edit.invoke(direction));if(handled!==false)return true;
  }
  if(!candidates.some(row=>row.source==='project')){
    const handled=direction==='undo'?await undoProjectHistory():await redoProjectHistory();if(handled)return true;
  }
  setStatus(direction==='undo'?'当前工程没有可撤销的编辑。':'当前工程没有可重做的编辑。');return false;
};
const systemUndo=()=>runSystemHistory('undo');
const systemRedo=()=>runSystemHistory('redo');
const systemDeselect=()=>{const edit=window.DKDSPlugins?.edit;if(edit?.activePlugin?.()&&edit.supports?.('deselect'))return edit.invoke('deselect');setStatus('当前工作区没有活动选择。');return false;};
$('#undoBtn').onclick=()=>void systemUndo(); $('#redoBtn').onclick=()=>void systemRedo(); $('#deselectBtn').onclick=systemDeselect;
const showProjectHistory=async()=>{
  const project=projectHistorySnapshot(),workspace=await activeEditHistorySnapshot(),snapshot=systemHistorySnapshotSync();
  const rows=[];
  const pushRows=(history,scopeLabel)=>{
    for(const row of [...(history.past||[])].reverse())rows.push({kind:'past',scopeLabel,row,time:historyRowTime(row)});
    for(const row of [...(history.future||[])])rows.push({kind:'future',scopeLabel,row,time:historyRowTime(row)});
  };
  pushRows(project,'项目');pushRows(workspace,'当前工作区');rows.sort((a,b)=>b.time-a.time);
  const detail=rows.map(item=>`${item.kind==='future'?'可重做':'已执行'} · [${item.scopeLabel}] ${item.row.label}${item.time?` · ${new Date(item.time).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'})}`:''}`).join('\n');
  const action=await window.DKDSUI?.dialogs?.show?.({
    tone:'info',title:'操作历史',subtitle:activeProjectTab()?.title||'当前项目',
    message:rows.length?`统一历史：${project.past?.length||0} 条项目操作，${workspace.past?.length||0} 条当前工作区操作。撤销/重做按真实操作时间排序。`:'当前项目还没有可回退的操作。',
    detail,detailOpen:true,detailLabel:'历史记录',
    meta:[{label:'下一步撤销',value:snapshot.undoLabel||'—'},{label:'下一步重做',value:snapshot.redoLabel||'—'}],
    actions:[{id:'close',label:'关闭'},{id:'redo',label:'重做',kind:'secondary'},{id:'undo',label:'撤销',kind:'primary'}],
    defaultAction:snapshot.canUndo?'undo':'close'
  });
  if(action==='undo')await systemUndo();else if(action==='redo')await systemRedo();
};
$('#projectHistoryBtn').onclick=()=>void showProjectHistory();

document.querySelectorAll('.analysis-page-close').forEach(b=>b.onclick=()=>closeAnalysisPage(b.dataset.analysisTarget));



window.addEventListener('keydown',e=>{
  if(isTypingTarget(e.target))return;
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();saveProject();return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='o'){e.preventDefault();openImportWorkbench();return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='n'){e.preventDefault();createProjectTab(null,true);return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();if(e.shiftKey)void systemRedo();else void systemUndo();return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='y'){e.preventDefault();void systemRedo();return;}
  if(e.key==='Escape'){
    e.preventDefault();
    if(!$('#importPanel').classList.contains('hidden')){
      closeImportWorkbench();
      return;
    }
    systemDeselect();return;
  }
  if(e.key==='r'||e.key==='R'){e.preventDefault();resetMainView();return;}
});

window.addEventListener('resize',()=>{
  syncAnalysisPageViewport();
  scheduleMainPlotRelayout();
  window.DKDSPlugins?.events?.emit?.('layout:resize',{reason:'window'});
});

if(window.ResizeObserver){
  const mainObserver=new ResizeObserver(()=>scheduleMainPlotRelayout());
  for(const target of [$('#mainPlotWrap'),$('.main-area'),$('.workspace'),$('#mainWorkspace')])if(target)mainObserver.observe(target);
}

module.exports=Object.freeze({configure, makeFloating, dataCenterSystemBtn, historyRowTime, normalizeEditHistory, activeEditHistorySnapshot, activeEditHistorySnapshotSync, historyCandidate, systemHistorySnapshotSync, runSystemHistory, systemUndo, systemRedo, systemDeselect, showProjectHistory});
