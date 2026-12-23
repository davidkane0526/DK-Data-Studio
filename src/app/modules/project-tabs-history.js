'use strict';
const {$, state}=require('./context');
const {escapeHtml, projectBaseName, setStatus}=require('./foundation');
let deps=null;
function configure(next){deps=next;return module.exports;}
const clearMainView=(...args)=>deps.workspace.clearMainView(...args);
const refreshOpenAnalysisPage=(...args)=>deps.workspace.refreshOpenAnalysisPage(...args);
const renderAll=(...args)=>deps.workspace.renderAll(...args);
const scheduleMainPlotRelayout=(...args)=>deps.workspace.scheduleMainPlotRelayout(...args);
const makeProject=(...args)=>deps.projects.makeProject(...args);
const saveProject=(...args)=>deps.projects.saveProject(...args);
const prewarmDedicatedPluginWindows=(...args)=>deps.windows.prewarmDedicatedPluginWindows(...args);

function blankProjectTab(title=null){
  const n=++state.projectTabSeq;
  return {
    id:`project-tab-${Date.now()}-${n}-${Math.random().toString(36).slice(2,7)}`,
    projectId:window.DKDSRecovery?.newProjectId?.(),
    title:title||`项目 ${n}`,
    artifactStore:window.DKDSData.createStore(),
    importDraft:{files:[],activePath:null,loading:false,fileDialogOpen:false,targets:null,selectionAnchorPath:null,columnFieldFilter:''},
    pluginState:{},
    projectPath:null,
    mainView:{xDomain:null,yDomain:null,mode:'select'},
    history:window.DKDSProjectHistory?.create?.({limit:80})||null,
    dirty:false,
    lastSavedFingerprint:null,
    autosavedAt:0
  };
}

function activeProjectTab(){
  return state.projectTabs.find(t=>t.id===state.activeProjectTabId)||null;
}

// Private native hot-update owner discovery: only the actually mounted tab.
// No project metadata/data, storage read, mount, synchronization or mutation.
function readMainHotUpdateScope(){
  const tabs=state.projectTabs,id=state.activeProjectTabId;
  if(!Array.isArray(tabs)||typeof id!=='string'||!id)return null;
  const found=tabs.filter(tab=>tab?.id===id);if(found.length!==1)return null;
  const tab=found[0],projectId=tab.projectId;
  if(typeof projectId!=='string'||!projectId||!tab.artifactStore||state.artifactStore!==tab.artifactStore||tabs.filter(row=>row?.projectId===projectId).length!==1)return null;
  return Object.freeze({projectId,tabId:id});
}

// Restore only into the still-active, empty session observed before asynchronous loading.
function restoreProjectIdentity(projectId,tabId){
  const tab=activeProjectTab();
  if(!tab||!tabId||tab.id!==tabId||!window.DKDSRecovery?.validProjectId?.(projectId))return false;
  if(state.projectPath||tab.projectPath||tab.savedProject||tab.dirty||tab.identityRestored||
     state.importDraft?.files?.length||state.artifactStore?.listMetadata?.({includeTransient:false})?.length||
     state.projectTabs.some(other=>other!==tab&&other.projectId===projectId))return false;
  tab.projectId=projectId;
  tab.identityRestored=true;
  return true;
}

// An automatic restore may change identity only in the same synchronous
// transaction that appends and restores its fully validated payload.
function withRestoredProjectIdentity(projectId,tabId,commit){
  const tab=activeProjectTab();
  if(!tab||typeof commit!=='function')return false;
  const previousId=tab.projectId,previousRestored=tab.identityRestored;
  if(!restoreProjectIdentity(projectId,tabId))return false;
  try{
    if(commit()!==true)throw Error('Recovery identity transaction did not commit');
    return true;
  }catch(error){
    tab.projectId=previousId;
    tab.identityRestored=previousRestored;
    throw error;
  }
}

