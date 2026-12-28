'use strict';
const {$, state, status}=require('./context');
const {createOwner}=require('./style-gate');
const {openDocumentSession}=require('./document-session');
const {createTransfer}=require('./tauri-activity-project');
const style=createOwner('app.dedicated-plugin-windows','runtime-dedicated-window');
const {copyTextToClipboard, hideLanWebPanel, pushArtifactDeltaToActivityWindows, setStatus, showLanWebPanel, snapshotArtifactRows}=require('./foundation');
let deps=null,mainCandidateRuntime=null;
const mainCandidateStaged=()=>mainCandidateRuntime?.staged()===true;
const assertMainCandidateWritable=()=>{if(state.mainHotUpdateHeld||state.mainHotUpdateStaged)throw Error('主工作区正在热更新。');return mainCandidateRuntime?.assertWritable();};
function configure(next){deps=next;return module.exports;}
const activeProjectTab=(...args)=>deps.projectTabs.activeProjectTab(...args);
const captureActiveProjectTab=(...args)=>deps.projectTabs.captureActiveProjectTab(...args);
const closeProjectTab=(...args)=>deps.projectTabs.closeProjectTab(...args);
const createProjectTab=(...args)=>deps.projectTabs.createProjectTab(...args);
const switchProjectTab=(...args)=>deps.projectTabs.switchProjectTab(...args);
const dataConsumerTargets=(...args)=>deps.imports.dataConsumerTargets(...args);
const decodeImportSeed=(...args)=>deps.imports.decodeImportSeed(...args);
const openDirectoryAuto=(...args)=>deps.imports.openDirectoryAuto(...args);
const openFilesAuto=(...args)=>deps.imports.openFilesAuto(...args);
const openImportWorkbench=(...args)=>deps.imports.openImportWorkbench(...args);
const artifactHostApi=(...args)=>deps.artifacts.artifactHostApi(...args);
const dataSourceHostApi=(...args)=>deps.artifacts.dataSourceHostApi(...args);
const importFiles=(...args)=>deps.artifacts.importFiles(...args);
const projectArtifactSnapshotApi=(...args)=>deps.artifacts.projectArtifactSnapshotApi(...args);
const projectHistoryHostApi=(...args)=>deps.artifacts.projectHistoryHostApi(...args);
const applySuperWorkspace=(...args)=>deps.workspace.applySuperWorkspace(...args);
const closeAnalysisPage=(...args)=>deps.workspace.closeAnalysisPage(...args);
const ensurePluginWorkspaceVisible=(...args)=>deps.workspace.ensurePluginWorkspaceVisible(...args);
const openAnalysisPage=(...args)=>deps.workspace.openAnalysisPage(...args);
const renderAll=(...args)=>deps.workspace.renderAll(...args);
const scheduleMainPlotRelayout=(...args)=>deps.workspace.scheduleMainPlotRelayout(...args);
const showNoSuperWorkspace=(...args)=>deps.workspace.showNoSuperWorkspace(...args);
const syncAnalysisPageViewport=(...args)=>deps.workspace.syncAnalysisPageViewport(...args);
const saveChartImage=(...args)=>deps.scientific.saveChartImage(...args);
const makeProject=(...args)=>deps.projects.makeProject(...args);
const openProject=(...args)=>deps.projects.openProject(...args);
const openProjectBase64=(...args)=>deps.projects.openProjectBase64(...args);
const saveProject=(...args)=>deps.projects.saveProject(...args);
const makeFloating=(...args)=>deps.docks.makeFloating(...args);
const systemHistorySnapshotSync=(...args)=>deps.docks.systemHistorySnapshotSync(...args);
const systemRedo=(...args)=>deps.docks.systemRedo(...args);
const systemUndo=(...args)=>deps.docks.systemUndo(...args);

function capabilitySnapshotForWindows(){
  const snapshot=window.DKDSCapabilities?.snapshot?.({remoteOnly:true})||null;
  if(!snapshot||!Array.isArray(snapshot.providers))return snapshot;
  const sourceApi=dataSourceHostApi();
  const sourceSnapshot={
    schema:2,
    sources:sourceApi.list(),
    acquisitionOrder:typeof sourceApi.acquisitionOrder==='function'?sourceApi.acquisitionOrder():[],
    targets:dataConsumerTargets()
  };
  const baseRevision=Number(snapshot.revision)||0;
  const sourceHashText=window.DKDSData?.hashString?.(JSON.stringify(sourceSnapshot))||'0';
  const sourceRevision=Number.parseInt(String(sourceHashText),36)>>>0;
  return {
    ...snapshot,
    revision:baseRevision*4294967296+sourceRevision,
    providers:snapshot.providers.map(row=>String(row?.id||'')==='core.data-sources'
      ? {...row,metadata:{...(row.metadata||{}),syncSnapshot:sourceSnapshot}}
      : row)
  };
}

async function publishCapabilitySnapshot(){
  if(mainCandidateStaged())return null;
  if(!window.electronAPI?.publishCapabilitySnapshot)return null;
  const snapshot=capabilitySnapshotForWindows();
  try{return await window.electronAPI.publishCapabilitySnapshot({snapshot,revision:Number(snapshot?.revision)||0});}
  catch(err){console.warn('[DKDS capabilities:publish]',err);return null;}
}

function lightweightActivityProject(tab,pluginId='',options={}){
  const empty=options?.empty===true;
  const id=String(pluginId||'').trim();
  const source=tab?.pluginState&&typeof tab.pluginState==='object'?tab.pluginState:{};
  const plugins=!empty&&id&&Object.prototype.hasOwnProperty.call(source,id)
    ? {[id]:cloneAuxSnapshot(source[id])}
    : {};
  return {
    format:'dk-data-studio-project',
    schemaVersion:3,
    version:'3.72.126',
    // Live dedicated windows hydrate scientific data from artifactSnapshot / owner
    // capability. Duplicating the entire Artifact Store into project.dataModel on
    // every open is unnecessary synchronous work on the user's click path.
    dataModel:{schema:2,artifacts:[]},
    plugins,
    host:{...(tab?.projectId?{projectId:tab.projectId}:{})}
  };
}

