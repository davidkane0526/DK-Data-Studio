'use strict';
const {$, state}=require('./context');
const {diffArtifactRows, pushArtifactDeltaToActivityWindows, setStatus, snapshotArtifactRows}=require('./foundation');
let deps=null;
function configure(next){deps=next;return module.exports;}
const activeProjectTab=(...args)=>deps.projectTabs.activeProjectTab(...args);
const captureActiveProjectTab=(...args)=>deps.projectTabs.captureActiveProjectTab(...args);
const projectHistorySnapshot=(...args)=>deps.projectTabs.projectHistorySnapshot(...args);
const recordProjectHistory=(...args)=>deps.projectTabs.recordProjectHistory(...args);
const dataConsumerTargets=(...args)=>deps.imports.dataConsumerTargets(...args);
const openImportWorkbench=(...args)=>deps.imports.openImportWorkbench(...args);
const refreshOpenAnalysisPage=(...args)=>deps.workspace.refreshOpenAnalysisPage(...args);
const renderAll=(...args)=>deps.workspace.renderAll(...args);
const systemRedo=(...args)=>deps.docks.systemRedo(...args);
const systemUndo=(...args)=>deps.docks.systemUndo(...args);
const publishCapabilitySnapshot=(...args)=>deps.windows.publishCapabilitySnapshot(...args);

async function importFiles(){
  openImportWorkbench();
}

// Deliberately build replay closures here, outside the transaction frame:
// neither a source column snapshot nor the outgoing plugin event is history.
function columnHistoryEntry(tab,projectId,change,label){
  const replay=forward=>{
    if(!tab||activeProjectTab()!==tab||tab.projectId!==projectId)return false;
    const store=state.artifactStore;
    if(!store?.replayColumnChange(change,forward))return false;
    if(state.artifactStore===store&&activeProjectTab()===tab){
      const delta={upserts:[store.get(change.artifactId)],removedIds:[]};
      publishOwnerArtifactDelta(store,delta,forward?'history-column-transaction-redo':'history-column-transaction-undo');
    }
    return true;
  };
  return {label,metadata:{kind:'artifact',operation:'column-transaction',artifactId:change.artifactId,columnId:change.columnId},
    undo:()=>replay(false),redo:()=>replay(true)};
}