function activeProjectHistory(){
  const tab=activeProjectTab();if(!tab)return null;
  if(!tab.history)tab.history=window.DKDSProjectHistory?.create?.({limit:80})||null;
  return tab.history;
}
function projectHistorySnapshot(){return activeProjectHistory()?.snapshot?.()||{canUndo:false,canRedo:false,undoLabel:'',redoLabel:'',past:[],future:[]};}
const projectDirtyTimers=new Map();
function projectFingerprint(project){
  let text='';try{text=window.DKDSProjectFormat?.serializeProject?.(project)||JSON.stringify(project||{});}catch{text=JSON.stringify(project||{});}
  let hash=2166136261;for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,16777619);}return `${text.length}:${(hash>>>0).toString(16)}`;
}
function captureProjectCheckpoint(tab,project=null,saved=!!tab?.savedProject){
  const active=tab===activeProjectTab(),store=active?state.artifactStore:tab?.artifactStore;
  if(!tab||!store?.capturePersistedData||!deps?.projects?.projectSections)return null;
  const {plugins,host}=project||deps.projects.projectSections(tab,active);
  return {data:store.capturePersistedData(saved),sections:JSON.stringify([plugins,host])};
}
function matchesProjectCheckpoint(tab,checkpoint){
  const active=tab===activeProjectTab(),store=active?state.artifactStore:tab?.artifactStore;
  if(!store?.matchesPersistedData?.(checkpoint.data))return false;
  // Plugin slices can change without any Store transaction (including in place).
  // Run their registered serializers; compare their actual state, not just a flag.
  const {plugins,host}=deps.projects.projectSections(tab,active);
  return checkpoint.sections===JSON.stringify([plugins,host]);
}
// A trusted deferred built-in can fill exactly one previously absent
// namespace after its synchronous default reset. Preserve the original data
// token, host snapshot and every existing plugin slice; no markClean/save.
function captureDeferredPluginBaseline(tab,id){
  const checkpoint=tab?.savedCheckpoint;
  if(!checkpoint||typeof id!=='string'||!id||tab!==activeProjectTab()||
    Object.hasOwn(tab.pluginState||{},id))return null;
  const current=captureProjectScope(),[plugins,host]=JSON.parse(checkpoint.sections);
  if(!current()||Object.hasOwn(plugins,id))return null;
  return defaults=>{
    if(!current()||tab.savedCheckpoint!==checkpoint)return false;
    // A default reset may synchronously capture the tab through normal
    // layout render hooks. Accept that capture only if it is this same value.
    if(Object.hasOwn(tab.pluginState||{},id)&&JSON.stringify(tab.pluginState[id])!==JSON.stringify(defaults))return false;
    const sections=JSON.stringify([{...plugins,[id]:defaults},host]);
    tab.savedCheckpoint={data:checkpoint.data,sections};
    return true;
  };
}
function markProjectClean(tab,project=null,checkpoint=null){
  if(!tab)return;
  tab.savedCheckpoint=checkpoint||captureProjectCheckpoint(tab,project);
  if(tab.savedCheckpoint){tab.dirty=!matchesProjectCheckpoint(tab,tab.savedCheckpoint);}
  else{
    const snapshot=project||(tab===activeProjectTab()?makeProject():null);
    if(snapshot)tab.lastSavedFingerprint=projectFingerprint(snapshot);
    tab.dirty=false;
  }
  tab.autosavedAt=Date.now();
}
function refreshActiveDirtyNow(tab){
  if(!tab||tab!==activeProjectTab())return false;
  const before=tab.dirty;
  if(tab.savedCheckpoint)tab.dirty=!matchesProjectCheckpoint(tab,tab.savedCheckpoint);
  else if(tab.lastSavedFingerprint===null&&!tab.dirty&&(tab.savedCheckpoint=captureProjectCheckpoint(tab)))return false;
  else{
    const fingerprint=projectFingerprint(makeProject());
    if(tab.lastSavedFingerprint===null){if(!tab.dirty)tab.lastSavedFingerprint=fingerprint;return false;}
    tab.dirty=fingerprint!==tab.lastSavedFingerprint;
  }
  return before!==tab.dirty;
}
async function refreshProjectDirty(tab=activeProjectTab()){return refreshActiveDirtyNow(tab);}
function scheduleProjectDirtyCheck(tab=activeProjectTab()){
  if(!tab)return;const old=projectDirtyTimers.get(tab.id);if(old)clearTimeout(old);
  const timer=setTimeout(()=>{projectDirtyTimers.delete(tab.id);void refreshProjectDirty(tab).then(changed=>{if(changed)renderProjectTabs();});},1800);
  projectDirtyTimers.set(tab.id,timer);
}
function notifySystemHistory(reason='change',detail={}){try{window.dispatchEvent(new CustomEvent('dkds:history-changed',{detail:{scope:'project',reason,at:Date.now(),...detail}}));}catch{}}
function recordProjectHistory(entry,tab=activeProjectTab()){
  const history=tab===activeProjectTab()?activeProjectHistory():tab?.history,ok=history?.record?.(entry)||false;
  if(ok){
    if(tab)tab.dirty=true;
    scheduleProjectDirtyCheck(tab);
    if(activeProjectTab()===tab)notifySystemHistory('record',{label:String(entry?.label||'项目修改')});
  }
  return ok;
}
function undoProjectHistory(){return workspaceOperation(undoProjectHistoryImpl);}
async function undoProjectHistoryImpl(){const history=activeProjectHistory();if(!history?.canUndo?.())return false;const label=history.snapshot?.().undoLabel||'项目修改';const ok=await history.undo();if(ok){const tab=activeProjectTab();if(tab)tab.dirty=true;scheduleProjectDirtyCheck(tab);notifySystemHistory('undo',{label});setStatus(`已撤销：${label}`);}return ok;}
function redoProjectHistory(){return workspaceOperation(redoProjectHistoryImpl);}
async function redoProjectHistoryImpl(){const history=activeProjectHistory();if(!history?.canRedo?.())return false;const label=history.snapshot?.().redoLabel||'项目修改';const ok=await history.redo();if(ok){const tab=activeProjectTab();if(tab)tab.dirty=true;scheduleProjectDirtyCheck(tab);notifySystemHistory('redo',{label});setStatus(`已重做：${label}`);}return ok;}