async function openTauriActivityWindow(host,tab,activityId,automaticPulse,automaticExternal){
  const stillCurrent=deps.projectTabs.captureProjectScope();
  const spec=(await host.listPluginWindows()).find(row=>row.activity===activityId);
  const registered=window.DKDSPlugins?.manager?.get?.(spec?.pluginId);
  if(registered?.workspaceVersion&&(spec?.version!==registered.workspaceVersion||spec?.packageDigest!==registered.workspacePackageDigest))throw Error('独立工作区注册版本与原生包不一致。');
  if(!stillCurrent())return false;
  if(!spec||spec.persistence!=='project')return automaticPulse||automaticExternal?false:window.DKDSPlugins?.activities?.set?.(activityId,{forceEmbedded:true})??false;
  captureActiveProjectTab();
  const {pluginId}=spec,{projectId,artifactStore}=tab;
  const projectApi=window.DKDSPlugins.project;
  const readPluginState=()=>tab===activeProjectTab()
    ?projectApi.serialize(tab.pluginState,{onlyPlugin:pluginId,strict:true})?.[pluginId]
    :tab.pluginState?.[pluginId];
  const project=lightweightActivityProject(tab,pluginId);
  const baseline=readPluginState();
  if(baseline!==undefined)project.plugins[pluginId]=cloneAuxSnapshot(baseline);
  const stillBound=()=>state.projectTabs.includes(tab)&&tab.projectId===projectId&&tab.artifactStore===artifactStore;
  const apply=createTransfer({
    tab,store:artifactStore,pluginId,activityId,baseline:project.plugins[pluginId],stillBound,
    readPluginState,
    model:window.DKDSData,
    commitPluginState:(pluginState,previous)=>{
      const next={...tab.pluginState,[pluginId]:pluginState};
      if(tab===activeProjectTab()){
        try{projectApi.restorePlugin(pluginId,next,{strict:true});}
        catch(error){
          projectApi.restorePlugin(pluginId,{...tab.pluginState,[pluginId]:previous});
          throw error;
        }
      }
      tab.pluginState=next;
    },
    changed:rows=>{
      tab.dirty=true;
      deps.projectTabs.renderProjectTabs?.();
      if(rows.length&&tab===activeProjectTab())window.DKDSPlugins?.events?.emit?.('data:artifacts-changed',{
        type:'merge',pluginId,activityId,artifactDelta:{upserts:rows,removedIds:[]}
      });
    }
  });
  const live=spec.artifactHydration==='live';
  const readAppendedArtifact=live?(known,seenRevision)=>{
    if(!stillBound())throw new Error('原工程已更换，停止向独立窗口同步数据。');
    const revision=artifactStore.revision();
    if(revision===seenRevision)return null;
    const candidate=artifactStore.listMetadata({includeTransient:false}).find(row=>!known.has(row.id));
    return {revision,artifact:candidate?artifactStore.get(candidate.id):null};
  }:null;
  // Read the exact same owner/store for the lightweight main registration
  // CAS, without retaining a second copy of all measurement rows.
  const readRouteWitness=()=>{
    if(!stillBound()||!live)throw new Error('原工程已更换或不支持独立窗口热更新。');
    const artifactRevision=Number(artifactStore.revision?.()||0),pluginState=readPluginState();
    if(!stillBound()||Number(artifactStore.revision?.()||0)!==artifactRevision)throw new Error('原工程数据在热更新读取期间变化。');
    return {projectId,projectTabId:tab.id,pluginId,activityId,artifactRevision,
      pluginState:pluginState===undefined?null:cloneAuxSnapshot(pluginState)};
  };
  // Native verifies full row content at stage/publication; the main route
  // witness tracks only the owned project identity, revision and plugin slice.
  const readHandoffWorkspace=()=>{
    if(!stillBound()||!live)throw new Error('原工程已更换或不支持独立窗口热更新。');
    const artifactRevision=Number(artifactStore.revision?.()||0);
    const artifactSnapshot=artifactStore.list({includeTransient:true});
    const pluginState=readPluginState();
    if(!stillBound()||Number(artifactStore.revision?.()||0)!==artifactRevision)
      throw new Error('原工程数据在热更新读取期间变化。');
    return {projectId,projectTabId:tab.id,pluginId,activityId,artifactRevision,
      artifactSnapshot:cloneAuxSnapshot(artifactSnapshot),pluginState:pluginState===undefined?null:cloneAuxSnapshot(pluginState)};
  };
  return host.connect({
    activityId,projectTabId:tab.id,title:tab.title,project,
    artifactSnapshot:live?artifactStore.list({includeTransient:true}):null,
    artifactRevision:Number(artifactStore.revision?.()||0),
    ...(automaticPulse?{automaticPulse}: {}),...(automaticExternal?{automaticExternal}:{})
  },apply,setStatus,readAppendedArtifact,()=>stillBound()?saveProject({tab,source:'core.project.top-save'}):null,request=>{
    const scope=request?.scope;
    if(!stillBound()||request?.projectTabId!==tab.id||request.activityId!==activityId||request.pluginId!==pluginId||
       scope?.consumerId!==pluginId||!Array.isArray(scope.accepts))return false;
    if(tab!==activeProjectTab())switchProjectTab(tab.id);
    if(!stillBound()||tab!==activeProjectTab())return false;
    openImportWorkbench({mode:'scoped',consumerId:pluginId,consumerLabel:scope.label,consumerIcon:scope.icon,accepts:scope.accepts,targets:[pluginId]});
    return !!$('#importPanel')&&!$('#importPanel').classList.contains('hidden');
  },readHandoffWorkspace,readRouteWitness);
}

async function openPluginActivityWindow(activityId,{automaticPulse,automaticExternal}={}){
  if(mainCandidateStaged())return false;
  const tab=activeProjectTab();
  if(!tab)return false;
  const native=window.DKDSTauriActivityHost;
  if(native?.experimentalEnabled)return openTauriActivityWindow(native,tab,activityId,automaticPulse,automaticExternal);
  if(automaticPulse||automaticExternal)return false;
  if(!window.electronAPI?.openActivityWindow){
    // On web hosts, an unqualified TOP activation calls this opener again.
    return window.DKDSPlugins?.activities?.set?.(activityId,{forceEmbedded:true})??false;
  }
  // The renderer activity list and the main-process dedicated-window list are
  // independent registries. Preflight the machine window contract so a Tool
  // menu entry can never fail as an unexplained no-op when only the renderer
  // contribution exists.
  const stillCurrent=deps.projectTabs.captureProjectScope?.();
  let contract=null;
  if(window.electronAPI?.listPluginWindows){
    const configured=await window.electronAPI.listPluginWindows()||[];
    contract=configured.find(row=>String(row?.activity||'')===String(activityId||''))||null;
    if(!contract)throw new Error(`独立工作区契约未注册：${activityId}`);
  }
  const capabilitySnapshot=capabilitySnapshotForWindows();
  const activitySpec=(window.DKDSPlugins?.activities?.list?.()||[]).find(row=>String(row?.id||'')===String(activityId||''))||null;
  // Live Artifact hydration is a host/window lifecycle contract, so accept it
  // from either the runtime Activity spec or the machine-readable window
  // manifest. The latter keeps system buttons reliable even if they are used
  // before an activity contribution has finished mounting. No activity id is
  // special-cased here.
  const pluginWindowSpec=(window.DKDSPlugins?.manager?.list?.()||[]).find(row=>String(row?.window?.activity||'')===String(activityId||''))?.window||null;
  const artifactHydration=String(activitySpec?.artifactHydration||pluginWindowSpec?.artifactHydration||contract?.artifactHydration||'');
  // The manifest preflight yielded: never label another tab’s snapshot with this tab id.
  if(artifactHydration==='live'&&stillCurrent&&!stillCurrent())return false;
  const artifactSnapshot=artifactHydration==='live'?snapshotArtifactRows():null;
  const artifactRevision=artifactHydration==='live'?Number(state.artifactStore?.revision?.()||0):0;
  return window.electronAPI.openActivityWindow({
    activityId,
    projectTabId:tab.id,
    title:tab.title,
    projectPath:state.projectPath,
    project:lightweightActivityProject(tab,String(contract?.pluginId||activitySpec?.pluginId||pluginWindowSpec?.pluginId||'')),
    artifactSnapshot,
    artifactRevision,
    capabilitySnapshot,
    capabilityRevision:Number(capabilitySnapshot?.revision)||0
  });
}

