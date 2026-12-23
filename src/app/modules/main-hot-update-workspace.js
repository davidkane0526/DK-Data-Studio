'use strict';
// Read-only exact all-tab checkpoint. A route-only witness retains store
// references/revisions without cloning data; main recreation materializes
// one isolated snapshot only after all cooperative leases have been held.
const clone=v=>JSON.parse(JSON.stringify(v));
const sameJson=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function capture({readTabs,readActive,readActivity,readRow,serializeData,full=false}){
 const refs=readTabs().slice(),activeTabId=readActive(),activityId=readActivity();
 if(!refs.length||!refs.some(tab=>tab.id===activeTabId))return null;
 const rows=refs.map(tab=>{
  const row=readRow(tab);
  if(!row||!row.id||!row.projectId||!row.store||!Number.isSafeInteger(row.artifactRevision)||row.artifactRevision<0)return null;
  if(full&&(row.unsettledImport||row.unsettledHistory))return null;
  const metadata=clone({id:row.id,projectId:row.projectId,title:row.title,projectPath:row.projectPath??null,dirty:!!row.dirty,
    mainView:row.mainView,pluginState:row.pluginState,host:row.host,artifactRevision:row.artifactRevision,savedProject:full?(row.savedProject??null):null});
  return {tab,store:row.store,metadata,savedProjectRef:row.savedProject,fullData:full?clone(serializeData(row.store)):null};
 });
 if(rows.some(row=>!row)||new Set(rows.map(row=>row.metadata.id)).size!==rows.length||new Set(rows.map(row=>row.metadata.projectId)).size!==rows.length)return null;
 function verify(){
  const current=readTabs();
  if(readActive()!==activeTabId||readActivity()!==activityId||current.length!==refs.length||current.some((tab,i)=>tab!==refs[i]))return false;
  return rows.every(({tab,store,metadata,savedProjectRef,fullData})=>{
   const row=readRow(tab);if(!row||row.store!==store||row.savedProject!==savedProjectRef||full&&(row.unsettledImport||row.unsettledHistory))return false;
   return (!full||sameJson(fullData,serializeData(store)))&&sameJson(metadata,{id:row.id,projectId:row.projectId,title:row.title,projectPath:row.projectPath??null,dirty:!!row.dirty,
    mainView:row.mainView,pluginState:row.pluginState,host:row.host,artifactRevision:row.artifactRevision,savedProject:full?(row.savedProject??null):null});
  });
 }
 const tabs=rows.map(row=>full?{...row.metadata,dataModel:clone(row.fullData)}:{id:row.metadata.id,projectId:row.metadata.projectId,artifactRevision:row.metadata.artifactRevision});
 if(!verify())return null;
 return Object.freeze({tabs,verify,snapshot:full?{schema:1,activeTabId,activityId,tabs}:null});
}
// Restore into a FRESH isolated renderer only; caller must validate native
// candidate ticket/digest and ensure old main remains leased. No save/write.
function restore(snapshot,{makeTab,restoreStore,fresh,install}){
 if(!fresh()||snapshot?.schema!==1||typeof snapshot.activeTabId!=='string'||!Array.isArray(snapshot.tabs)||!snapshot.tabs.length||
 !snapshot.tabs.some(tab=>tab.id===snapshot.activeTabId)||new Set(snapshot.tabs.map(tab=>tab.id)).size!==snapshot.tabs.length||
 new Set(snapshot.tabs.map(tab=>tab.projectId)).size!==snapshot.tabs.length)throw Error('Main workspace candidate snapshot invalid.');
 const tabs=snapshot.tabs.map(row=>{
  if(!row?.id||!row.projectId||!row.dataModel||!row.pluginState||!row.host||row.host.projectId!==row.projectId||
     !Number.isSafeInteger(row.artifactRevision)||row.artifactRevision<0)throw Error('Main workspace tab checkpoint invalid.');
  const tab=makeTab(row.title),data=clone(row.dataModel);
  return Object.assign(tab,{id:row.id,projectId:row.projectId,title:row.title,projectPath:row.projectPath??null,dirty:!!row.dirty,
    mainView:clone(row.mainView),pluginState:clone(row.pluginState),aiWorkspace:row.host.aiWorkspace?clone(row.host.aiWorkspace):undefined,
    savedProject:row.savedProject?clone(row.savedProject):null,artifactStore:restoreStore(data)});
 });
 if(!fresh())throw Error('Main workspace candidate is no longer isolated.');
 return install(tabs,snapshot.activeTabId,snapshot.activityId)===true;
}
module.exports=Object.freeze({capture,restore});
