'use strict';
const {$, state}=require('./context');
const {diffArtifactRows, projectBaseName, pushArtifactDeltaToActivityWindows, setStatus, snapshotArtifactRows}=require('./foundation');
let deps=null;
const projectHost=()=>window.DKDSTauriProjectHost||window.electronAPI;
function configure(next){deps=next;return module.exports;}
const activeProjectHistory=(...args)=>deps.projectTabs.activeProjectHistory(...args);
const activeProjectTab=(...args)=>deps.projectTabs.activeProjectTab(...args);
const blankProjectTab=(...args)=>deps.projectTabs.blankProjectTab(...args);
const captureActiveProjectTab=(...args)=>deps.projectTabs.captureActiveProjectTab(...args);
const markProjectClean=(...args)=>deps.projectTabs.markProjectClean(...args);
const mountProjectTab=(...args)=>deps.projectTabs.mountProjectTab(...args);
const renderProjectTabs=(...args)=>deps.projectTabs.renderProjectTabs(...args);
const base64ImportBytes=(...args)=>deps.imports.base64ImportBytes(...args);
const clearMainView=(...args)=>deps.workspace.clearMainView(...args);
const renderAll=(...args)=>deps.workspace.renderAll(...args);
const scheduleMainPlotRelayout=(...args)=>deps.workspace.scheduleMainPlotRelayout(...args);

function comparableProjectData(value, provenance=false){
  if(Array.isArray(value))return value.map(row=>comparableProjectData(row,provenance));
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().filter(key=>!['createdAt','updatedAt'].includes(key)&&!(provenance&&['id','timestamp'].includes(key))).map(key=>[key,comparableProjectData(value[key],key==='provenance')]));
  return value;
}
function preserveSavedMetadata(dataModel, saved){
  if(!saved?.dataModel)return dataModel;
  const previous=new Map((saved.dataModel.artifacts||[]).map(row=>[row.id,row]));
  return {...dataModel,artifacts:(dataModel.artifacts||[]).map(row=>{
    const old=previous.get(row.id);
    return old&&JSON.stringify(comparableProjectData(old))===JSON.stringify(comparableProjectData(row))?JSON.parse(JSON.stringify(old)):row;
  })};
}
// The dirty checker reads only the actual project slices, never instrument data.
function projectSections(tab=activeProjectTab(),active=tab===activeProjectTab()){
  const base=tab?.pluginState||{};
  return {plugins:active?(window.DKDSPlugins?.project?.serialize?.(base)||base):base,
    host:{...(tab?.savedProject?.host||{}),...(tab?.projectId?{projectId:tab.projectId}:{}),
      ...(tab?.aiWorkspace?{aiWorkspace:JSON.parse(JSON.stringify(tab.aiWorkspace))}:{})}};
}
function makeProject(tab=activeProjectTab()){
  const store=tab===activeProjectTab()?state.artifactStore:tab?.artifactStore;
  const dataModel=preserveSavedMetadata(window.DKDSData.serializeStore(store,{includeTransient:false}),tab?.savedProject);
  const unchanged=tab?.savedProject&&JSON.stringify(comparableProjectData(dataModel))===JSON.stringify(comparableProjectData(tab.savedProject.dataModel));
  // Capture the exact plugin/AI bytes before a native chooser can yield.
  const sections=JSON.parse(JSON.stringify(projectSections(tab)));
  return {
    format:'dk-data-studio-project',
    schemaVersion:3,
    version:unchanged?tab.savedProject.version:'3.72.87',
    dataModel:dataModel,
    plugins:sections.plugins,
    host:{...sections.host}
  };
}