let dedicatedPrewarmToken=0;

async function prewarmDedicatedPluginWindows(){
  if(mainCandidateStaged())return;
  if(!window.electronAPI?.prewarmActivityWindow||!window.electronAPI?.listPluginWindows)return;
  const token=++dedicatedPrewarmToken;
  let specs=[];
  try{specs=await window.electronAPI.listPluginWindows()||[];}
  catch(err){console.warn('[DKDS prewarm:list]',err);return;}
  if(token!==dedicatedPrewarmToken)return;

  // Only prewarm activities that are both enabled in the renderer plugin
  // registry and declared as dedicated windows by their manifest. No core
  // activity-name whitelist is allowed here.
  const activityRows=window.DKDSPlugins?.activities?.list?.()||[];
  const enabledActivities=new Set(activityRows
    .filter(activity=>activity?.openMode==='window'&&activity?.isSuper!==true)
    .map(activity=>String(activity.id||''))
    .filter(Boolean));
  const pluginRows=window.DKDSPlugins?.manager?.list?.()||[];
  const pluginRowById=new Map(pluginRows.map(row=>[String(row.id||''),row]));

  // Built-in dedicated windows are discoverable from the machine manifest before
  // deferred renderer plugins have finished registering their Activity rows. A
  // manifest that explicitly opts into prewarm must therefore be allowed to warm
  // during that early window; otherwise a prewarm-enabled renderer cannot start
  // warming until after the post-first-paint deferred-plugin pass, which is too late for the first click.
  // Once the renderer definition exists, its canonical enabled/prewarm preferences
  // take over and a later sync closes any early window the user disabled.
  for(const spec of specs){
    const pluginId=String(spec?.pluginId||'');
    const activity=String(spec?.activity||'');
    const row=pluginRowById.get(pluginId);
    if(!activity||row)continue;
    if(spec?.prewarm===true)enabledActivities.add(activity);
  }
  const prewarmActivities=new Set(specs
    .filter(spec=>{
      const pluginId=String(spec?.pluginId||''),activity=String(spec?.activity||'');
      if(!activity||!enabledActivities.has(activity))return false;
      const row=pluginRowById.get(pluginId);
      return row?row.prewarmEnabled===true:spec?.prewarm===true;
    })
    .map(spec=>String(spec.activity||''))
    .filter(Boolean));
  if(window.electronAPI?.syncPluginActivityWindows){
    try{await window.electronAPI.syncPluginActivityWindows({enabled:[...enabledActivities],prewarm:[...prewarmActivities]});}
    catch(err){console.warn('[DKDS plugin-window sync]',err);}
    if(token!==dedicatedPrewarmToken)return;
  }
  const activities=[...prewarmActivities];
  if(!activities.length)return;

  const run=(index)=>{
    if(token!==dedicatedPrewarmToken||index>=activities.length)return;
    const tab=activeProjectTab();
    if(!tab)return;
    const activityId=activities[index];
    const spec=specs.find(row=>String(row?.activity||'')===activityId)||null;
    const capabilitySnapshot=capabilitySnapshotForWindows();
    const payload={
      activityId,
      projectTabId:tab.id,
      title:tab.title,
      projectPath:state.projectPath,
      // Runtime-only prewarm must never serialize the active scientific project.
      // The hidden renderer only needs a valid empty project envelope until promotion.
      project:lightweightActivityProject(tab,String(spec?.pluginId||''),{empty:true}),
      artifactRevision:0,
      capabilitySnapshot,
      capabilityRevision:Number(capabilitySnapshot?.revision)||0
    };
    Promise.resolve(window.electronAPI.prewarmActivityWindow(payload)).catch(err=>{
      console.warn(`[DKDS prewarm:${activityId}]`,err);
    }).finally(()=>{
      if(token===dedicatedPrewarmToken&&index+1<activities.length)setTimeout(()=>run(index+1),120);
    });
  };
  // Prewarm-enabled dedicated windows are a startup latency feature, so do not
  // wait for requestIdleCallback. On busy scientific projects that callback can be
  // delayed until after the user has already opened the activity, defeating prewarm entirely.
  // Window creation remains asynchronous and hidden; only the first eligible runtime
  // is kicked immediately, with later runtimes still staggered by run().
  queueMicrotask(()=>run(0));
}

function cloneAuxSnapshot(value){
  if(value===undefined)return undefined;
  try{return structuredClone(value);}catch{return JSON.parse(JSON.stringify(value));}
}

function applyArtifactDeltaToTab(tab,delta){
  if(!tab||!delta)return false;
  if(!tab.artifactStore)tab.artifactStore=window.DKDSData.createStore();
  let changed=false;
  for(const artifact of (Array.isArray(delta.upserts)?delta.upserts:[])){
    if(!artifact?.id)continue;
    try{
      // Dedicated windows push live artifact deltas immediately and also carry a
      // recovery delta in their final project snapshot.  Finalization must be
      // idempotent: replaying an identical artifact is not a project change and
      // must not wake unrelated scientific views.
      if(typeof tab.artifactStore.publish==='function'){
        const result=tab.artifactStore.publish(artifact,{dedupe:true});
        changed=!!result?.changed||changed;
      }else{
        const prior=tab.artifactStore.get?.(artifact.id)||null;
        const fingerprint=window.DKDSData?.fingerprintArtifact;
        if(prior&&typeof fingerprint==='function'&&fingerprint(prior)===fingerprint(artifact))continue;
        tab.artifactStore.upsert(artifact);changed=true;
      }
    }catch(err){console.warn('[DKDS artifact merge:upsert]',err);}
  }
  for(const id of (Array.isArray(delta.removedIds)?delta.removedIds:[])){
    try{changed=tab.artifactStore.remove(id)||changed;}catch(err){console.warn('[DKDS artifact merge:remove]',err);}
  }
  return changed;
}

