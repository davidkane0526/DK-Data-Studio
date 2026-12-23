'use strict';

// A TOP window owns a draft, not another live copy of the main project. Only
// its own plugin slice and newly produced artifacts can be handed back.
function createTransfer({tab,store,pluginId,activityId,baseline,stillBound,readPluginState,model,commitPluginState,changed}){
  const key=value=>JSON.stringify(value??null,(_,node)=>{
    if(!node||typeof node!=='object'||Array.isArray(node))return node;
    return Object.fromEntries(Object.keys(node).sort().map(name=>[name,node[name]]));
  });
  let base=key(baseline);
  return snapshot=>{
    if(!stillBound()||snapshot?.projectTabId!==tab.id||snapshot.activityId!==activityId||
       snapshot.pluginId!==pluginId||snapshot.persistence!=='project'||typeof snapshot.final!=='boolean')
      throw new Error('原工程已更换，或独立窗口数据不属于该工程。');
    const proposed=snapshot.pluginState,current=readPluginState(),next=key(proposed),now=key(current);
    if(proposed!==null&&(typeof proposed!=='object'||Array.isArray(proposed)))
      throw new Error('插件状态格式无效。');
    // null means the child did not provide a slice; it never deletes the owner
    // slice. If it did not edit its slice, let concurrent owner edits stand.
    const changePlugin=proposed!==null&&next!==base&&next!==now;
    if(changePlugin&&now!==base)throw new Error('主窗口和独立窗口都修改了同一插件状态。');

    const delta=snapshot.artifactDelta;
    if(delta!==null&&(!Array.isArray(delta?.upserts)||!Array.isArray(delta?.removedIds)||delta.removedIds.length))
      throw new Error('独立窗口不能删除主工程数据。');
    const rows=delta?.upserts||[],seen=new Set(),draft=model.createStore();
    for(const row of rows){
      if(typeof row?.id!=='string'||!row.id||row.transient===true||seen.has(row.id)||store.has(row.id))
        throw new Error('独立窗口提交了重复或无效的数据标识。');
      seen.add(row.id);
      if(draft.add(row)!==row.id)throw new Error('独立窗口提交的数据标识不一致。');
    }
    if(!stillBound())throw new Error('独立窗口对应的工程已经更换。');
    if(changePlugin)commitPluginState(structuredClone(proposed),current);
    if(rows.length)store.batch(()=>{for(const row of rows)store.add(draft.get(row.id));});
    // Advance only to the child state actually accepted. A concurrent owner
    // edit stays authoritative if the child provided its unchanged baseline.
    if(proposed!==null&&(changePlugin||next===now))base=next;
    if(changePlugin||rows.length){
      try{changed(rows);}catch(error){console.error('[DKDS Tauri TOP repaint]',error);}
    }
    return true;
  };
}
module.exports=Object.freeze({createTransfer});