let projectSaveChoicePromise=null,projectSaveChoiceTab=null;
function chooseProjectSaveMode(tab=activeProjectTab()){
  if(projectSaveChoicePromise)return projectSaveChoiceTab===tab?projectSaveChoicePromise:Promise.resolve(null);
  const dialog=$('#projectSaveChoiceDialog');
  if(!dialog)return Promise.resolve('current');
  const currentBtn=$('#projectSaveCurrentBtn');
  const saveAsBtn=$('#projectSaveAsBtn');
  const cancelBtn=$('#projectSaveCancelBtn');
  const closeBtn=$('#projectSaveCloseBtn');
  const hint=$('#projectSaveChoiceHint');
  const projectName=$('#projectSaveChoiceProjectName');
  const path=tab===activeProjectTab()?state.projectPath:tab?.projectPath;
  const currentName=path?projectBaseName(path):'';
  if(projectName){projectName.textContent=currentName||'未命名项目';projectName.title=currentName||'尚未保存到项目文件';}
  if(projectHost()?.isWebClient){
    hint.textContent=currentName
      ? `当前工程：${currentName}。网页版工程内容与桌面版一致；浏览器允许原位写入时会直接覆盖，否则保存当前会下载同名工程文件。`
      : '网页版工程内容与桌面版一致；首次保存会选择文件位置，普通 HTTP 局域网页在浏览器限制下可能改为下载工程文件。';
  }else{
    hint.textContent=currentName
      ? `当前工程：${currentName}。保存当前会覆盖此文件；另存为会创建新工程文件并切换到新路径。`
      : '当前工程尚未保存过。选择“保存当前”时会先要求选择保存位置。';
  }
  dialog.classList.remove('hidden');
  projectSaveChoiceTab=tab;
  projectSaveChoicePromise=new Promise(resolve=>{
    let settled=false;
    const finish=mode=>{
      if(settled)return;settled=true;
      dialog.classList.add('hidden');
      window.removeEventListener('keydown',onKey,true);
      projectSaveChoicePromise=null;projectSaveChoiceTab=null;
      resolve(mode);
    };
    const onKey=e=>{
      if(e.key==='Escape'){e.preventDefault();finish('cancel');}
      else if(e.key==='Enter'&&!e.ctrlKey&&!e.metaKey){e.preventDefault();finish('current');}
    };
    currentBtn.onclick=()=>finish('current');
    saveAsBtn.onclick=()=>finish('saveAs');
    cancelBtn.onclick=()=>finish('cancel');
    if(closeBtn)closeBtn.onclick=()=>finish('cancel');
    dialog.onclick=e=>{if(e.target===dialog)finish('cancel');};
    window.addEventListener('keydown',onKey,true);
    requestAnimationFrame(()=>currentBtn.focus());
  });
  return projectSaveChoicePromise;
}

async function workspaceOperation(fn){if(state.mainHotUpdateHeld||state.mainHotUpdateStaged)throw Error('主工作区正在热更新。');state.mainHotWorkspaceOperations=(state.mainHotWorkspaceOperations||0)+1;try{return await fn();}finally{state.mainHotWorkspaceOperations--;}}
function saveProject(options={}){return workspaceOperation(()=>saveProjectImpl(options));}
async function saveProjectImpl(options={}){
  const tab=options.tab||activeProjectTab();
  if(!tab||!state.projectTabs.includes(tab))return null;
  // An explicit TOP-originated save must go through the visible normal chooser.
  // Never fall back to writing current when that UI is missing.
  if(options.tab&&!options.mode&&!$('#projectSaveChoiceDialog'))return null;
  const identity=tab.projectId,store=tab===activeProjectTab()?state.artifactStore:tab.artifactStore;
  const bound=()=>state.projectTabs.includes(tab)&&tab.projectId===identity&&
    (tab===activeProjectTab()?state.artifactStore:tab.artifactStore)===store;
  const mode=options.mode||await chooseProjectSaveMode(tab);
  if(!bound()||(!options.tab&&activeProjectTab()!==tab))return null;
  if(!mode||mode==='cancel')return null;
  const project=makeProject(tab),path=tab===activeProjectTab()?state.projectPath:tab.projectPath;
  // A legacy file gets its ID only on an actual write. Merely opening it or
  // saving unchanged content must not rewrite it or create a spurious revision.
  const comparable=!tab?.savedProject?.host?.projectId&&project.host.projectId?
    {...project,host:{...project.host}}:project;
  if(comparable!==project)delete comparable.host.projectId;
  if(mode==='current'&&path&&tab?.savedProject&&JSON.stringify(comparable)===JSON.stringify(tab.savedProject)){setStatus('工程内容未变化，无需写入。');return path;}
  // Pair the saved bytes with their actual data revision before a file chooser
  // or async write gives further edits (or another tab) a chance to run.
  const checkpoint=deps.projectTabs.captureProjectCheckpoint?.(tab,project,true);
  const saved=await projectHost().saveProject({
    mode,
    path,
    defaultName:path?`${projectBaseName(path)}.dkds.json`:'dk_data_project.dkds.json',
    project,
    source:options.source||`core.project.${mode}`
  });
  if(saved&&bound()){
    // A native file chooser can outlive a tab switch. Only update the tab that supplied the bytes.
    if(tab){tab.projectPath=saved;tab.title=projectBaseName(saved);tab.savedProject=JSON.parse(JSON.stringify(project));}
    if(activeProjectTab()===tab){state.projectPath=saved;captureActiveProjectTab();}
    markProjectClean(tab,project,checkpoint);
    if(activeProjectTab()===tab)deps.projectTabs.scheduleProjectDirtyCheck?.(tab);
    renderProjectTabs();
    const verb=mode==='saveAs'?'工程已另存为':'工程已保存';
    const browserDownload=projectHost()?.isWebClient&&String(saved).startsWith('web://');
    setStatus(`${verb}：${saved}${browserDownload?'（浏览器下载模式）':''}`);
    return saved;
  }
  return null;
}
function loadProjectIntoActive(pr,path){
  activeProjectHistory()?.clear?.('project-load');
  const previousArtifacts=snapshotArtifactRows();
  state.projectPath=path||null;
  state.artifactStore=window.DKDSData.restoreStore(pr.dataModel||{schema:2,artifacts:[]});
  const artifactTab=activeProjectTab();
  if(artifactTab){
    const id=pr.host?.projectId;
    if(window.DKDSRecovery?.validProjectId?.(id)&&!state.projectTabs.some(other=>other!==artifactTab&&other.projectId===id))
      artifactTab.projectId=id;
    artifactTab.artifactStore=state.artifactStore;
    delete artifactTab.aiWorkspace;
    artifactTab.savedProject=JSON.parse(JSON.stringify(pr));
  }
  // Project Compatibility Gateway guarantees a canonical Schema v3 payload
  // before runtime restore, so every renderer receives the same Artifact diff.
  const projectRestoreDelta=diffArtifactRows(previousArtifacts,snapshotArtifactRows());
  if(projectRestoreDelta.upserts.length||projectRestoreDelta.removedIds.length){
    window.DKDSPlugins?.events?.emit?.('data:artifacts-changed',{type:'project-restore',artifactDelta:projectRestoreDelta,artifacts:snapshotArtifactRows()});
    pushArtifactDeltaToActivityWindows(projectRestoreDelta,'project-restore');
  }

  const currentTab=activeProjectTab();
  if(currentTab)currentTab.pluginState=JSON.parse(JSON.stringify(pr.plugins||{}));
  window.DKDSPlugins?.project?.restore?.(pr.plugins||{});

  clearMainView(false);
}