function applyDedicatedActivitySnapshot(payload,tab,{restoreRuntime=false}={}){
  const pluginId=String(payload?.pluginId||'').trim();
  if(!pluginId||payload?.persistence==='none'||payload?.persistence==='memory')return false;
  const active=tab.id===state.activeProjectTabId;
  tab.pluginState=tab.pluginState&&typeof tab.pluginState==='object'?tab.pluginState:{};
  if(payload.pluginState!==undefined&&payload.pluginState!==null){
    tab.pluginState[pluginId]=cloneAuxSnapshot(payload.pluginState);
  }
  const artifactsChanged=applyArtifactDeltaToTab(tab,payload.artifactDelta);

  if(active){
    state.artifactStore=tab.artifactStore;
    // Dedicated TOP/Tool windows own their live plugin runtime. A normal hidden/close
    // snapshot only persists that plugin's project slice; replaying it into the owner
    // renderer can wake hidden copies and unrelated reactive scientific views. Runtime
    // restoration is reserved for explicit host-role promotion (TOP -> SUPER).
    if(restoreRuntime)window.DKDSPlugins?.project?.restorePlugin?.(pluginId,tab.pluginState);
    if(artifactsChanged){
      window.DKDSPlugins?.events?.emit?.('data:artifacts-changed',{
        type:'merge',pluginId,activityId:payload.activityId||'',artifactDelta:payload.artifactDelta||null,artifacts:state.artifactStore.list()
      });
      pushArtifactDeltaToActivityWindows(payload.artifactDelta||{},'activity-merge',{excludeActivityId:String(payload.activityId||'')});
    }
    if(payload.final){
      // A final dedicated-window snapshot is a persistence boundary, not a
      // global visual invalidation. Material artifact changes already emitted
      // their targeted data event above; an unchanged close must do zero
      // unrelated scientific-view work.
      setStatus(`已同步 ${payload.activityId||pluginId} 的插件状态与结果缓存。`);
    }
  }
  return true;
}

function applyActivityProjectSnapshot(payload){
  if(mainCandidateStaged())return false;
  const projectTabId=String(payload?.projectTabId||'');
  if(!projectTabId)return;
  const tab=state.projectTabs.find(t=>t.id===projectTabId);
  if(!tab||!payload?.pluginId)return;
  applyDedicatedActivitySnapshot(payload,tab);
}

async function preparePluginSuperTransition(change={}){
  if(!window.electronAPI?.prepareSuperTransition)return {snapshots:[],closed:0};
  const activityId=String(change?.activityId||'').trim();
  if(!activityId)return {snapshots:[],closed:0};
  const result=await window.electronAPI.prepareSuperTransition({activityId,pluginId:String(change?.pluginId||'')});
  for(const snapshot of (result?.snapshots||[])){
    const projectTabId=String(snapshot?.projectTabId||'');
    const tab=state.projectTabs.find(t=>t.id===projectTabId);
    if(tab&&snapshot?.pluginId)applyDedicatedActivitySnapshot(snapshot,tab,{restoreRuntime:true});
  }
  return result||{snapshots:[],closed:0};
}


function configureAutomationTests(){
  return window.DKDSAutomationTests?.configure?.({openAnalysisPage,closeAnalysisPage,syncAnalysisPageViewport,setStatus});
}