function clonePluginTabState(value){
  try{return structuredClone(value);}
  catch{return JSON.parse(JSON.stringify(value));}
}

function captureMainHotUpdateTabs(full=false){
  const runtime=require('./main-hot-update-workspace');
  return runtime.capture({
    readTabs:()=>state.projectTabs,readActive:()=>state.activeProjectTabId,readActivity:()=>window.DKDSPlugins?.activities?.active?.()||'',
    readRow:tab=>{
      const active=tab===activeProjectTab(),store=active?state.artifactStore:tab.artifactStore;
      if(!store)return null;
      const host={...(tab.savedProject?.host||{}),projectId:tab.projectId,...(tab.aiWorkspace?{aiWorkspace:JSON.parse(JSON.stringify(tab.aiWorkspace))}:{})};
      const draft=active?state.importDraft:tab.importDraft,history=tab.history?.snapshot?.();
      const pluginState=active?(window.DKDSPlugins?.project?.serialize?.(tab.pluginState||{},{strict:true})||tab.pluginState||{}):tab.pluginState||{};
      return {id:tab.id,projectId:tab.projectId,title:tab.title,projectPath:active?state.projectPath:tab.projectPath,dirty:tab.dirty,
        mainView:active?state.mainView:tab.mainView,pluginState,host,store,artifactRevision:store.revision?.(),
        savedProject:tab.savedProject||null,unsettledImport:!!(draft?.files?.length||draft?.loading||draft?.fileDialogOpen),
        unsettledHistory:!!(history?.canUndo||history?.canRedo||history?.past?.length||history?.future?.length)};
    },
    serializeData:store=>window.DKDSData.serializeStore(store,{includeTransient:true}),full
  });
}
let restoredMainWorkspace=null,restoredMainWorkspaceFailure=null;
function restoreMainHotUpdateTabs(snapshot,authorized){
  if(typeof authorized!=='function'||authorized()!==true)return false;
  return require('./main-hot-update-workspace').restore(snapshot,{
    makeTab:blankProjectTab,restoreStore:model=>window.DKDSData.restoreStore(model),
    fresh:()=>state.projectTabs.length===0&&authorized()===true,
    install(tabs,id,activityId){
      const tab=tabs.find(row=>row.id===id);if(!tab||activityId!==snapshot.activityId)return false;
      state.projectTabs=tabs;state.activeProjectTabId=id;state.artifactStore=tab.artifactStore;
      state.importDraft=tab.importDraft;state.projectPath=tab.projectPath;state.mainView=tab.mainView;
      // A restored tab is a real fresh mount even without mountProjectTab().
      // Change only the in-memory ownership witness; never rewrite data.
      activation={};ownerMount++;
      restoredMainWorkspace={snapshot:JSON.parse(JSON.stringify(snapshot)),rows:tabs.map(tab=>({tab,store:tab.artifactStore,localRevision:tab.artifactStore.revision?.()}))};
      return true;
    }
  });
}

