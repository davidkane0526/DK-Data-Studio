'use strict';
// Bounded current-store projection for the native owner broker. No IPC or
// window exports. Never pass serialized plugins, artifact payloads or paths.
const MAX_TABLES=512,MAX_COLUMNS=32,MAX_ROWS=100,MAX_PAGES=512,MAX_WORKFLOWS=128;
const privateColumn=/raw|secret|password|credential|token|apikey|command|response|statusraw/i;
const int=v=>Number.isSafeInteger(v)&&v>=0;
const id=v=>typeof v==='string'&&v.length>0&&new TextEncoder().encode(v).length<=160&&!/[\x00-\x1f\x7f-\x9f]/.test(v);
const label=(v,n)=>Array.from(String(v??'').replace(/[\x00-\x1f\x7f-\x9f]/g,' ')).slice(0,n).join('');
const bounded=(v,n)=>new TextEncoder().encode(JSON.stringify(v)).length<=n;
const numeric=c=>id(c.id)&&!privateColumn.test([c.id,c.key,c.name].join(' '))&&/^(number|float(32|64)|u?int(8|16|32))$/i.test(c.dtype);
function table(header){
 if(!header||!id(header.id)||!int(header.rowCount)||!int(header.revision)||!int(header.lifetime)||header.lifetime<1)return null;
 if(new Set(header.columns.map(c=>c.id)).size!==header.columns.length)return null;
 const columns=header.columns.filter(numeric).slice(0,MAX_COLUMNS).map(c=>({id:c.id,name:label(c.name,120),unit:label(c.unit,32)}));
 if(!columns.length||new Set(columns.map(c=>c.id)).size!==columns.length)return null;
 return {id:header.id,name:label(header.name,120),revision:header.revision,lifetime:header.lifetime,rowCount:header.rowCount,
  omittedColumnCount:header.columns.length-columns.length,columns};
}
function workflows(settings){
 const tests=Array.isArray(settings?.pages)?settings.pages:[],flows=Array.isArray(settings?.routines)?settings.routines:[];
 if(tests.length>MAX_PAGES||flows.length>MAX_WORKFLOWS)return null;
 const map=new Map();
 for(const flow of flows){
  if(!id(flow.id)||map.has(flow.id))return null;
  map.set(flow.id,{id:flow.id,name:label(flow.name||flow.id,120),pages:[]});
 }
 const orphans={id:'unassigned-tests',name:'未分组测试',pages:[]};
 if(map.has(orphans.id))return null;
 const seen=new Set();
 for(const row of tests){
  const kind=label(row.template||row.testType||row.type||row.kind,64);
  if(!id(row.id)||seen.has(row.id)||!kind.trim())return null;
  seen.add(row.id);
  (map.get(row.routineId)||orphans).pages.push({id:row.id,name:label(row.name||row.id,120),testType:kind});
 }
 const out=[...map.values(),...(orphans.pages.length?[orphans]:[])];
 return out.length<=MAX_WORKFLOWS?out:null;
}
function createOwnerProjection({readScope,store,current,settings}){
 const scope=readScope();
 if(!scope||!id(scope.projectId)||!id(scope.tabId)||!int(scope.mount)||scope.mount<1||!current())return null;
 const still=()=>{const now=readScope();return current()&&now?.projectId===scope.projectId&&now?.tabId===scope.tabId&&now?.mount===scope.mount;};
 return Object.freeze({
  watchCommittedTables(notify){
   if(!still()||typeof notify!=='function'||typeof store.onReadOnlyTableCommits!=='function')return null;
   const stop=store.onReadOnlyTableCommits(batch=>{
    // A change notification is only a resync hint. It is never sufficient
    // to attest a page release across the native transport boundary.
    if(still())notify(batch);
   });
   return stop;
  },
  tableHeader(artifactId){
   if(!still()||!id(artifactId))return null;
   const [header]=store.listReadOnlyTableHeaders({id:artifactId,limit:1});
   return still()?table(header):null;
  },
  catalog(){
   if(!still())return null;
   const headers=store.listReadOnlyTableHeaders({limit:MAX_TABLES+1}),flows=workflows(settings());
   if(headers.length>MAX_TABLES||!flows)return null;
   const tables=headers.map(table).filter(Boolean);
   const catalog={projectId:scope.projectId,tables,workflows:flows};
   return still()&&bounded(catalog,256*1024)?catalog:null;
  },
  range({artifactId,revision,start,limit}={}){
   if(!still()||!id(artifactId)||![revision,start,limit].every(int)||limit<1||limit>MAX_ROWS)return null;
   const [header]=store.listReadOnlyTableHeaders({id:artifactId,limit:1}),entry=table(header);
   if(!entry||entry.revision!==revision||start>entry.rowCount)return null;
   const count=Math.min(limit,entry.rowCount-start);
   const cols=count?entry.columns.map(column=>store.readColumnRangeByExactId(artifactId,column.id,{start,limit:count,revision})):[];
   if(!still()||store.artifactRevision(artifactId)!==revision||cols.some((col,i)=>!col||col.owner?.artifactId!==artifactId||col.owner?.columnId!==entry.columns[i].id||col.artifactRevision!==revision||col.start!==start||col.values.length!==count))return null;
   const page={artifactId,revision,start,values:Array.from({length:count},(_,i)=>cols.map(col=>Number.isFinite(col.values[i])?col.values[i]:null))};
   return bounded(page,96*1024)?page:null;
  }
 });
}
module.exports={createOwnerProjection};