function guardMainCandidateMethods(api,mutators){
  if(!api)return api;
  return Object.freeze({...api,...Object.fromEntries(mutators.filter(k=>typeof api?.[k]==='function').map(k=>[k,(...args)=>{assertMainCandidateWritable();return api[k](...args);}]))});
}
const guardMainCandidateArtifacts=api=>guardMainCandidateMethods(api,['add','upsert','publish','transactColumn','batch','remove','clear','replace']);
const guardMainCandidateTcp=api=>guardMainCandidateMethods(api,['open','exchange','close','claim','release']);
async function initializePluginArchitecture(mark,candidate=null){
  mainCandidateRuntime=candidate;
  if(!window.DKDSPlugins)return;

  window.DKDSUI?.host?.configure?.({
    root:'#app',
    activity:()=>window.DKDSPlugins?.activities?.active?.()||'',
    status:setStatus,
    zones:{
      overlay:'#app'
    }
  });

  // The packaged status monitor reports a failed runtime read with an
  // empty status code. Protect it on the service signal, never a title,
  // until fresh data is available. Preserve the original failure contract.
  const unavailableIndicators=new Set();
  const tauriPreview=window.DKDSPlatform?.isTauriPreview?.()===true;
  const getLanWebStatus=()=>state.lanWebStatusState||(window.DKDSTauriLanWebHost||window.electronAPI)?.lanWebGetStatus?.();
  async function getRuntimeStatus(){
    let status;
    try{status=await window.electronAPI?.getRuntimeStatus?.();}catch(error){if(!tauriPreview)throw error;}
    if(!tauriPreview)return status;
    // Never combine WebView JS heap with physical process counters.
    const {jsHeapUsedBytes=0,jsHeapLimitBytes=0}=status?.memory||{};
    try{
      const native=await window.__TAURI__?.core?.invoke?.('runtime_native_memory');
      const components=native?.components,mem=native?.memory;
      const count=native?.processCount,scope=native?.memoryScope;
      const positive=value=>Number.isSafeInteger(value)&&value>0;
      const host=components?.[0];
      if(Array.isArray(components)&&positive(count)&&count===components.length&&count<=97&&
        host?.id==='tauri:host'&&host.type==='host'&&components.every(row=>positive(row?.pid)&&positive(row.privateBytes)&&positive(row.workingSetBytes))&&
        new Set(components.map(row=>row.pid)).size===count&&
        ((scope==='host-only'&&count===1)||(scope==='owned-renderers'&&count>=2&&components.slice(1).every(row=>row.type==='renderer'&&row.id==='tauri:renderer:'+row.pid)))&&
        ['privateBytes','workingSetBytes'].every(key=>positive(mem?.[key])&&components.reduce((sum,row)=>sum+row[key],0)===mem[key]))
        return {...native,preview:true,platform:status?.platform||'',memory:{...native.memory,jsHeapUsedBytes,jsHeapLimitBytes}};
    }catch{/* Native counters absent; retain explicitly labelled JS heap only. */}
    return {runtime:'tauri',preview:true,platform:status?.platform||'',memoryScope:'js-only',processCount:null,
      memory:{jsHeapUsedBytes,jsHeapLimitBytes},
      components:jsHeapUsedBytes>0?[{id:'tauri:webview',type:'renderer',label:'WebView JS 堆',jsHeapUsedBytes}]:[]};
  }
  async function readMonitorStatus(){
    try{
      const result=await getRuntimeStatus();
      if(result)unavailableIndicators.delete('memory');
      return result;
    }catch(error){unavailableIndicators.add('memory');throw error;}
  }
  window.DKDSPlugins.configure({
    appVersion:'3.72.126',
    isAuxiliaryWindow:false,
    ...mainCandidateRuntime?.host,
    // Layout authority for audited bundled indicators only. This is host
    // policy, not project state or a permission granted to an override.
    statusIndicators:{
      'builtin.status-monitor':{version:'1.3.9',entry:'plugins/status-monitor/plugin.js',unavailableIndicators}
    },
    isWebClient:!tauriPreview&&!!window.electronAPI?.isWebClient,
    // Optional, native-attested main-mount service. In ordinary builds this
    // fixed host is absent, so no mailbox or subscription is created.
    ...require('./paired-routine-control').bindings(tauriPreview?require('./paired-routine-native-host').create(window):null,{
      // Tauri also loads the compatibility Web Bridge, whose Electron
      // shim reports isWebClient=true. Use the same normalized platform as
      // this host; the native adapter itself checks main label and origin.
      isMain:()=>tauriPreview,
      appWritable:()=>!mainCandidateStaged()&&!state.mainHotUpdateHeld&&!state.mainHotUpdateStaged
    }),
    renderActivityNavigation:()=>window.DKDSDesktopPresentationShell?.renderNavigation?.({isAuxiliaryWindow:false}),
    getRuntimeStatus,
    getLanWebStatus,
    openLanWebPanel:showLanWebPanel,
    hideLanWebPanel,
    openActivityWindow:openPluginActivityWindow,
    prepareSuperTransition:preparePluginSuperTransition,
    closeCurrentWindow:()=>window.electronAPI?.closeCurrentWindow?.(),
    openImportWorkbench:options=>openImportWorkbench(options||{}),
    makeProject:()=>makeProject(),
    getActiveProjectTab:()=>activeProjectTab(),
    ...(typeof window.DKDSTauriActivityHost?.configureMainWorkspaceHotUpdate==='function'?{
      dedicatedRouteOnlySupported:window.DKDSTauriActivityHost.experimentalEnabled===true,
      registerMainWorkspaceHotUpdate:controller=>window.DKDSTauriActivityHost.configureMainWorkspaceHotUpdate(controller),
      captureMainWorkspaceRoute:descriptor=>window.DKDSTauriActivityHost.captureMainWorkspaceRoute(descriptor),
      mainHotUpdateNativeStatus:candidate=>window.DKDSTauriActivityHost.hotCandidateStatus(candidate),
      ...require('./main-bundled-factory-workspace').bindings({state,activeProjectTab,projectTabs:deps.projectTabs,bridge:window.DKDSTauriActivityHost})
    }:{}),
    captureMainHotUpdateTabs:full=>deps.projectTabs.captureMainHotUpdateTabs(full),
    ...((window.DKDSTauriMainHotUpdateHost||window.electronAPI)?.configureMainHotUpdateOwner?{
      registerMainHotUpdateOwner:controller=>(window.DKDSTauriMainHotUpdateHost||window.electronAPI).configureMainHotUpdateOwner(controller),
      readMainHotUpdateScope:()=>deps.projectTabs.readMainHotUpdateScope(),
      readMainHotUpdateOwner:()=>((window.DKDSTauriMainHotUpdateHost||window.electronAPI).currentMainHotUpdateOwner?.()||null),
      readSourceHotUpdateConnectionReceipt:scope=>{const bridge=window.DKDSTauriMainHotUpdateHost||window.electronAPI,owner=bridge.currentMainHotUpdateOwner?.(),keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];return scope?.role==='source'&&owner&&keys.every(k=>typeof owner[k]==='string'&&owner[k]&&owner[k]===scope.owner?.[k])?bridge.readMainHotUpdateConnectionReceipt?.(scope):null;},
      readMainHotUpdateConnectivityReceipt:scope=>{const bridge=window.DKDSTauriMainHotUpdateHost||window.electronAPI,owner=bridge.currentMainHotUpdateOwner?.(),keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];return scope?.role==='main-connectivity'&&owner&&keys.every(k=>typeof owner[k]==='string'&&owner[k]&&owner[k]===scope.owner?.[k])?bridge.readMainHotUpdateConnectivityReceipt?.(scope):null;},
      freezeMainHotUpdate:()=>{if(document.body.inert||state.mainHotWorkspaceOperations||state.importDraft?.loading||state.importDraft?.fileDialogOpen)return null;state.mainHotUpdateHeld=true;document.body.inert=true;return()=>{state.mainHotUpdateHeld=false;document.body.inert=false;};}
    }:{}),
    captureDeferredPluginBaseline:(tab,id)=>deps.projectTabs.captureDeferredPluginBaseline(tab,id),
    restoreProjectIdentity:(id,tabId)=>deps.projectTabs.restoreProjectIdentity(id,tabId),
    withRestoredProjectIdentity:(id,tabId,commit)=>deps.projectTabs.withRestoredProjectIdentity(id,tabId,commit),
    captureActiveProjectTab,
    setStatus,
    renderAll,
    scheduleMainPlotRelayout,
    syncAnalysisPageViewport,
    openAnalysisPage,
    closeAnalysisPage,
    ensurePluginWorkspaceVisible,
    applySuperWorkspace,
    showNoSuperWorkspace,
    copyTextToClipboard,
    saveChartImage,
    makeFloating,
    artifacts:guardMainCandidateArtifacts(artifactHostApi()),
    services:{runtime:Object.freeze({getStatus:readMonitorStatus,getDevToolsState:()=>window.electronAPI?.getDevToolsState?.(),toggleDevTools:()=>window.electronAPI?.toggleDevTools?.(),releaseActivityWindow:payload=>window.electronAPI?.releaseActivityWindow?.(payload||{})}),lanWeb:Object.freeze({available:!tauriPreview||!!window.DKDSTauriLanWebHost,getStatus:getLanWebStatus,openPanel:showLanWebPanel,hidePanel:hideLanWebPanel}),connectivity:window.DKDSConnectivity,tcp:guardMainCandidateTcp(window.DKDSTauriTcpHost||Object.freeze({supportsRelay:!!window.electronAPI?.isElectronApp,
      open:payload=>{const fn=window.electronAPI?.tcpOpen;if(typeof fn!=='function')return Promise.reject(new Error('TCP Host service unavailable.'));return fn(payload||{});},
      exchange:payload=>{const fn=window.electronAPI?.tcpExchange;if(typeof fn!=='function')return Promise.reject(new Error('TCP Host service unavailable.'));return fn(payload||{});},
      close:payload=>{const fn=window.electronAPI?.tcpClose;return typeof fn==='function'?fn(payload||{}):Promise.resolve(false);}
    }))}
  });

  // Platform presentation state is owned by Core registries and app state, not by
  // the desktop DOM. Desktop and mobile presenters consume this same model.
  window.DKDSPresentation?.configure?.({
    appVersion:'3.72.126',
    projectSnapshot:()=>{
      const active=activeProjectTab();
      const projects=(state.projectTabs||[]).map(tab=>({id:String(tab.id),title:String(tab.title||'未命名项目'),active:tab.id===state.activeProjectTabId,dirty:!!tab.dirty}));
      return {ready:!!active,activeProjectId:String(active?.id||''),title:String(active?.title||'DK Data Studio'),projects};
    },
    historySnapshot:()=>systemHistorySnapshotSync()
  });

  // Android invokes stable Core commands through the Mobile Host Adapter.
  // The native shell consumes the Mobile Presenter and never locates or clicks desktop renderer nodes.
  window.DKDSMobileHost?.configure?.({
    importFiles:()=>importFiles(),
    openAnyFiles:()=>openFilesAuto(),
    openAnyDirectory:()=>openDirectoryAuto(),
    addDocumentReference:()=>deps.references.addSelected(),
    openProject:()=>openProject(),
    saveProject:()=>saveProject(),
    newProject:()=>createProjectTab(null,true),
    switchProject:id=>switchProjectTab(id),
    closeProject:id=>closeProjectTab(id),
    undo:()=>systemUndo(),
    redo:()=>systemRedo(),
    openPluginManager:()=>{openAnalysisPage('pluginManagerPage');window.DKDSPluginManagerUI?.render?.();return true;}
  });

  const connectivitySnapshot=()=>{
    if(window.DKDSMobileHost?.snapshot)return window.DKDSMobileHost.snapshot();
    if(window.DKDSPresentation?.present)return window.DKDSPresentation.present('mobile',{protocol:3,canGoBack:false});
    throw new Error('Core Presentation Model unavailable.');
  };
  const connectivityInvoke=async(method,payload={})=>{
    if(window.DKDSMobileHost?.invoke)return window.DKDSMobileHost.invoke(method,payload);
    if(method==='navigate')return window.DKDSPlugins?.activities?.activateEmbedded?.(String(payload.activityId||payload.id||''),{invoke:true});
    if(method==='action')return window.DKDSUI?.actions?.invoke?.(String(payload.activityId||window.DKDSPlugins?.activities?.active?.()||''),String(payload.id||''),String(payload.itemId||''));
    if(method==='surface')return window.DKDSUI?.workspaces?.invoke?.(String(payload.activityId||window.DKDSPlugins?.activities?.active?.()||''),String(payload.id||''));
    if(method==='command'&&payload.id==='project.undo')return systemUndo();
    if(method==='command'&&payload.id==='project.redo')return systemRedo();
    throw new Error(`Unsupported Studio Core control: ${method}`);
  };
  window.DKDSConnectivity?.configure?.({snapshot:connectivitySnapshot,invoke:connectivityInvoke,
    projectId:()=>activeProjectTab()?.projectId,
    captureProjectScope:()=>deps.projectTabs.captureProjectScope(),
    validateReferenceGrant:grant=>deps.references.validateGrant(grant)});

  const kernelArtifactApi=()=>artifactHostApi();
  const kernelArtifactUpsert=(artifact,label='AI 修改数据对象')=>{
    assertMainCandidateWritable();
    if(!artifact?.id)throw new Error('Artifact id is required.');
    const api=kernelArtifactApi(),previous=api.get(artifact.id),next=window.DKDSData.deepClone(artifact);
    const before=previous?{upserts:[window.DKDSData.deepClone(previous)],removedIds:[]}:{upserts:[],removedIds:[String(artifact.id)]};
    const after={upserts:[next],removedIds:[]};
    projectHistoryHostApi().commitArtifactMutation({label,before,after});
    return api.get(artifact.id);
  };
  const tableTools=require('./ai-table-tools');
  tableTools.register(window.DKDSKernel,kernelArtifactApi,kernelArtifactUpsert,()=>deps.projectTabs.captureProjectScope());
  const kernelArtifactRemove=(id,label='AI 删除数据对象')=>{
    assertMainCandidateWritable();
    const api=kernelArtifactApi(),previous=api.get(id);if(!previous)return false;
    projectHistoryHostApi().commitArtifactMutation({label,before:{upserts:[window.DKDSData.deepClone(previous)],removedIds:[]},after:{upserts:[],removedIds:[String(id)]}});return true;
  };
  const boundedPlotValue=(value,limit=240)=>{
    if(Array.isArray(value)){if(value.length>limit)return value.slice(0,limit).map(v=>boundedPlotValue(v,limit));return value.map(v=>boundedPlotValue(v,limit));}
    if(value&&typeof value==='object'){const out={};for(const [key,val] of Object.entries(value)){if(['_context','_fullData','_fullLayout'].includes(key))continue;out[key]=boundedPlotValue(val,limit);}return out;}
    return value;
  };
  const kernelPlotInspect=({limit=20}={})=>[...document.querySelectorAll('[data-dkds-chart-renderer="d3"]')].slice(0,Math.max(1,Math.min(50,Number(limit)||20))).map((el,index)=>({
    id:el.id||`plot-${index+1}`,title:String(el.layout?.title?.text||el.layout?.title||el.closest?.('.trend-card,.floating-panel')?.querySelector?.('.trend-card-header,.drag-handle')?.textContent||'' ).trim(),
    traces:boundedPlotValue(el.data||[]),layout:boundedPlotValue(el.layout||{}),renderer:'d3',visible:el.getClientRects().length>0,
    size:{width:Math.round(el.getBoundingClientRect().width),height:Math.round(el.getBoundingClientRect().height)}
  }));
  const kernelPlotPanel=()=>{
    let panel=document.getElementById('dkdsKernelPlotPanel');if(panel)return panel;
    panel=document.createElement('section');panel.id='dkdsKernelPlotPanel';panel.className='floating-panel dkds-kernel-plot-panel';
    style.patch(panel,{position:'fixed',left:'12vw',top:'15vh',width:'min(720px,72vw)',height:'min(520px,68vh)','z-index':'820',resize:'both',overflow:'hidden','min-width':'320px','min-height':'240px'},{component:'kernel-plot-panel'});
    panel.innerHTML='<div class="drag-handle"><strong>AI Plot</strong><button type="button" class="panel-close dkds-panel-close-button" aria-label="关闭">×</button></div><div class="dkds-kernel-plot"></div>';
    style.patch(panel.querySelector('.dkds-kernel-plot'),{height:'calc(100% - 42px)','min-height':'0'},{component:'kernel-plot-host'});
    document.body.appendChild(panel);panel.querySelector('.panel-close').onclick=()=>panel.classList.add('hidden');makeFloating(panel);return panel;
  };
  let plotOwner;
  function clearStalePlot(){
    if(!plotOwner||plotOwner())return;
    const panel=document.getElementById('dkdsKernelPlotPanel'),target=panel?.querySelector('.dkds-kernel-plot');
    panel?.classList.add('hidden');
    if(target){
      window.DKDSCharts.purge(target);
      delete target.dataset.dkdsChartRenderer;
    }
    plotOwner=null;
  }
  window.addEventListener('dkds:project-changed',clearStalePlot);
  const kernelPlotRender=async (args,context)=>{
    const traces=Array.isArray(args?.traces)?window.DKDSData.deepClone(args.traces):[];
    if(!traces.length)throw new Error('No plottable traces were supplied.');
    const current=deps.projectTabs.captureProjectScope();
    const save=args.remember===true?tableTools.stagePlot(args,kernelArtifactApi(),kernelArtifactUpsert,context):null;
    const panel=kernelPlotPanel(),target=panel.querySelector('.dkds-kernel-plot');
    plotOwner=current;
    panel.classList.remove('hidden');
    panel.querySelector('.drag-handle strong').textContent=String(args?.title||'AI Plot');
    const layout={autosize:true,margin:{l:64,r:24,t:34,b:54},showlegend:true,hovermode:'closest',...(args?.layout||{})};
    await window.DKDSCharts.react(target,traces,layout,{responsive:true,displayModeBar:true,scrollZoom:true,doubleClick:'reset'});
    if(!current()||plotOwner!==current){
      if(!plotOwner){window.DKDSCharts.purge(target);delete target.dataset.dkdsChartRenderer;}
      throw Error('The project or plot changed during rendering.');
    }
    return {ok:true,id:panel.id,traceCount:traces.length,...(save?{savedPlot:save()}:{})};
  };
  const kernelRuntimeStatus=async()=>({host:await getRuntimeStatus(),charts:window.DKDSCharts?.runtimeState?.()||null,performance:window.DKDSPerformance?.snapshot?.()||null,plugins:window.DKDSPlugins?.diagnostics?.()||null,kernel:window.DKDSKernel?.describe?.()||null});
  deps.references.registerKernelTools(window.DKDSKernel);
  window.DKDSKernel?.configure?.({
    captureWorkflowScope:deps.artifacts.captureWorkflowScope,
    hasProtectedProject:()=>state.artifactStore?.hasProtectedAcquisition?.()===true||(state.projectTabs||[]).some(tab=>tab.artifactStore?.hasProtectedAcquisition?.()===true),
    captureAiWindowScope:()=>deps.projectTabs.captureProjectScope(),
    aiWindowScope:()=>{const t=activeProjectTab();return t?{tab:t.id,project:t.projectId}:null;},
    projectReferenceAgent:deps.references.agentDispatch,
    projectSnapshot:connectivitySnapshot,
    projectList:()=> (state.projectTabs||[]).map(tab=>({id:String(tab.id),title:String(tab.title||'未命名项目'),active:tab.id===state.activeProjectTabId,dirty:!!tab.dirty})),
    projectSwitch:id=>switchProjectTab(String(id||'')),projectNew:args=>createProjectTab(String(args?.title||'').trim()||null,true),projectOpen:()=>openProject(),projectSave:()=>saveProject(),
    historyState:()=>systemHistorySnapshotSync(),historyUndo:()=>systemUndo(),historyRedo:()=>systemRedo(),artifacts:kernelArtifactApi,artifactUpsert:kernelArtifactUpsert,artifactRemove:kernelArtifactRemove,
    plotInspect:kernelPlotInspect,plotRender:kernelPlotRender,plotClose:()=>{document.getElementById('dkdsKernelPlotPanel')?.classList.add('hidden');return true;},
    pluginList:()=>window.DKDSPlugins?.manager?.list?.()||[],pluginValidate:pkg=>window.DKDSPlugins?.external?.validatePackage?.(pkg),pluginInstallGenerated:(pkg,options)=>window.DKDSPlugins?.external?.installPackage?.(pkg,options),pluginSetEnabled:(id,enabled)=>window.DKDSPlugins?.manager?.setEnabled?.(id,enabled),pluginUninstall:id=>window.DKDSPlugins?.external?.uninstall?.(id),
    files:()=>window.DKDSConnectivity?.files,smb:()=>window.DKDSConnectivity?.smb,runtimeStatus:kernelRuntimeStatus,automationRun:async()=>{const runtime=window.DKDSAutomationTests||await window.DKDSOptionalRuntime?.ensureAutomationRuntime?.();configureAutomationTests();return runtime?.run?.();}
  });
  window.DKDSMcpRuntime?.configure?.({kernel:window.DKDSKernel});

  window.DKDSCapabilities?.register?.('core','core.data-sources',{
    kind:'service',title:'Project Data Sources',version:'1.0.0',remote:true,
    methods:dataSourceHostApi()
  });
  window.DKDSCapabilities?.register?.('core','core.project-artifacts',{
    kind:'service',title:'Project Artifacts',version:'1.0.0',remote:true,
    methods:projectArtifactSnapshotApi()
  });
  window.DKDSCapabilities?.register?.('core','core.project-history',{
    kind:'service',title:'Project Edit History',version:'1.0.0',remote:true,
    methods:projectHistoryHostApi()
  });
  require('./ai-workspace').install(deps);
  window.DKDSCapabilities?.register?.('core','core.project-loader',{
    kind:'service',title:'Project Loader',version:'1.0.0',remote:false,
    methods:{
      openBase64:payload=>openProjectBase64(payload||{}),
      isProjectBase64:payload=>{
        try{const decoded=decodeImportSeed({base64:String(payload?.base64||''),encoding:'auto'});return !!window.DKDSProjectFormat?.isProjectLike?.(JSON.parse(decoded.text));}
        catch{return false;}
      }
    }
  });
  window.DKDSCapabilities?.register?.('core','core.ai-context',{
    kind:'service',title:'AI Mention Context',version:'1.0.0',remote:false,
    methods:{
      documentSession:file=>openDocumentSession({file,store:state.artifactStore,artifacts:deps.artifacts,references:deps.references}),
      referenceScope:()=>deps.references.scope(),
      references:query=>deps.references.catalog({query}),
      catalog:async()=>{
        const artifacts=(await window.DKDSKernel?.call?.('data.artifacts.list',{includeTransient:true})||[]).filter(row=>row.semanticType!=='documents.reference');
        const plots=await window.DKDSKernel?.call?.('plot.inspect',{limit:50})||[];
        const results=artifacts.filter(row=>String(row.kind||'')==='result'||String(row.kind||'').startsWith('result.')||String(row.semanticType||'').startsWith('result.'));
        return {artifacts,plots,results};
      },
      resolve:async refs=>{
        const selected=(Array.isArray(refs)?refs:[]).slice(0,8);
        const plots=selected.some(ref=>ref?.type==='plot')?(await window.DKDSKernel?.call?.('plot.inspect',{limit:50})||[]):[],out=[];
        for(const ref of selected){
          const type=String(ref?.type||'artifact'),id=String(ref?.id||'');if(!id)continue;
          if(type==='reference'){
            const reference=deps.references.read(ref);
            out.push({type,id,label:reference.name,reference});continue;
          }
          if(type==='plot'){const row=plots.find(plot=>String(plot.id)===id);if(row)out.push({type,id,label:String(ref?.label||row.title||id),plot:row});continue;}
          const summary=(await window.DKDSKernel?.call?.('data.artifacts.list',{includeTransient:true})||[]).find(row=>String(row.id)===id);
          if(!summary)continue;
          if(summary.semanticType==='documents.reference')throw Error('请重新用 @ 选择文档引用。');
          const [preview,stats,lineage]=await Promise.all([
            window.DKDSKernel?.call?.('data.artifacts.preview',{id,limit:120}),
            window.DKDSKernel?.call?.('data.artifacts.stats',{id}),
            window.DKDSKernel?.call?.('data.artifacts.lineage',{id})
          ]);
          out.push({type,id,label:String(ref?.label||summary.name||id),summary,preview,stats,lineage});
        }
        for(const ref of selected)if(ref?.type==='reference')deps.references.read(ref);
        return out;
      }
    }
  });

  window.electronAPI?.onCapabilityInvokeRequest?.(async request=>{
    const requestId=String(request?.requestId||'');
    if(!requestId)return;
    try{
      const result=await window.DKDSCapabilities?.invoke?.(request.id,request.method,...(Array.isArray(request.args)?request.args:[]));
      window.electronAPI?.respondCapabilityInvoke?.({requestId,ok:true,result});
    }catch(err){
      window.electronAPI?.respondCapabilityInvoke?.({requestId,ok:false,error:err?.message||String(err)});
    }
  });

  window.DKDSPluginManagerUI?.configure?.({
    openAnalysisPage,
    closeAnalysisPage,
    syncAnalysisPageViewport,
    setStatus
  });

  configureAutomationTests();

  const visualClosure=new URLSearchParams(window.location.search).get('dkdsAutomation')==='visual-closure';
  mark?.(1);
  await window.DKDSPlugins.loadBuiltinEntries(undefined,{startupOnly:!visualClosure});
  mark?.(2);
  // A selected external Theme provider or SUPER must be available before Core
  // resolves first-frame visual/presentation state. Built-in profiles avoid this
  // scan entirely; remaining external packages stay deferred until after paint.
  if(visualClosure||window.DKDSPlugins.startupRequiresExternal?.()){
    mark?.(3);
    await window.DKDSPlugins.loadExternalEntries?.();
    mark?.(4);
  }
  const activated=visualClosure
    ?await window.DKDSPlugins.activateAll()
    :await (window.DKDSPlugins.activateStartup?.(mark?(phase)=>{
      if(phase==='critical-activation-end')mark(5);
      else if(phase==='super-selection-end')mark(6);
    }:undefined)||window.DKDSPlugins.activateAll());
  mark?.(7);
  console.info('[DKDS plugins] activated',activated);
  // Initial capabilities describe the first-paint Core/SUPER set. Once staged
  // plugins finish loading, republish exactly once so LAN/Mobile consumers see
  // the complete registry without making cold start wait for that registry.
  if(!visualClosure&&window.DKDSPlugins.startupState?.().deferredPending){
    let offReady=null;
    offReady=window.DKDSPlugins.events?.on?.('plugins:ready',()=>{offReady?.();void publishCapabilitySnapshot();});
  }
  await publishCapabilitySnapshot();
  mark?.(8);
  if(visualClosure&&window.electronAPI?.diagnosticsCompleteVisualClosure){
    setTimeout(async()=>{
      try{
        const report=await window.DKDSAutomationTests?.run?.();
        await window.electronAPI.diagnosticsCompleteVisualClosure({reportPath:String(report?.saved?.path||'')});
      }catch(err){
        console.error('[DKDS Visual Closure renderer]',err);
        await window.electronAPI.diagnosticsCompleteVisualClosure({error:err?.message||String(err)}).catch(()=>{});
      }
    },250);
  }
  let capabilityPublishTimer=null;
  window.addEventListener('dkds:capabilities-changed',()=>{clearTimeout(capabilityPublishTimer);capabilityPublishTimer=setTimeout(()=>publishCapabilitySnapshot(),0);});
  window.DKDSPlugins.events.on('plugin:state-changed',()=>{
    syncAnalysisPageViewport();
    setTimeout(()=>{publishCapabilitySnapshot();prewarmDedicatedPluginWindows();},0);
  });
  window.DKDSPlugins.events.on('plugin:manager-changed',()=>{syncAnalysisPageViewport();setTimeout(()=>publishCapabilitySnapshot(),0);});
  window.DKDSPlugins.events.on('plugin:prewarm-changed',()=>setTimeout(()=>prewarmDedicatedPluginWindows(),0));
  window.DKDSPlugins.events.on('super:selection-changed',()=>{
    applySuperWorkspace(window.DKDSPlugins.workspace.super());
    syncAnalysisPageViewport();
    setTimeout(()=>prewarmDedicatedPluginWindows(),0);
  });
  window.DKDSPlugins.events.on('super:changed',()=>applySuperWorkspace(window.DKDSPlugins.workspace.super()));
}

module.exports=Object.freeze({configure, capabilitySnapshotForWindows, publishCapabilitySnapshot, openPluginActivityWindow, prewarmDedicatedPluginWindows, cloneAuxSnapshot, applyArtifactDeltaToTab, applyDedicatedActivitySnapshot, applyActivityProjectSnapshot, preparePluginSuperTransition, configureAutomationTests, initializePluginArchitecture, dedicatedPrewarmToken});
