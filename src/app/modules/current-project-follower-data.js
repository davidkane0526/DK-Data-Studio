'use strict';
// Desktop-owner projection only. Not a renderer global, IPC command or LAN route.
const TYPES=new Set(['number','float64','float32','int32','uint32','int16','uint16','int8','uint8']);
const MAX_COLUMNS=32, MAX_ROWS=100, MAX_TABLES=512, MAX_WORKFLOWS=128, MAX_PAGES=512;
const id=value=>typeof value==='string'&&value.length>0&&value.length<=160&&!/[\u0000-\u001f\u007f-\u009f]/.test(value);
const label=(value,max=120)=>(typeof value==='string'?value:'').replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').slice(0,max);
const int=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
function createCurrentProjectFollowerData(currentOwner){
  const owner=currentOwner();
  if(!id(owner?.projectId)||!id(owner?.tabId)||!id(owner?.generation)||!owner?.store)
    throw Error('Current desktop project is unavailable.');
  const {projectId,tabId,generation,store}=owner;
  const workflowReader=owner.readWorkflowDescriptors;
  const active=()=>{
    const now=currentOwner();
    if(now?.projectId!==projectId||now?.tabId!==tabId||now?.generation!==generation||now?.store!==store||now?.readWorkflowDescriptors!==workflowReader)
      throw Error('Desktop project share expired.');
  };
  function table(row){
    if(!row||row.kind!=='data.table'||row.transient!==false||!id(row.id)||
       !int(row.artifactRevision,0,Number.MAX_SAFE_INTEGER)||!int(row.rowCount,0,Number.MAX_SAFE_INTEGER))return null;
    const originals=row.columns||[], eligible=originals.filter(c=>id(c.id)&&TYPES.has(c.dtype)&&c.length===row.rowCount);
    const columns=eligible.slice(0,MAX_COLUMNS).map(c=>({id:c.id,name:label(c.name),unit:label(c.unit,32)}));
    if(!columns.length||new Set(columns.map(c=>c.id)).size!==columns.length)return null;
    return {id:row.id,name:label(row.name),revision:row.artifactRevision,rowCount:row.rowCount,omittedColumnCount:originals.length-columns.length,columns};
  }
  // Only an explicit owner/plugin descriptor provider is accepted. Never
  // traverse project/plugin settings or arbitrary state for LAN publication.
  function workflows(){
    if(typeof workflowReader!=='function')return [];
    const raw=workflowReader();
    if(!Array.isArray(raw)||raw.length>MAX_WORKFLOWS)throw Error('Invalid desktop workflow catalog.');
    const flows=new Set();let total=0;
    return Array.from(raw,row=>{
      if(!id(row?.id)||flows.has(row.id)||!Array.isArray(row.pages)||(row.name!=null&&typeof row.name!=='string'))throw Error('Invalid desktop workflow.');
      flows.add(row.id);total+=row.pages.length;
      if(total>MAX_PAGES)throw Error('Desktop workflow page count exceeds sharing limit.');
      const seen=new Set(),pages=Array.from(row.pages,p=>{
        if(!id(p?.id)||seen.has(p.id)||(p.name!=null&&typeof p.name!=='string')||typeof p.testType!=='string'||!label(p.testType,64).trim())throw Error('Invalid desktop workflow page.');
        seen.add(p.id);return {id:p.id,name:label(p.name),testType:label(p.testType,64)};
      });
      return {id:row.id,name:label(row.name),pages};
    });
  }
  return Object.freeze({
    catalog(){
      active();
      const all=store.listMetadata({kind:'data.table',includeTransient:false});
      if(all.length>MAX_TABLES)throw Error('Desktop project catalog exceeds the sharing limit.');
      const tables=all.map(table).filter(Boolean);
      const flows=workflows();
      active();
      return {projectId,tables,...(flows.length?{workflows:flows}:{})};
    },
    rows({artifactId,revision,start,limit}={}){
      active();
      if(!id(artifactId)||!int(revision,0,Number.MAX_SAFE_INTEGER)||
         !int(start,0,Number.MAX_SAFE_INTEGER)||!int(limit,1,MAX_ROWS))
        throw Error('Invalid desktop project row range.');
      const descriptor=table(store.listMetadata({id:artifactId,kind:'data.table',includeTransient:false})[0]);
      if(!descriptor||descriptor.revision!==revision)throw Error('Desktop table revision changed.');
      if(start>descriptor.rowCount)throw Error('Invalid desktop project row range.');
      const size=Math.min(limit,descriptor.rowCount-start);
      const columns=size?descriptor.columns.map(c=>{
        const r=store.readColumnRange(artifactId,c.id,{start,limit:size});
        if(r?.owner?.artifactId!==artifactId||r.owner.columnId!==c.id||r.artifactRevision!==revision||
           !TYPES.has(r.dtype)||r.start!==start||r.values?.length!==size)
          throw Error('Desktop table revision changed.');
        return r.values;
      }):[];
      const values=Array.from({length:size},(_,n)=>columns.map(c=>Number.isFinite(c[n])?c[n]:null));
      active();
      if(store.artifactRevision(artifactId)!==revision)throw Error('Desktop table revision changed.');
      return {artifactId,revision,start,values};
    }
  });
}
module.exports={createCurrentProjectFollowerData};
