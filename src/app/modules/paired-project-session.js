'use strict';
// Native paired project view: no local-project mount, import, renderer write,
// remote URL or arbitrary operation. Native typed IPC owns every projection.
const safeInt=n=>Number.isSafeInteger(n)&&n>=0;
const headerSchema=table=>JSON.stringify((table?.columns||[]).map(c=>[c.id,c.name,c.unit]));
const sameHeader=(a,b)=>!!a&&!!b&&a.id===b.id&&a.lifetime===b.lifetime&&headerSchema(a)===headerSchema(b);
function indexPage(value,kind,offset){
  const rows=kind==='index'?value?.tables:value?.rows;
  if(!value||typeof value.projectId!=='string'||!safeInt(value.revision)||!safeInt(value.total)||
    value.offset!==offset||!Array.isArray(rows)||rows.length>(kind==='index'?8:32)||
    !(value.nextOffset===null||safeInt(value.nextOffset)))throw Error('无效工程目录');
  return value;
}
function numericPage(value,table,start){
  const rows=Math.min(100,table.rowCount-start);
  if(value?.artifactId!==table.id||value.revision!==table.revision||value.start!==start||
    !Array.isArray(value.values)||value.values.length!==rows||!value.values.every(row=>Array.isArray(row)&&
      row.length===table.columns.length&&row.every(v=>v===null||Number.isFinite(v))))throw Error('无效数值表');
  return value;
}
function createPairedProjectSession({invoke,render=()=>{},report=()=>{}}){
  let active=false,busy=false,generation=0,projectId='',chosen=null,autoSelect=true,indexOffset=0,workflowOffset=0,rowStart=0;
  let snapshot=null,rowKey='',rowPage=null;
  const alive=token=>active&&generation===token;
  function clear(){snapshot=null;rowKey='';rowPage=null;render(null);}
  function reset(){generation++;projectId='';chosen=null;autoSelect=true;indexOffset=workflowOffset=rowStart=0;clear();}
  function start(fresh=false){if(fresh)reset();else generation++;active=true;}
  function pause(){active=false;generation++;clear();}
  const pageOffset=(desired,total,size)=>desired>=total?Math.max(0,Math.floor(Math.max(0,total-1)/size)*size):desired;
  async function page(kind,desired,token){
    const action=kind==='index'?'read_index':'read_workflows',size=kind==='index'?8:32;
    const first=indexPage(await invoke({action,offset:0}),kind,0);
    if(!alive(token))throw Error('stale');
    const offset=pageOffset(desired,first.total,size);
    if(!offset)return first;
    const next=indexPage(await invoke({action,offset,revision:first.revision}),kind,offset);
    if(!alive(token))throw Error('stale');
    if(next.projectId!==first.projectId||next.revision!==first.revision)throw Error('工程目录已变化');
    return next;
  }
  async function refresh(){
    if(!active||busy)return false;
    busy=true;const token=generation;
    try{
      const index=await page('index',indexOffset,token);
      const workflows=await page('workflows',workflowOffset,token);
      if(!alive(token))return false;
      if(index.projectId!==workflows.projectId||(projectId&&projectId!==index.projectId))throw Error('工程已变化');
      projectId=index.projectId;indexOffset=index.offset;workflowOffset=workflows.offset;
      const tables=index.tables;
      let selected=chosen?tables.find(table=>sameHeader(table,chosen)):null;
      if(chosen&&!selected){chosen=null;rowStart=0;rowKey='';rowPage=null;autoSelect=false;}
      if(!selected&&autoSelect&&tables.length){selected=tables[0];autoSelect=false;}
      if(selected){
        chosen=selected;
        if(!safeInt(selected.rowCount)||!safeInt(selected.revision)||!safeInt(selected.lifetime)||selected.lifetime<1||
          typeof selected.id!=='string'||!Array.isArray(selected.columns)||!selected.columns.length||selected.columns.length>32)
          throw Error('无效数值表目录');
        rowStart=pageOffset(rowStart,selected.rowCount,100);
        const key=JSON.stringify([projectId,selected.id,selected.lifetime,selected.revision,rowStart,headerSchema(selected)]);
        if(key!==rowKey||!rowPage){
          const ok=await invoke({action:'select_table',artifact_id:selected.id,lifetime:selected.lifetime,revision:selected.revision});
          if(!alive(token))return false;
          if(ok?.selected!==true)throw Error('数值表已变化');
          const next=numericPage(await invoke({action:'read_rows',start:rowStart,limit:100}),selected,rowStart);
          if(!alive(token))return false;
          rowPage=next;rowKey=key;
        }
      }else{rowPage=null;rowKey='';}
      if(!alive(token))return false;
      snapshot={index,workflows,selected:selected||null,rows:rowPage};
      render(snapshot);return true;
    }catch(error){
      if(alive(token)){clear();report('工程暂不可读取',error);}
      return false;
    }finally{busy=false;}
  }
  function select(index){
    if(!snapshot||!Number.isInteger(index)||index<0||index>=snapshot.index.tables.length)return false;
    const selected=snapshot.index.tables[index];if(sameHeader(chosen,selected))return true;
    generation++;chosen=selected;autoSelect=false;rowStart=0;rowKey='';rowPage=null;
    snapshot={...snapshot,selected,rows:null};render(snapshot);return true;
  }
  function move(kind,direction){
    if(!snapshot||![-1,1].includes(direction))return false;
    if(kind==='rows'){
      const table=snapshot.selected;if(!table)return false;
      const next=direction>0?rowStart+100:Math.max(0,rowStart-100);
      if(next>=table.rowCount||next===rowStart)return false;
      generation++;rowStart=next;rowKey='';rowPage=null;snapshot={...snapshot,rows:null};render(snapshot);return true;
    }
    const current=kind==='index'?snapshot.index:kind==='workflows'?snapshot.workflows:null;
    if(!current)return false;
    const step=kind==='index'?8:32,next=direction>0?current.nextOffset:Math.max(0,current.offset-step);
    if(next===null||next===current.offset)return false;
    generation++;
    if(kind==='index'){indexOffset=next;chosen=null;autoSelect=false;rowStart=0;rowKey='';rowPage=null;snapshot={...snapshot,selected:null,rows:null};render(snapshot);}
    else workflowOffset=next;
    return true;
  }
  return Object.freeze({start,pause,reset,refresh,select,move,isActive:()=>active,isBusy:()=>busy,snapshot:()=>snapshot});
}
module.exports=Object.freeze({createPairedProjectSession});