function readRestoredMainHotUpdateSnapshot(preview=false){
  restoredMainWorkspaceFailure=null;
  const fail=field=>{restoredMainWorkspaceFailure=field;return null;};
  const witness=restoredMainWorkspace;if(!witness)return fail('snapshot');
  if(state.projectTabs.length!==witness.rows.length)return fail('tabCount');
  if(witness.rows.some((row,i)=>state.projectTabs[i]!==row.tab||row.tab.artifactStore!==row.store))return fail('tabIdentity');
  if(witness.rows.some(row=>row.store.revision?.()!==row.localRevision))return fail('artifactRevision');
  const actual=captureMainHotUpdateTabs(true)?.snapshot;
  if(!actual)return fail('capture');
  if(preview)actual.activityId=witness.snapshot.activityId; // requested selection; preview has no executable workspace
  for(let i=0;i<actual.tabs.length;i++)actual.tabs[i].artifactRevision=witness.snapshot.tabs[i].artifactRevision; // old logical witness, not the new store's revision
  const mismatch=require('./main-hot-update-workspace').snapshotMismatch(witness.snapshot,actual);
  return mismatch?fail(mismatch):actual;
}
function readRestoredMainHotUpdateFailure(){return restoredMainWorkspaceFailure;}
function captureActiveProjectTab(){
  const t=activeProjectTab();
  if(!t)return;
  t.artifactStore=state.artifactStore;
  t.importDraft=state.importDraft;
  t.projectPath=state.projectPath;
  // A plugin's serializer may return references to its live model. A tab
  // must retain an independent snapshot when the next tab restores that model.
  t.pluginState=clonePluginTabState(window.DKDSPlugins?.project?.serialize?.(t.pluginState||{})||t.pluginState||{});
  t.mainView={...state.mainView,
    xDomain:state.mainView.xDomain?state.mainView.xDomain.slice():null,
    yDomain:state.mainView.yDomain?state.mainView.yDomain.slice():null};
  if(state.projectPath)t.title=projectBaseName(state.projectPath);
  scheduleProjectDirtyCheck(t);
}