function assertMainWritable(){if(state.mainHotUpdateHeld||state.mainHotUpdateStaged)throw Error('主工作区正在热更新。');}
function artifactHostApi(){
  const emit=payload=>{
    const store=state.artifactStore;
    window.DKDSPlugins?.events?.emit?.('data:artifacts-changed',payload);
    const collect=(entry,out={upserts:[],removedIds:[]})=>{
      if(!entry)return out;
      if(entry.type==='batch'){for(const child of entry.events||entry.changes||[])collect(child,out);return out;}
      if((entry.type==='add'||entry.type==='upsert'||entry.type==='publish')&&entry.artifact?.id)out.upserts.push(entry.artifact);
      else if(entry.type==='remove'&&entry.id)out.removedIds.push(String(entry.id));
      else if(entry.type==='clear')out.removedIds.push(...(entry.ids||[]).map(String));
      return out;
    };
    if(state.artifactStore!==store)return;
    const delta=collect(payload);pushArtifactDeltaToActivityWindows(delta,`artifact-${String(payload?.type||'change')}`);
  };
  const transactColumn=(buffer,mutate,options={})=>{
    const store=state.artifactStore,tab=activeProjectTab(),projectId=tab?.projectId;
    const captured=options?.history===false?null:{};
    const result=store?.transactColumn?.(buffer,mutate,options,captured);
    if(!result?.changed)return result;
    if(captured?.change&&tab?.projectId===projectId&&tab?.artifactStore===store){
      const label=String(options?.label||`修改数据列 · ${buffer.owner.columnKey||buffer.owner.columnId}`);
      recordProjectHistory(columnHistoryEntry(tab,projectId,captured.change,label),tab);
    }
    if(state.artifactStore===store&&activeProjectTab()===tab)emit({type:'upsert',artifact:store.get(result.artifactId),columnTransaction:true});
    return result;
  };
  const api={
    hasProtectedAcquisition:id=>state.artifactStore?.hasProtectedAcquisition?.(id)===true,
    list:options=>state.artifactStore?.list?.(options)||[],listMetadata:options=>state.artifactStore?.listMetadata?.(options)||[],revision:kind=>state.artifactStore?.revision?.(kind)||0,artifactRevision:id=>state.artifactStore?.artifactRevision?.(id)||0,columnRevision:(id,ref)=>state.artifactStore?.columnRevision?.(id,ref)||0,fingerprint:id=>state.artifactStore?.fingerprint?.(id)||'',get:id=>state.artifactStore?.get?.(id)||null,
    columnMetadata:id=>state.artifactStore?.columnMetadata?.(id)||null,readColumnRange:(id,ref,options)=>state.artifactStore?.readColumnRange?.(id,ref,options)||null,columnBuffer:(id,ref)=>state.artifactStore?.columnBuffer?.(id,ref)||null,transactColumn,
    parents:id=>state.artifactStore?.parents?.(id)||[],children:id=>state.artifactStore?.children?.(id)||[],lineage:id=>state.artifactStore?.lineage?.(id)||null,
    add:(artifact,options)=>{assertMainWritable();const id=state.artifactStore.add(artifact,options);emit({type:'add',artifact:state.artifactStore.get(id)});return id;},
    upsert:artifact=>{assertMainWritable();const id=state.artifactStore.upsert(artifact);emit({type:'upsert',artifact:state.artifactStore.get(id)});return id;},
    publish:(artifact,options={},origin=null)=>{const result=state.artifactStore.publish?.(artifact,options,origin)||{id:state.artifactStore.upsert(artifact),changed:true};if(result.changed)emit({type:'publish',artifact:state.artifactStore.get(result.id)});return result;},
    batch:fn=>{const events=[];const batchApi={...api,add:(artifact,options)=>{assertMainWritable();const id=state.artifactStore.add(artifact,options);events.push({type:'add',artifact:state.artifactStore.get(id)});return id;},upsert:artifact=>{assertMainWritable();const id=state.artifactStore.upsert(artifact);events.push({type:'upsert',artifact:state.artifactStore.get(id)});return id;},publish:(artifact,options={})=>{assertMainWritable();const result=state.artifactStore.publish?.(artifact,options)||{id:state.artifactStore.upsert(artifact),changed:true};if(result.changed)events.push({type:'publish',artifact:state.artifactStore.get(result.id)});return result;},transactColumn:(buffer,mutate,options={})=>{assertMainWritable();const result=state.artifactStore.transactColumn(buffer,mutate,options);if(result.changed)events.push({type:'upsert',artifact:state.artifactStore.get(result.artifactId),columnTransaction:true});return result;},remove:id=>{assertMainWritable();const ok=state.artifactStore.remove(id);if(ok)events.push({type:'remove',id});return ok;}};const result=state.artifactStore.batch?state.artifactStore.batch(()=>fn?.(batchApi)):fn?.(batchApi);if(events.length)emit({type:'batch',events});return result;},
    remove:id=>{assertMainWritable();const ok=state.artifactStore.remove(id);if(ok)emit({type:'remove',id});return ok;},serialize:()=>window.DKDSData.serializeStore(state.artifactStore,{includeTransient:false})
  };for(const key of ['add','upsert','publish','transactColumn','batch','remove']){const fn=api[key];api[key]=(...args)=>{assertMainWritable();return fn(...args);};}return api;
}

