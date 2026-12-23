'use strict';
const {$, state}=require('./context');
const {initializeLanWebUi, setStatus}=require('./foundation');
const {blankProjectTab, mountProjectTab, renderProjectTabs, switchProjectTab, prepareApplicationClose}=require('./project-tabs-history');
const {openImportWorkbench}=require('./import-workbench');
const {applySuperWorkspace, bindSuperWorkspaceControls, renderAll, syncAnalysisPageViewport, updateMainModeButtons}=require('./workspace-super-shell');
const {saveProject}=require('./project-persistence');
const {applyActivityProjectSnapshot, configureAutomationTests, initializePluginArchitecture, prewarmDedicatedPluginWindows}=require('./dedicated-plugin-windows');
const {initializeWindowChrome}=require('./window-chrome');
async function startApplication(){
  // Collect only a small, per-startup vector for the existing native readiness
  // IPC. The native diagnostic opt-in alone controls writing the measurements.
  const chrome=window.DKDSTauriMainWindowChrome;
  const timings=chrome?Array(13).fill(null):null;
  const mark=timings?(stage)=>{timings[stage]=Math.round(performance.now());}:undefined;
  mark?.(0); // JS application entry, not the start of document loading.
  const mainCandidate=await require('./main-hot-update-entry').begin();
  if(mainCandidate?.preview)return;
  if(!mainCandidate)void initializeWindowChrome();
  const visualClosure=!mainCandidate&&new URLSearchParams(window.location.search).get('dkdsAutomation')==='visual-closure';
  if(visualClosure)await window.DKDSOptionalRuntime?.ensureAutomationRuntime?.();
  const automationButton=$('#automationTestBtn');
  automationButton?.addEventListener('click',async event=>{
    if(window.DKDSAutomationTests)return;
    event.preventDefault();event.stopImmediatePropagation();
    const runtime=await window.DKDSOptionalRuntime?.ensureAutomationRuntime?.();
    configureAutomationTests();runtime?.open?.();
  },true);
  await initializePluginArchitecture(mark,mainCandidate);
  const interfaceButton=$('#interfaceIndexBtn'),interfaceHost=window.DKDSUI?.host;
  if(interfaceButton&&interfaceHost?.interfaceIndex&&['desktop','web'].includes(globalThis.__DKDS_HOST_KIND__)){
    interfaceButton.classList.remove('hidden');
    interfaceButton.addEventListener('click',async()=>{
      const appearance=await interfaceHost.interfaceAppearance?.ready;
      interfaceHost.interfaceIndex.open();
      if(appearance?.error)setStatus('无法同步显示设置，请重新打开软件。');
    });
  }
  bindSuperWorkspaceControls();
  applySuperWorkspace(window.DKDSPlugins?.workspace?.super?.());
  syncAnalysisPageViewport();
  // Start with exactly one isolated project after plugin slices are ready.
  if(mainCandidate){if(!mainCandidate.restore())throw Error('Main hot-update staged project restore failed.');}
  else{const initialTab=blankProjectTab('项目 1');state.projectTabs.push(initialTab);state.activeProjectTabId=initialTab.id;mountProjectTab(initialTab);}
  mark?.(9);
  renderProjectTabs();
  updateMainModeButtons();
  mark?.(10);
  renderAll();
  mark?.(11);
  function finishNormalStartup(){
    if(mainCandidate)void initializeWindowChrome();
  window.electronAPI?.onOwnerProjectSaveRequest?.(payload=>{applyActivityProjectSnapshot(payload);saveProject();});
  window.electronAPI?.onOwnerImportWorkbenchRequest?.(payload=>{
    const tabId=String(payload?.projectTabId||'');
    if(tabId&&tabId!==state.activeProjectTabId&&state.projectTabs.some(tab=>tab.id===tabId))switchProjectTab(tabId);
    openImportWorkbench(payload?.options&&typeof payload.options==='object'?payload.options:{});
  });
  window.electronAPI?.onActivityProjectSnapshot?.(applyActivityProjectSnapshot);
  window.electronAPI?.onActivityWindowFailed?.(payload=>{
    const activity=String(payload?.activityId||'插件工作区');
    const error=String(payload?.error||'独立窗口启动失败。').split('\n')[0];
    setStatus(`工作区 ${activity} 打开失败：${error}`);
    console.error('[DKDS activity-window startup]',payload);
  });
  initializeLanWebUi();
  window.electronAPI?.onPluginLanUpdate?.(info=>{
    setStatus(`插件 ${info?.name||info?.id||''} v${info?.version||'?'} 已通过局域网接收；重启软件后启用新版本。`);
  });
  prewarmDedicatedPluginWindows();
  window.DKDSPlugins?.events?.emit?.('app:ready',{state,auxiliary:false});
  window.DKDSTauriCloseHost?.install(prepareApplicationClose);
  mark?.(12);
  void chrome?.workspaceReady?.(timings).catch(()=>{});
  }
  if(mainCandidate){mainCandidate.afterPublished(finishNormalStartup);await mainCandidate.reportReady();}
  else finishNormalStartup();
}
startApplication().catch(err=>{
  console.error('[DKDS startup]',err);
  setStatus(`启动失败：${err.message}`);
});
module.exports=Object.freeze({startApplication});