// The same project and tab can be mounted again before an older Promise
// resolves. A mount token, unlike a tab ID, never becomes current twice.
let activation={};
let ownerMount=0;
const {createOwnerProjection}=require('./lan-owner-projection');
function captureProjectScope(){
  const token=activation,tab=activeProjectTab(),id=tab?.projectId,store=state.artifactStore;
  return ()=>!!tab&&!!store&&activation===token&&activeProjectTab()===tab&&tab.projectId===id&&
    state.artifactStore===store&&tab.artifactStore===store;
}
// The opted-in native host reads only scope identity; no data, credentials,
// plugin settings or write operation is installed on the browser global.
// A native document-created marker turns on only this fixed, read-only
// mount witness. It is not an IPC authorization, sharing scope or data handle.
if(window===window.top&&window.location?.href==='http://tauri.localhost/src/index.html'&&window.__DKDSStandardPresentationMount===true){
  Object.defineProperty(window,'__DKDSReadStandardPresentationMount',{value:()=>{
    const tab=activeProjectTab(),current=captureProjectScope();
    return tab&&current()?{projectId:tab.projectId,tabId:tab.id,mount:ownerMount}:null;
  }});
}
// Native ownership can be delivered after a staged main document normalizes
// its URL. Only the exact base route may install the fixed read-only bridge;
// dual-query candidate/preview documents never consume the native key.
let nativeOwnerScopeEnabled=false,nativeOwnerIntakeEnabled=false;
const nativeOwnerBase=()=>window===window.top&&window.location?.href==='http://tauri.localhost/src/index.html?dkdsNativeOwner=1';
function enableNativeOwnerProjection(){
  if(!nativeOwnerBase()||state.mainHotUpdateStaged)return false;
  if(!nativeOwnerScopeEnabled){
    if(Object.hasOwn(window,'__DKDSNativeProjectScope'))return false;
    Object.defineProperty(window,'__DKDSNativeProjectScope',{value:()=>{
      if(!nativeOwnerBase()||state.mainHotUpdateStaged)return null;
      const tab=activeProjectTab(),current=captureProjectScope();
      return tab&&current()?{projectId:tab.projectId,tabId:tab.id,mount:ownerMount}:null;
    }});
    nativeOwnerScopeEnabled=true;
  }
  if(nativeOwnerIntakeEnabled)return true;
  if(Object.hasOwn(window,'__DKDSNativeIntakeRead'))return false;
  let intakeKey;try{intakeKey=window.__DKDSConsumeNativeIntake?.();}catch{return false;}
  if(typeof intakeKey!=='string'||!/^[a-f0-9]{48}$/.test(intakeKey))return false;
  // Fixed read commands, no app mutations, no native authorization token.
  // This closure guard is not isolation from arbitrary main-world scripts.
  Object.defineProperty(window,'__DKDSNativeIntakeRead',{value:(key,request)=>{
    if(!nativeOwnerBase()||state.mainHotUpdateStaged||key!==intakeKey||!request||typeof request!=='object')return null;
    const scope=window.__DKDSNativeProjectScope(),expected=request.scope;
    if(!scope||scope.projectId!==expected?.projectId||scope.tabId!==expected?.tabId||scope.mount!==expected?.mount)return null;
    const owner=captureLanOwnerProjection();
    if(request.kind==='catalog')return owner?.catalog()??null;
    if(request.kind==='range')return owner?.range(request.range)??null;
    if(request.kind==='header')return owner?.tableHeader(request.artifactId)??null;
    if(request.kind==='project-index')return owner?.committedIndexPage(request.cursor)??null;
    if(request.kind==='project-workflows')return owner?.workflowIndex(request.cursor)??null;
    if(request.kind==='project-header')return owner?.publicTableHeader(request.artifactId)??null;
    if(request.kind==='project-range')return owner?.publicTableRange(request.range)??null;
    return null;
  }});
  nativeOwnerIntakeEnabled=true;return true;
}
enableNativeOwnerProjection();
// Future native caller only. There is no global registration or share
// activation. The captured closure denies calls across actual store remount.
function captureLanOwnerProjection(){
  const {protocol,hostname,pathname}=window.location;
  if(window!==window.top||pathname!=='/src/index.html'||
    !((protocol==='tauri:'&&hostname==='localhost')||(['http:','https:'].includes(protocol)&&hostname==='tauri.localhost')))return null;
  const tab=activeProjectTab(),store=state.artifactStore,current=captureProjectScope();
  if(!tab||!store||!current())return null;
  const readScope=()=>{const active=activeProjectTab();return {projectId:active?.projectId,tabId:active?.id,mount:ownerMount};};
  return createOwnerProjection({readScope,store,current,settings:()=>{
    const base=tab.pluginState||{};
    const plugins=window.DKDSPlugins?.project?.serialize?.(base)||base;
    return plugins['com.dkts.keithley-4200']?.settings;
  }});
}
function mountProjectTab(t){
  if(ownerMount>0&&window.location?.href==='http://tauri.localhost/src/index.html?dkdsNativeOwner=1'){
    const stop=window.DKDSTauriLanWebHost?.lanWebStopCurrent;
    if(stop)void stop().then(status=>deps.foundation.renderLanWebStatus(status)).catch(()=>{});
  }
  activation={};
  ownerMount++;
  if(!t.history)t.history=window.DKDSProjectHistory?.create?.({limit:80})||null;
  state.artifactStore=t.artifactStore||window.DKDSData.createStore();
  t.artifactStore=state.artifactStore;
  state.importDraft=t.importDraft||{files:[],activePath:null,loading:false,fileDialogOpen:false,targets:null,scope:null,selectionAnchorPath:null,columnFieldFilter:''};
  if(!Object.prototype.hasOwnProperty.call(state.importDraft,'targets'))state.importDraft.targets=null;
  if(!Object.prototype.hasOwnProperty.call(state.importDraft,'selectionAnchorPath'))state.importDraft.selectionAnchorPath=null;
  if(typeof state.importDraft.columnFieldFilter!=='string')state.importDraft.columnFieldFilter='';
  delete state.importDraft.columnTagFilter;
  state.importDraft.scope=null;
  t.importDraft=state.importDraft;
  state.projectPath=t.projectPath||null;
  state.mainView={
    xDomain:t.mainView?.xDomain?t.mainView.xDomain.slice():null,
    yDomain:t.mainView?.yDomain?t.mainView.yDomain.slice():null,
    mode:t.mainView?.mode||'select'
  };
  if(window.DKDSPlugins?.project?.restore)window.DKDSPlugins.project.restore(clonePluginTabState(t.pluginState||{}));
  if(!t.savedCheckpoint&&t.lastSavedFingerprint===null&&!t.dirty)t.savedCheckpoint=captureProjectCheckpoint(t);
  if(!t.savedCheckpoint)setTimeout(()=>{if(t===activeProjectTab()&&t.lastSavedFingerprint===null&&!t.dirty){try{t.lastSavedFingerprint=projectFingerprint(makeProject());}catch{}}},0);
}