function commitOwnerArtifactMutation(beforeRows,type='project-history'){assertMainWritable();
  const store=state.artifactStore,delta=diffArtifactRows(beforeRows,snapshotArtifactRows());
  return publishOwnerArtifactDelta(store,delta,type);
}
function publishOwnerArtifactDelta(store,delta,type){
  if(delta.upserts.length||delta.removedIds.length){
    window.DKDSPlugins?.events?.emit?.('data:artifacts-changed',{type,artifactDelta:delta,artifacts:snapshotArtifactRows()});
    // The event can synchronously activate another project. Never broadcast
    // the source project's delta under that tab's ID.
    if(state.artifactStore!==store)return delta;
    pushArtifactDeltaToActivityWindows(delta,type);
  }
  const tab=activeProjectTab();if(tab)tab.artifactStore=state.artifactStore;void publishCapabilitySnapshot();renderAll();refreshOpenAnalysisPage();captureActiveProjectTab();return delta;
}
function applyArtifactHistoryPatch(patch={},type='history-artifact',check=null,record=null){assertMainWritable();
  const before=snapshotArtifactRows(),store=state.artifactStore;
  const upserts=Array.isArray(patch.upserts)?patch.upserts:[],removedIds=Array.isArray(patch.removedIds)?patch.removedIds:[];
  store?.batch?.(api=>{
    for(const id of removedIds){check?.(id);api.remove?.(String(id));}
    for(const artifact of upserts)if(artifact?.id){check?.(artifact.id);api.upsert?.(window.DKDSData.deepClone(artifact));}
    // Store subscribers may switch tabs synchronously. Commit the guarded
    // undo entry inside this same batch, before subscriber notifications.
    if(record){check();record();}
  });
  if(store===state.artifactStore)commitOwnerArtifactMutation(before,type);
  return true;
}
function snapshotProjectDataState(){return {artifacts:snapshotArtifactRows().map(window.DKDSData.deepClone)};}
function restoreProjectDataState(snapshot,type='history-data-restore'){assertMainWritable();
  const before=snapshotArtifactRows();state.artifactStore=window.DKDSData.createStore((snapshot?.artifacts||[]).map(window.DKDSData.deepClone));commitOwnerArtifactMutation(before,type);return true;
}
function projectArtifactSnapshotApi(){
  // The optional scope is a precondition on the active owner, never a tab lookup.
  // Store revisions can repeat after replacement or A → B → A remounts.
  const mounts=new WeakMap();
  let serial=0;
  function revision(scope){
    const store=state.artifactStore;
    if(!scope)return Number(store?.revision?.()||0);
    const tab=activeProjectTab();
    if(!tab||!store||tab.id!==scope.projectTabId||tab.projectId!==scope.projectId||tab.artifactStore!==store)return null;
    let mount=mounts.get(store);
    if(!mount?.current()){
      mount={id:++serial,current:deps.projectTabs.captureProjectScope()};
      mounts.set(store,mount);
    }
    return mount.id+':'+store.revision();
  }
  return {
    revision,
    list(options={}){
      if(options?.scope&&(!options.version||options.version!==revision(options.scope)))return null;
      return (state.artifactStore?.list?.({includeTransient:options?.includeTransient!==false})||[]).map(row=>window.DKDSData.deepClone(row));
    },
    get:id=>{const row=state.artifactStore?.get?.(String(id||''));return row?window.DKDSData.deepClone(row):null;}
  };
}

function projectHistoryHostApi(){
  return {state:()=>projectHistorySnapshot(),undo:()=>systemUndo(),redo:()=>systemRedo(),
    commitArtifactMutation:payload=>commitArtifactMutation(payload)};
}
function commitArtifactMutation(payload={},check=null){assertMainWritable();
  const label=String(payload.label||'数据对象修改');
  const before=payload.before&&typeof payload.before==='object'?payload.before:{upserts:[],removedIds:[]};
  const after=payload.after&&typeof payload.after==='object'?payload.after:{upserts:[],removedIds:[]};
  const tab=check&&activeProjectTab(),id=tab?.projectId;
  // A committed change can be undone after a normal reactivation of its
  // own tab. Never apply an inactive owner's history into the visible one.
  const replay=(patch,type)=>(!tab||(activeProjectTab()===tab&&tab.projectId===id))&&applyArtifactHistoryPatch(patch,type);
  const record=()=>recordProjectHistory({label,metadata:{kind:'artifact'},
    undo:()=>replay(before,'history-artifact-undo'),redo:()=>replay(after,'history-artifact-redo')});
  applyArtifactHistoryPatch(after,'history-artifact-commit',check,check?record:null);
  if(!check)record();
  return {updated:true,state:projectHistorySnapshot()};
}

