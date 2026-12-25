'use strict';
// Bounded current-store projection for the native owner broker. No IPC or
// window exports. Never pass serialized plugins, artifact payloads or paths.
const MAX_TABLES=512,MAX_COLUMNS=32,MAX_ROWS=100,MAX_PAGES=512,MAX_WORKFLOWS=128;
const privateColumn=/raw|secret|password|credential|token|apikey|command|response|statusraw/i;
const int=v=>Number.isSafeInteger(v)&&v>=0;
const id=v=>typeof v==='string'&&v.length>0&&new TextEncoder().encode(v).length<=160&&!/[\x00-\x1f\x7f-\x9f]/.test(v);
const label=(v,n)=>Array.from(String(v??'').replace(/[\x00-\x1f\x7f-\x9f]/g,' ')).slice(0,n).join('');
const bounded=(v,n)=>new TextEncoder().encode(JSON.stringify(v)).length<=n;
const numericValue=c=>!c.private&&id(c.id)&&/^(number|float(32|64)|u?int(8|16|32))$/i.test(c.dtype);
const numeric=c=>numericValue(c)&&!privateColumn.test([c.id,c.key,c.name].join(' '));
function table(header, select=numeric){
 if(!header||header.private||!id(header.id)||!int(header.rowCount)||!int(header.revision)||!int(header.lifetime)||header.lifetime<1)return null;
 if(new Set(header.columns.map(c=>c.id)).size!==header.columns.length)return null;
 const columns=header.columns.filter(select).slice(0,MAX_COLUMNS).map(c=>({id:c.id,name:label(c.name,120),unit:label(c.unit,32)}));
 if(!columns.length||new Set(columns.map(c=>c.id)).size!==columns.length)return null;
 return {id:header.id,name:label(header.name,120),revision:header.revision,lifetime:header.lifetime,rowCount:header.rowCount,
  omittedColumnCount:header.columns.length-columns.length,columns};
}
// Legacy DKTS instruments marked several protocol-independent scientific
// numbers as role "raw" for plotting. Admit proven public channel keys, not
// opaque "...Raw" status, commands, transport, serial, or private metadata.
const dktsLegacyScientific=new Map([
 ['sequence',''],['timeS','s'],['timeSegment',''],['routineSequence',''],
 ['routineCycle',''],['stageIndex',''],['eventIndex',''],['cycle',''],
 ['xRepeat',''],['pRepeat',''],['xSegment',''],['pSegment',''],
 ['point',''],['pPoint',''],['instrumentSample',''],['corunPmuTimeS','s'],
 ['corunHostBeginS','s'],['corunHostEndS','s'],['corunSlot',''],['corunRunSequence',''],
 ['interleavePoint',''],['pulseChannelSequence',''],['pulseRunSequence',''],['drainVoltageV','V'],
 ['drainCurrentA','A'],['gateVoltageV','V'],['gateCurrentA','A'],['sourceVoltageV','V'],
 ['sourceCurrentA','A'],['bodyVoltageV','V'],['bodyCurrentA','A'],['pulseVoltageV','V'],
 ['pulseCurrentA','A'],['pulseLowVoltageV','V'],['pulseLowCurrentA','A'],['pulseLowTimeS','s'],
 ['xVoltageV','V'],['pVoltageV','V'],['xCurrentA','A'],['pCurrentA','A'],
 ['pundChargeC','C'],['enduranceCycle',''],['peFieldKVcm','kV/cm'],['pePolarizationUCcm2','µC/cm²'],
 ['peWriteV','V'],['peReadConductanceS','S'],['retentionOffsetS','s'],['retentionRead',''],
 ['retentionMeanA','A'],['retentionMeanV','V'],['retentionMeanCount',''],['retentionMeanResistanceOhm','Ohm'],
 ['retentionResistanceOhm','Ohm']
]);
const mappedIv=new Map([['Vd',['V','x']],['Id',['A','y']],['Vg',['V','group']],['sourceLine',['','index']]]);
const sensitive=/rawkxci|(?:^|[^a-z])command|response|serial|credential|password|secret|token|apikey|statusraw|raw(?:status|command|journal|trace)|metadata|settings/i;
const looksLikePathOrSecret=value=>/(?:[a-z][a-z0-9+.-]*:\/\/|[a-z]:[\\/]|\\\\|(?:^|\s)\/(?:[^\s/]+\/)|(?:password|token|api[ _-]?key|secret)\s*[:=]|-----BEGIN )/i.test(String(value??''));
const display=(v,len,fallback)=>looksLikePathOrSecret(v)?fallback:label(v,len)||fallback;
// Only names already eligible for the public workflow index may label a
// result. Match both exact owner-local IDs, never duplicate names, stale
// captured acquisition labels or missing/ambiguous/deleted workflow records.
function resultLabels(settings,headers){
 const wanted=new Set(headers.filter(h=>h?.type?.startsWith('dkts-')&&id(h.workflowScope?.pageId)&&id(h.workflowScope?.routineId)&&
  !looksLikePathOrSecret(h.workflowScope.pageId)&&!looksLikePathOrSecret(h.workflowScope.routineId)).map(h=>h.workflowScope.pageId));
 const result=new Map();
 if(!wanted.size||!Array.isArray(settings?.pages)||!Array.isArray(settings?.routines))return result;
 // The workflow index has the same 50k per-list publication bound. Skip
 // label association for larger catalogs instead of assuming uniqueness.
 if(settings.pages.length>50000||settings.routines.length>50000)return result;
 const tests=new Map(),flows=new Map();
 for(const row of settings.pages){
  if(!wanted.has(row?.id))continue;
  if(tests.has(row.id)){tests.set(row.id,null);continue;}
  tests.set(row.id,row);
 }
 const routines=new Set([...tests.values()].filter(Boolean).map(row=>row.routineId));
 for(const row of settings.routines){
  if(!routines.has(row?.id))continue;
  if(flows.has(row.id)){flows.set(row.id,null);continue;}
  flows.set(row.id,row);
 }
 for(const header of headers){
  if(!header?.type?.startsWith('dkts-')||!wanted.has(header.workflowScope?.pageId))continue;
  const scope=header.workflowScope,test=tests.get(scope.pageId),flow=flows.get(scope.routineId);
  if(!test||!flow||test.routineId!==scope.routineId||!id(flow.id)||looksLikePathOrSecret(flow.id)||
    !display(test.template||test.testType||test.type||test.kind,64,'').trim())continue;
  const title=display(test.name||test.id,76,'未命名测试');
  const routine=display(flow.name||flow.id,34,'未命名流程');
  result.set(header.id,label(routine+' · '+title+' · 4200A',120));
 }
 return result;
}
function publicHeader(header,resultName) {
 if(!header||header.type==='unsupported'||sensitive.test(header.id)||looksLikePathOrSecret(header.id))return null;
 const dkts=header.type.startsWith('dkts-');
 const projected=table({...header,name:dkts?(resultName||'4200A 数值表'):'导入 I–V 表',columns:header.columns.map(c=>{
   const iv=mappedIv.get(c.key);
   const allowed=dkts?(dktsLegacyScientific.has(c.key)&&dktsLegacyScientific.get(c.key)===c.unit)||(header.type==='dkts-committed'&&c.publicMeasurement===true):
     header.type==='legacy-iv'&&iv?.[0]===c.unit&&iv?.[1]===c.role;
   if(c.private||!allowed||sensitive.test([c.id,c.key,c.name,c.unit].join(' '))||
     looksLikePathOrSecret(c.id)||looksLikePathOrSecret(c.key)||looksLikePathOrSecret(c.unit))return {...c,dtype:'private'};
   return {...c,name:display(c.name,120,'测量通道')};
 })},numericValue);
 return projected?{...projected,classification:header.type}:null;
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
function workflowCursor(settings,{offset=0,revision=null}={}){
 if(!int(offset)||offset>100000||offset!==0&&revision===null||revision!==null&&!int(revision))return null;
 const tests=Array.isArray(settings?.pages)?settings.pages:[],flows=Array.isArray(settings?.routines)?settings.routines:[];
 const accepted=new Map(),ordered=[],seen=new Set();
 let omitted=Math.max(0,flows.length-50000)+Math.max(0,tests.length-50000);
 for(const flow of flows.slice(0,50000)){
  if(!id(flow?.id)||looksLikePathOrSecret(flow.id)||accepted.has(flow.id)){omitted++;continue;}
  const row={workflowId:flow.id,workflowName:display(flow.name||flow.id,120,'未命名流程'),pages:[]};
  accepted.set(flow.id,row);ordered.push(row);
 }
 const unknown={workflowId:'unassigned-tests',workflowName:'未分组测试',pages:[]};
 for(const test of tests.slice(0,50000)){
  const kind=display(test?.template||test?.testType||test?.type||test?.kind,64,'');
  if(!id(test?.id)||looksLikePathOrSecret(test.id)||seen.has(test.id)||!kind.trim()){omitted++;continue;}
  seen.add(test.id);
  (accepted.get(test.routineId)||unknown).pages.push({id:test.id,name:display(test.name||test.id,120,'未命名测试'),testType:kind});
 }
 if(unknown.pages.length){
  if(accepted.has(unknown.workflowId)){omitted+=unknown.pages.length;}
  else ordered.push(unknown);
 }
 let count=0,stamp=2166136261;
 const digest=value=>{
  for(const ch of JSON.stringify(value))stamp=Math.imul(stamp^ch.codePointAt(0),16777619)>>>0;
 };
 digest(omitted);
 const rows=[];
 for(const flow of ordered){
  digest([flow.workflowId,flow.workflowName]);
  for(const test of flow.pages.length?flow.pages:[null]){
   digest(test);
   if(count>=offset&&rows.length<32)rows.push({workflowId:flow.workflowId,workflowName:flow.workflowName,test});
   count++;
  }
 }
 if(offset>count||revision!==null&&revision!==stamp)return null;
 const end=offset+rows.length;
 return {revision:stamp,offset,total:count,omitted,nextOffset:end<count?end:null,rows};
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
  // Candidate for a separately approved whole-current-project mode only.
  // Cursor positions count scanned entries, not visible entries.
  committedIndexPage(request={}){
   if(!still()||typeof store.readOnlyTableIndexPage!=='function')return null;
   const page=store.readOnlyTableIndexPage(request);
   if(!still()||!page)return null;
   if(page.unavailable)return {unavailable:'index-limit',revision:page.revision,total:page.total};
   const tables=labelledHeaders(page.entries);
   const result={projectId:scope.projectId,revision:page.revision,total:page.total,offset:page.offset,
     nextOffset:page.nextOffset,omittedTableCount:page.entries.length-tables.length,
     legacyTableCount:tables.filter(t=>['dkts-legacy','legacy-iv'].includes(t.classification)).length,tables};
   return still()&&bounded(result,256*1024)?result:null;
  },
  publicTableHeader(artifactId){
   if(!still()||!id(artifactId))return null;
   // Row authority is independent of mutable presentation labels. Keep
   // this immutable acquisition header stable before/after native range read.
   const head=publicHeader(store.readOnlyCommittedTableCandidate?.(artifactId));
   return still()?head:null;
  },
  publicTableRange(query){
   if(!still()||!query)return null;
   const entry=publicHeader(store.readOnlyCommittedTableCandidate?.(query.artifactId));
   return entry?.lifetime===query.lifetime?readRange(query,entry):null;
  },
  workflowIndex(cursor={}){
   if(!still())return null;
   const page=workflowCursor(settings(),cursor);
   const result=page?{projectId:scope.projectId,...page}:null;
   return result&&still()&&bounded(result,256*1024)?result:null;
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
   const tables=headers.map(header=>table(header)).filter(Boolean);
   const catalog={projectId:scope.projectId,tables,workflows:flows};
   return still()&&bounded(catalog,256*1024)?catalog:null;
  },
  range(query={}){
   if(!still()||!id(query.artifactId))return null;
   const [header]=store.listReadOnlyTableHeaders({id:query.artifactId,limit:1});
   return readRange(query,table(header));
  }
 });
 function labelledHeaders(headers){
   // A failed/expired workflow read must not suppress independently valid
   // numerical tables. Scope is checked again by each caller.
   let labels;
   try{labels=headers.some(h=>h?.workflowScope)?resultLabels(settings(),headers):new Map();}
   catch{labels=new Map();}
   return headers.map(header=>publicHeader(header,labels.get(header?.id))).filter(Boolean);
 }
 function readRange({artifactId,revision,start,limit}={},entry){
   if(!still()||!id(artifactId)||![revision,start,limit].every(int)||limit<1||limit>MAX_ROWS)return null;
   if(!entry||entry.revision!==revision||start>entry.rowCount)return null;
   const count=Math.min(limit,entry.rowCount-start);
   const cols=count?entry.columns.map(column=>store.readColumnRangeByExactId(artifactId,column.id,{start,limit:count,revision})):[];
   if(!still()||store.artifactRevision(artifactId)!==revision||cols.some((col,i)=>!col||col.owner?.artifactId!==artifactId||col.owner?.columnId!==entry.columns[i].id||col.artifactRevision!==revision||col.start!==start||col.values.length!==count))return null;
   const page={artifactId,revision,start,values:Array.from({length:count},(_,i)=>cols.map(col=>Number.isFinite(col.values[i])?col.values[i]:null))};
   return bounded(page,96*1024)?page:null;
 }
}
module.exports=Object.freeze({createOwnerProjection});