function createProjectTab(title=null,activate=true){if(state.mainHotUpdateHeld||state.mainHotUpdateStaged)return null;
  captureActiveProjectTab();void refreshProjectDirty(activeProjectTab());
  const t=blankProjectTab(title);
  state.projectTabs.push(t);
  if(activate){
    state.activeProjectTabId=t.id;
    mountProjectTab(t);
    clearMainView(false);
    renderAll();
  }
  renderProjectTabs();
  if(activate)setTimeout(()=>prewarmDedicatedPluginWindows(),0);
  return t;
}

function switchProjectTab(id){if(state.mainHotUpdateHeld||state.mainHotUpdateStaged)return false;
  if(id===state.activeProjectTabId)return;
  captureActiveProjectTab();void refreshProjectDirty(activeProjectTab());
  const t=state.projectTabs.find(q=>q.id===id);
  if(!t)return;
  state.activeProjectTabId=id;
  mountProjectTab(t);
  renderProjectTabs();
  renderAll();
  scheduleMainPlotRelayout();
  refreshOpenAnalysisPage();
  setStatus(`已切换到独立项目：${t.title}`);
  setTimeout(()=>prewarmDedicatedPluginWindows(),0);
}

// Native window exit is different from deleting individual project tabs.
// Read persisted checkpoints, not the debounced/visible dirty badge. Capture
// all open tabs and keep a final recheck for edits made during any prompt.
async function prepareApplicationClose(signal){if(state.mainHotUpdateHeld||state.mainHotUpdateStaged)return null;
  const scope=captureProjectScope(),tabs=state.projectTabs.slice();
  const native=window.DKDSTauriActivityHost;
  if(native?.hasSessions?.()){setStatus('请先关闭独立窗口，让改动同步回主工程。');return null;}
  if(signal.aborted||!tabs.length||!scope())return null;
  const currentPath=tab=>tab===activeProjectTab()?state.projectPath:tab.projectPath;
  const rows=tabs.map(tab=>({
    tab,id:tab.id,projectId:tab.projectId,path:currentPath(tab),store:tab.artifactStore,
    savedCheckpoint:tab.savedCheckpoint,checkpoint:captureProjectCheckpoint(tab,null,false),
  }));
  if(rows.some(row=>!row.checkpoint))return null;
  const stillCurrent=()=>!native?.hasSessions?.()&&!signal.aborted&&scope()&&state.projectTabs.length===rows.length&&rows.every((row,i)=>{
    const {tab,id,projectId,path,store,savedCheckpoint,checkpoint}=row;
    return state.projectTabs[i]===tab&&tab.id===id&&tab.projectId===projectId&&
      currentPath(tab)===path&&tab.artifactStore===store&&tab.savedCheckpoint===savedCheckpoint&&
      matchesProjectCheckpoint(tab,checkpoint);
  });
  const dirty=rows.filter(({tab,savedCheckpoint})=>!savedCheckpoint||!matchesProjectCheckpoint(tab,savedCheckpoint));
  if(dirty.length){
    const dialogs=window.DKDSUI?.dialogs;
    if(typeof dialogs?.show!=='function')return null;
    const action=await dialogs.show({tone:'warning',title:'退出 DK Data Studio？',
      message:`有 ${dirty.length} 个项目有未保存的修改。选择取消后可以继续保存。`,
      meta:dirty.slice(0,4).map(({tab},i)=>({label:`项目 ${i+1}`,value:String(tab.title||'未命名项目').slice(0,120)})),
      actions:[{id:'cancel',label:'取消',kind:'secondary',autofocus:true},{id:'discard',label:'不保存退出',kind:'danger'}],
      defaultAction:'cancel',cancelAction:'cancel',signal});
    if(action!=='discard')return null;
  }
  if(!stillCurrent())return null;

  // Use the existing Core/plugin quit protocol. A registered veto, rejected
  // wait, or pending check cannot authorize closing the native window.
  const checks=[];
  let dispatching=true;
  const event=new CustomEvent('dkds:prepare-to-close',{cancelable:true,detail:{
    signal,
    waitUntil(value){if(dispatching)checks.push(Promise.resolve(value));}
  }});
  let permitted;
  try{permitted=window.dispatchEvent(event);}finally{dispatching=false;}
  const results=await Promise.all(checks);
  return permitted&&results.every(value=>value===true)&&stillCurrent()?stillCurrent:null;
}

