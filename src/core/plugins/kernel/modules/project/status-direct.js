'use strict';
// Shared by mouse, touch and the native presenter. Current runtime permission is
// re-checked by commit, so a warning/stop or unloaded plugin cannot be hidden.
function directRows(rows,en=false){
  return rows.filter(row=>row.available&&row.managed).map(row=>({
    key:row.key,name:en?(row.nameEn||row.name):row.name,label:row.label||'',
    visible:!!row.visible,side:row.side==='left'?'left':'right',order:Number(row.order)||100,
    canHide:row.allowed.includes('visible'),canMove:row.allowed.includes('order'),canChangeSide:row.allowed.includes('side')
  })).sort((a,b)=>a.side.localeCompare(b.side)||a.order-b.order||a.key.localeCompare(b.key));
}
function editDirect(rows,change,commit){
  const source=rows.find(r=>r.key===change?.key);
  if(!source)throw new Error('状态项已变更。');
  if(change.kind==='visibility'&&source.canHide&&typeof change.visible==='boolean'){
    if(source.visible!==change.visible)commit({schema:1,items:{[source.key]:{visible:change.visible}}});return;
  }
  const target=rows.find(r=>r.key===change.target);
  if(change.kind!=='move'||typeof change.after!=='boolean'||!source.canMove||!target?.canMove||
     (target.side!==source.side&&!source.canChangeSide))throw new Error('此状态项当前不可调整。');
  if(source===target)return;
  const slots=rows.filter(r=>r.canMove&&r.side===target.side);
  const result=slots.filter(r=>r!==source);
  result.splice(result.indexOf(target)+(change.after?1:0),0,source);
  if(slots.length===result.length&&slots.every((r,i)=>r===result[i]))return;
  const items={};let last=0;
  const values=result.map((_,i)=>last=Math.max(last+1,Math.min(9999,slots[i]?.order||last+1)));
  if(last>9999)for(let i=0;i<values.length;i++)values[i]=i+1;
  result.forEach((r,i)=>{
    if(r.order!==values[i])(items[r.key]??={}).order=values[i];
    if(r.side!==target.side)(items[r.key]??={}).side=target.side;
  });
  if(Object.keys(items).length)commit({schema:1,items});
}
module.exports=Object.freeze({directRows,editDirect});
