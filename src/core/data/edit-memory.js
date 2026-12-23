(() => {
  'use strict';
  const isSequence=value=>Array.isArray(value)||(ArrayBuffer.isView(value)&&typeof value.length==='number');
  // Save points hold immutable Store-owned row references, not materialized tables.
  // This also lets a restored/replaced Store compare against the same tab's save point.
  const persistedCheckpoints=new WeakMap();
  function equalPersistedValue(left,right,saved=false,provenance=false){
    if(Object.is(left,right))return true;
    if(!left||!right||typeof left!=='object'||typeof right!=='object')return false;
    const a=isSequence(left),b=isSequence(right);
    if(a||b){
      if(!a||!b||left.length!==right.length)return false;
      for(let i=0;i<left.length;i++)if(!equalPersistedValue(left[i],right[i],saved,provenance))return false;
      return true;
    }
    const kind=Object.prototype.toString.call(left);
    if(kind!==Object.prototype.toString.call(right))return false;
    if(kind!=='[object Object]'){
      // Structured-cloned metadata can include dates and other JSON-serializable
      // values; empty enumerable keys alone do not establish equality.
      try{return JSON.stringify(left)===JSON.stringify(right);}catch{return false;}
    }
    // Existing saved projects preserve regenerated timestamps and provenance IDs;
    // apply exactly the same equivalence as project persistence.
    const comparable=k=>!saved||!(k==='createdAt'||k==='updatedAt'||(provenance&&(k==='id'||k==='timestamp')));
    const keys=Object.keys(left).filter(comparable);
    if(keys.length!==Object.keys(right).filter(comparable).length)return false;
    for(const key of keys)if(!Object.prototype.hasOwnProperty.call(right,key)||!equalPersistedValue(left[key],right[key],saved,key==='provenance'))return false;
    return true;
  }

  // A contiguous edit needs no index buffer; sparse edits name only changed cells.
  function columnChange(artifact,selected,draft,start,end,count,updatedAt){
    const before=new Float64Array(count),after=new Float64Array(count);
    const indices=end-start+1===count?null:new Uint32Array(count);
    for(let i=start,j=0;i<=end;i++)if(!Object.is(selected.values[i],draft[i])){
      if(indices)indices[j]=i;before[j]=selected.values[i];after[j++]=draft[i];
    }
    return {artifactId:artifact.id,columnId:selected.id,dtype:selected.dtype,length:draft.length,
      beforeTime:artifact.updatedAt,afterTime:updatedAt,start,indices,before,after};
  }
  function replayColumnChange(artifact,change,forward,commitColumn,nowIso){
    const selected=artifact?.columns?.find(col=>col.id===change.columnId);
    if(!selected||selected.dtype!==change.dtype||selected.values.length!==change.length)return false;
    const from=forward?change.before:change.after,to=forward?change.after:change.before;
    // If a newer, unrecorded edit touched the same cells, never clobber it.
    for(let j=0;j<from.length;j++)if(!Object.is(selected.values[change.indices?change.indices[j]:change.start+j],from[j]))return false;
    const draft=Array.from(selected.values);
    for(let j=0;j<to.length;j++)draft[change.indices?change.indices[j]:change.start+j]=to[j];
    const expectedTime=forward?change.beforeTime:change.afterTime;
    commitColumn(artifact,selected,draft,artifact.updatedAt===expectedTime?(forward?change.afterTime:change.beforeTime):nowIso());
    return true;
  }
  function capturePersistedData(owner,source,revision,saved=false){
    const token=Object.freeze({}),rows=[];
    for(const row of source)if(!row.transient)rows.push(row);
    persistedCheckpoints.set(token,{rows,saved,checked:new WeakMap([[owner,{revision,equal:true}]])});
    return token;
  }
  function matchesPersistedData(owner,source,revision,token){
    const previous=persistedCheckpoints.get(token);
    if(!previous)return false;
    const checked=previous.checked.get(owner);
    if(checked?.revision===revision)return checked.equal;
    let i=0,equal=true;
    for(const row of source)if(!row.transient&&!equalPersistedValue(row,previous.rows[i++],previous.saved)){equal=false;break;}
    equal=equal&&i===previous.rows.length;
    previous.checked.set(owner,{revision,equal});
    return equal;
  }
  window.DKDSDataEditMemory=Object.freeze({capturePersistedData,matchesPersistedData,columnChange,replayColumnChange});
})();