async function workspaceOperation(fn){if(state.mainHotUpdateHeld||state.mainHotUpdateStaged)return false;state.mainHotWorkspaceOperations=(state.mainHotWorkspaceOperations||0)+1;try{return await fn();}finally{state.mainHotWorkspaceOperations--;}}
function closeProjectTab(id){return workspaceOperation(()=>closeProjectTabImpl(id));}
async function closeProjectTabImpl(id){
  let t=state.projectTabs.find(q=>q.id===id);if(!t)return false;
  const canClose=()=>{
    if(!window.DKDSTauriActivityHost?.hasTab?.(id))return true;
    setStatus('请先关闭此工程的独立窗口，让改动同步。');return false;
  };
  if(!canClose())return false;
  if(t===activeProjectTab()){captureActiveProjectTab();refreshActiveDirtyNow(t);}
  const pendingBeforePrompt=projectDirtyTimers.get(t.id);if(pendingBeforePrompt){clearTimeout(pendingBeforePrompt);projectDirtyTimers.delete(t.id);}
  const hasContent=!!((t.artifactStore?.size?.()||0)||t.dirty||t.projectPath);
  let action='delete';
  if(window.DKDSUI?.dialogs?.show){
    const actions=t.dirty
      ?[{id:'cancel',label:'取消'},{id:'discard',label:'不保存删除',kind:'danger'},{id:'save',label:'保存后删除',kind:'primary',autofocus:true}]
      :[{id:'cancel',label:'取消'},{id:'delete',label:'删除标签',kind:'danger',autofocus:true}];
    action=await window.DKDSUI.dialogs.show({tone:t.dirty?'warning':'info',title:'删除项目标签？',subtitle:t.title,message:t.dirty?'当前项目还有未保存修改。建议先保存，再删除项目标签。':hasContent?'项目已保存或没有检测到未保存修改。删除标签不会删除磁盘上的工程文件。':'当前项目为空。确认删除此标签？',actions,defaultAction:t.dirty?'save':'delete',cancelAction:'cancel'});
  }else if(!window.confirm(`删除“${t.title}”项目标签？${t.dirty?' 当前有未保存修改。':''}`))action='cancel';
  if(action==='cancel'||action==='dismiss'||!state.projectTabs.includes(t)||!canClose()){scheduleProjectDirtyCheck(t);return false;}
  if(action==='save'){
    if(t.id!==state.activeProjectTabId)switchProjectTab(t.id);
    const saved=await saveProject({mode:t.projectPath?'current':undefined});if(!saved)return false;
    // A completed write is not permission to close another tab or discard
    // edits made after the bytes were captured.
    if(activeProjectTab()!==t||!state.projectTabs.includes(t))return false;
    refreshActiveDirtyNow(t);
    if(t.dirty)return false;
  }
  if(!canClose())return false;
  const pending=projectDirtyTimers.get(t.id);if(pending){clearTimeout(pending);projectDirtyTimers.delete(t.id);}
  window.electronAPI?.disposeProjectActivityWindows?.(id);
  // Plugins drop what they keep for a project closed without saving (local recovery copies).
  const announceClosed=()=>window.dispatchEvent(new CustomEvent('dkds:project-closed',{detail:{id,title:t.title,saved:action==='save'}}));
  if(state.projectTabs.length===1){
    const fresh=blankProjectTab('项目 1');fresh.id=t.id;state.projectTabs=[fresh];state.activeProjectTabId=fresh.id;mountProjectTab(fresh);renderProjectTabs();renderAll();announceClosed();return true;
  }
  for(const item of t.importDraft?.files||[])if(item.directoryLazy)void window.DKDSIO?.releaseSelectedDataFile(item.path).catch(()=>{});
  const idx=state.projectTabs.findIndex(q=>q.id===id),wasActive=id===state.activeProjectTabId;state.projectTabs.splice(idx,1);
  if(wasActive){const next=state.projectTabs[Math.max(0,idx-1)]||state.projectTabs[0];state.activeProjectTabId=next.id;mountProjectTab(next);renderAll();scheduleMainPlotRelayout();}
  renderProjectTabs();announceClosed();return true;
}