function openProjectPayload(r){
  if(!r?.project)return false;
  // A saved AI workspace contains project-bound tasks/response handles. Never
  // mount that journal under a synthesized ID when its original is still open.
  const sameId=r.project.host?.projectId,record=r.project.host?.aiWorkspace;
  if((record?.tasks?.length||record?.notes?.length)&&window.DKDSRecovery?.validProjectId?.(sameId)){
    const open=state.projectTabs.find(t=>t.projectId===sameId);
    if(open){
      if(JSON.stringify(open.savedProject)!==JSON.stringify(r.project))
        throw Error('此工程的另一份记录已打开。请先保存并关闭原标签，再打开所选版本；不会复制云端任务。');
      deps.projectTabs.switchProjectTab(open.id);
      setStatus('已转到打开的工程；保留当前修改与已有任务。');
      return true;
    }
  }
  const path=String(r.path||'remote://dk-data-project.dkds.json');
  captureActiveProjectTab();
  const tab=blankProjectTab(projectBaseName(path));
  state.projectTabs.push(tab);
  state.activeProjectTabId=tab.id;
  mountProjectTab(tab);
  loadProjectIntoActive(r.project,path);
  tab.title=projectBaseName(path);
  captureActiveProjectTab();
  markProjectClean(tab,makeProject());
  renderProjectTabs();
  renderAll();
  scheduleMainPlotRelayout();
  setStatus(`已在新标签页打开工程：${path}`);
  return true;
}

function openProjectBase64({base64,path,name}={}){if(state.mainHotUpdateHeld||state.mainHotUpdateStaged)throw Error('主工作区正在热更新。');
  const bytes=base64ImportBytes(base64||'');
  if(!bytes.length)throw new Error('工程文件为空。');
  const parsed=window.DKDSProjectFormat?.parseProjectBytes?.(bytes);
  if(!parsed?.project)throw new Error('无法解析 DK Data Studio 工程文件。');
  return openProjectPayload({project:parsed.project,path:String(path||name||'remote://dk-data-project.dkds.json')});
}

async function showProjectOpenFailure(err){
  const message=String(err?.message||err||'未知错误');
  console.error('Project open failed',err);
  setStatus(`打开工程失败：${message}`);
  await window.DKDSUI?.dialogs?.alert?.({tone:'error',title:'无法打开项目',message,detail:String(err?.stack||''),detailLabel:'技术详情'});
}

function openProject(){return workspaceOperation(openProjectImpl);}
async function openProjectImpl(){
  try{
    const r=await projectHost().openProject();
    if(!r)return false;
    return openProjectPayload(r);
  }catch(err){
    await showProjectOpenFailure(err);
    return false;
  }
}

module.exports=Object.freeze({configure, projectSections, makeProject, chooseProjectSaveMode, saveProject, loadProjectIntoActive, openProjectPayload, openProjectBase64, openProject, projectSaveChoicePromise});