function captureWorkflowScope(){
  const current=deps.projectTabs.captureProjectScope(),store=state.artifactStore,revision=store?.revision();
  // A later write or deletion of the same output ID wins. An unrelated
  // project edit does not invalidate the detached inputs of this run.
  const changed=id=>store.artifactRevision(id)>revision;
  function publish(rows,label,check){assertMainWritable();
    if(!rows.length)return;
    check();
    const history=deps.projectTabs.activeProjectHistory();
    if(!history||history.isApplying())throw new Error('Project history is unavailable or busy.');
    const D=window.DKDSData,before={upserts:[],removedIds:[]},staged=new Map();
    // Validate the entire set before the first write. Store.batch defers
    // notifications, but it is not a rollback mechanism.
    for(const row of rows){
      if(!row.id)throw new Error('Artifact id is required.');
      check(row.id);
      const artifact=D.rehydrateArtifact(row),valid=D.validateArtifact(artifact);
      if(!valid.ok)throw new Error(valid.errors.join(' '));
      if(staged.has(artifact.id)){
        if(D.fingerprintArtifact(staged.get(artifact.id))!==D.fingerprintArtifact(artifact))throw new Error('Conflicting workflow output IDs.');
        continue;
      }
      staged.set(artifact.id,artifact);
      const previous=store.get(artifact.id);
      if(previous)before.upserts.push(previous);else before.removedIds.push(artifact.id);
    }
    check();
    commitArtifactMutation({label,before,after:{upserts:[...staged.values()]}},check);
  }
  return {current,changed,publish};
}