function renderProjectTabs(){
  const host=$('#projectTabs');
  if(!host)return;
  captureActiveProjectTab();
  host.innerHTML='';
  for(const t of state.projectTabs){
    const selected=t.id===state.activeProjectTabId;
    const el=document.createElement('div');
    el.className=`project-tab${selected?' selected':''}`;
    el.dataset.tabId=t.id;
    const titleId='project-tab-name-'+host.childElementCount,closeId=titleId+'-close';
    el.setAttribute('role','tab');el.setAttribute('aria-labelledby',titleId);
    el.setAttribute('aria-selected',selected?'true':'false');
    el.tabIndex=selected?0:-1;
    el.title=t.projectPath||t.title;
    el.innerHTML=`<span id="${titleId}" class="project-tab-title">${escapeHtml(t.title)}</span><button id="${closeId}" class="project-tab-close quiet" title="关闭项目" aria-label="关闭项目" aria-labelledby="${closeId} ${titleId}">×</button>`;
    el.onclick=e=>{
      if(e.target.closest('.project-tab-close'))return;
      switchProjectTab(t.id);
    };
    el.querySelector('.project-tab-close').onclick=e=>{
      e.stopPropagation();
      closeProjectTab(t.id);
    };
    host.appendChild(el);
  }
  const active=activeProjectTab();
  const persistent=$('#statusBarPersistent'),separator=$('#statusBarPersistentSeparator');
  const projectLabel=active?.title?`项目：${active.title}`:'';
  if(persistent)persistent.textContent=projectLabel;
  if(separator)separator.classList.toggle('hidden',!projectLabel);
  window.dispatchEvent(new CustomEvent('dkds:project-changed',{detail:{id:active?.id||'',title:active?.title||''}}));
}

module.exports=Object.freeze({configure, blankProjectTab, activeProjectTab, readMainHotUpdateScope, restoreProjectIdentity, withRestoredProjectIdentity, activeProjectHistory, projectHistorySnapshot, projectFingerprint, captureProjectCheckpoint, captureMainHotUpdateTabs, restoreMainHotUpdateTabs, readRestoredMainHotUpdateSnapshot, readRestoredMainHotUpdateFailure, captureDeferredPluginBaseline, markProjectClean, refreshProjectDirty, scheduleProjectDirtyCheck, notifySystemHistory, recordProjectHistory, undoProjectHistory, redoProjectHistory, captureActiveProjectTab, captureProjectScope, enableNativeOwnerProjection, captureLanOwnerProjection, mountProjectTab, createProjectTab, switchProjectTab, prepareApplicationClose, closeProjectTab, renderProjectTabs, projectDirtyTimers});