function dataSourceHostApi(){
  const assignmentsFor=value=>value?.metadata&&Object.prototype.hasOwnProperty.call(value.metadata,'dataAssignments')?(Array.isArray(value.metadata.dataAssignments)?value.metadata.dataAssignments.map(String).filter(Boolean):[]):['*'];
  const matchesConsumer=(value,consumer)=>{const id=String(consumer||'').trim();if(!id)return true;const rows=assignmentsFor(value);return rows.includes('*')||rows.includes(id);};
  const sameStringSet=(a,b)=>{const left=[...new Set((a||[]).map(String))].sort(),right=[...new Set((b||[]).map(String))].sort();return left.length===right.length&&left.every((value,index)=>value===right[index]);};
  const sourceArtifacts=()=> (state.artifactStore?.list?.({includeTransient:true})||[]).filter(a=>a?.metadata?.importedSource===true);
  const acquisitionFor=artifact=>window.DKDSData?.acquisitionMetadata?.(artifact)||{};
  const descriptor=(artifact,acquisition=acquisitionFor(artifact))=>{return {path:String(artifact?.metadata?.seriesPath||artifact.id),name:String(artifact.name||artifact.id),sourcePath:String(artifact?.source?.path||''),sourceName:String(artifact?.source?.name||artifact.name||''),vg:Number.isFinite(Number(artifact?.metadata?.vg))?Number(artifact.metadata.vg):null,points:Number(artifact?.rowCount||artifact?.length)||0,excluded:artifact?.metadata?.excluded===true,assignments:assignmentsFor(artifact),semanticType:String(artifact?.semanticType||artifact?.metadata?.dataType||''),kind:String(artifact.kind||''),importerId:String(artifact?.metadata?.importerId||''),artifactId:String(artifact.id),...(Object.keys(acquisition).length?{acquisition}:{})};};
  function list(options={}){
    const consumer=options?.consumer||options?.pluginId,store=state.artifactStore;
    // A source descriptor does not own data rows. Reuse the store's detached
    // metadata snapshot, not list() which materializes every Artifact's payload.
    const catalog=store?.listMetadata?.({includeTransient:true});
    if(!Array.isArray(catalog))return sourceArtifacts().filter(a=>matchesConsumer(a,consumer)).map(artifact=>descriptor(artifact));
    return catalog.filter(a=>a?.metadata?.importedSource===true&&matchesConsumer(a,consumer)).map(row=>{
      // The data model owns count metadata; the host need not know which kinds
      // carry it. Zero is a real count. If no count is supplied, read only
      // this visible object to preserve kinds with a private count.
      const counted=Object.hasOwn(row,'rowCount')||Object.hasOwn(row,'length');
      return counted?descriptor(row,{...row.acquisition}):descriptor(store.get?.(row.id)||row);
    });
  }
  const acquisitionOrder=(options={})=>{
    const requested=Array.isArray(options?.artifactIds)?new Set(options.artifactIds.map(String).filter(Boolean)):null;
    const rows=sourceArtifacts().filter(artifact=>!requested||requested.has(String(artifact.id))).map(artifact=>{
      const acquisition=acquisitionFor(artifact),sequenceIndex=Number.isInteger(acquisition.sequenceIndex)?acquisition.sequenceIndex:null,parentSequenceIndex=Number.isInteger(acquisition.parentSequenceIndex)?acquisition.parentSequenceIndex:null;
      const provenance=['source','import-batch','unknown'].includes(acquisition.provenance)?acquisition.provenance:(sequenceIndex===null?'unknown':'source');
      return {artifactId:String(artifact.id),runId:String(acquisition.runId||''),sequenceIndex,timestamp:String(acquisition.timestamp||''),...(parentSequenceIndex===null?{}:{parentSequenceIndex}),provenance};
    });
    const time=value=>{const n=Date.parse(String(value||''));return Number.isFinite(n)?n:Number.POSITIVE_INFINITY;};
    rows.sort((a,b)=>String(a.runId).localeCompare(String(b.runId))||((a.sequenceIndex??Number.POSITIVE_INFINITY)-(b.sequenceIndex??Number.POSITIVE_INFINITY))||(time(a.timestamp)-time(b.timestamp))||String(a.artifactId).localeCompare(String(b.artifactId)));
    return rows;
  };
  const locate=ref=>{const row=ref&&typeof ref==='object'?ref:{path:ref},id=String(row?.artifactId||''),path=String(row?.path||''),sourcePath=String(row?.sourcePath||'');let exact=sourceArtifacts().filter(a=>(id&&String(a.id)===id)||(path&&(String(a.id)===path||String(a?.metadata?.seriesPath||'')===path)));if(exact.length)return exact;if(sourcePath)return sourceArtifacts().filter(a=>String(a?.source?.path||'')===sourcePath);return [];};
  const commit=(type,artifacts=[])=>{const changed=(artifacts||[]).map(row=>state.artifactStore?.get?.(row?.id)).filter(Boolean),delta={upserts:changed,removedIds:[]};window.DKDSPlugins?.events?.emit?.('data:artifacts-changed',{type,sourcePath:String(changed[0]?.source?.path||artifacts[0]?.source?.path||''),artifactDelta:delta,artifacts:state.artifactStore?.list?.({includeTransient:true})||[]});pushArtifactDeltaToActivityWindows(delta,type);void publishCapabilitySnapshot();renderAll();refreshOpenAnalysisPage();captureActiveProjectTab();return list();};
  return {list,acquisitionOrder,targets:()=>dataConsumerTargets(),
    setAssignments(ref,pluginIds=[]){assertMainWritable();const ids=[...new Set((Array.isArray(pluginIds)?pluginIds:[]).map(String).map(x=>x.trim()).filter(Boolean))],historyRef=window.DKDSData.deepClone(ref),artifacts=locate(ref);if(!artifacts.length)return {updated:false,sources:list()};const previous=assignmentsFor(artifacts[0]);if(sameStringSet(previous,ids))return {updated:false,assignments:[...previous],sources:list()};state.artifactStore?.batch?.(api=>artifacts.forEach(a=>api.upsert?.({...a,metadata:{...(a.metadata||{}),dataAssignments:[...ids]}})));commit('source-assignments',artifacts);recordProjectHistory({label:`数据用途 · ${artifacts[0].name||artifacts[0].id}`,metadata:{kind:'data-source',operation:'assignments'},undo:()=>dataSourceHostApi().setAssignments(historyRef,previous),redo:()=>dataSourceHostApi().setAssignments(historyRef,ids)});setStatus(ids.length?`已更新数据用途：${artifacts[0].name||artifacts[0].id}`:`已设为仅数据中心：${artifacts[0].name||artifacts[0].id}`);return {updated:true,assignments:[...ids],sources:list()};},
    rename(ref,label){assertMainWritable();const name=String(label||'').trim();if(!name)return {updated:false,sources:list()};const historyRef=window.DKDSData.deepClone(ref),artifacts=locate(ref);if(!artifacts.length)return {updated:false,sources:list()};const previous=String(artifacts[0].name||artifacts[0].id);if(previous===name)return {updated:false,sources:list()};state.artifactStore?.batch?.(api=>artifacts.forEach((a,index)=>api.upsert?.({...a,name:index?a.name:name})));commit('source-rename',artifacts);recordProjectHistory({label:`修改数据标签 · ${name}`,metadata:{kind:'data-source',operation:'rename'},undo:()=>dataSourceHostApi().rename(historyRef,previous),redo:()=>dataSourceHostApi().rename(historyRef,name)});setStatus(`源数据标签已修改为：${name}`);return {updated:true,sources:list()};},
    setExcluded(ref,value=true){assertMainWritable();const historyRef=window.DKDSData.deepClone(ref),artifacts=locate(ref);if(!artifacts.length)return {updated:false,sources:list()};const previous=artifacts[0]?.metadata?.excluded===true;if(previous===!!value)return {updated:false,excluded:previous,sources:list()};state.artifactStore?.batch?.(api=>artifacts.forEach(a=>api.upsert?.({...a,metadata:{...(a.metadata||{}),excluded:!!value}})));commit('source-exclude',artifacts);recordProjectHistory({label:`${value?'排除':'恢复'}数据 · ${artifacts[0].name||artifacts[0].id}`,metadata:{kind:'data-source',operation:'exclude'},undo:()=>dataSourceHostApi().setExcluded(historyRef,previous),redo:()=>dataSourceHostApi().setExcluded(historyRef,!!value)});setStatus(`${value?'已排除':'已恢复'}源数据：${artifacts[0].name||artifacts[0].id}`);return {updated:true,excluded:!!value,sources:list()};},
    remove(refs){assertMainWritable();const requested=Array.isArray(refs)?refs:[refs],historyBefore=snapshotProjectDataState(),roots=[...new Map(requested.flatMap(ref=>locate(ref)).map(a=>[a.id,a])).values()],removeIds=new Set();for(const root of roots){for(const child of (state.artifactStore?.lineage?.(root.id)?.descendants||[]))if(child?.id)removeIds.add(String(child.id));if(root?.id)removeIds.add(String(root.id));}if(removeIds.size)state.artifactStore?.batch?.(api=>{for(const id of [...removeIds].reverse())api.remove?.(id);});const tab=activeProjectTab();if(tab)tab.artifactStore=state.artifactStore;if(roots.length){const delta={upserts:[],removedIds:[...removeIds]};window.DKDSPlugins?.events?.emit?.('data:artifacts-changed',{type:'source-remove',removed:roots.map(row=>row.id),removedArtifactIds:[...removeIds],artifactDelta:delta,artifacts:state.artifactStore?.list?.({includeTransient:true})||[]});pushArtifactDeltaToActivityWindows(delta,'source-remove');void publishCapabilitySnapshot();renderAll();refreshOpenAnalysisPage();captureActiveProjectTab();const historyAfter=snapshotProjectDataState();recordProjectHistory({label:`删除 ${roots.length} 个源数据对象`,metadata:{kind:'data-source',operation:'remove'},undo:()=>restoreProjectDataState(historyBefore,'history-source-remove-undo'),redo:()=>restoreProjectDataState(historyAfter,'history-source-remove-redo')});setStatus(`已移除 ${roots.length} 个源数据对象。`);}return {removed:roots.map(a=>({path:a?.metadata?.seriesPath||a.id,name:a.name,sourcePath:a?.source?.path||''})),removedArtifactIds:[...removeIds],sources:list()};}
  };
}

function pluginUiContext(){
  return {
    activityId:window.DKDSPlugins?.activities?.active?.()||null,
    state,
    projectPath:state.projectPath,
    artifacts:state.artifactStore,
    platform:window.DKDSPlatform?.profile||null
  };
}

module.exports=Object.freeze({configure, importFiles, artifactHostApi, commitOwnerArtifactMutation, applyArtifactHistoryPatch, snapshotProjectDataState, restoreProjectDataState, projectArtifactSnapshotApi, projectHistoryHostApi, captureWorkflowScope, dataSourceHostApi, pluginUiContext});
