(() => {
  'use strict';
  const D=window.DKDSData;
  // CSV text has no inherent type. Preserve ordinary decimal measurements,
  // but not JS coercions such as Number(' '), Number(false) or Number('0x10').
  const decimal=/^[+-]?(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

  const missingCell=Symbol('missing'),nonNumericCell=Symbol('nonNumeric'),nonFiniteCell=Symbol('nonFinite');
  function numericCell(cell){
    if(typeof cell==='number')return Number.isFinite(cell)?cell:Number.isNaN(cell)?missingCell:nonFiniteCell;
    if(cell==null)return missingCell;
    if(typeof cell!=='string')return nonNumericCell;
    const token=cell.trim();
    if(!token)return missingCell;
    if(!decimal.test(token))return nonNumericCell;
    const n=Number(token);
    if(!Number.isFinite(n))return nonFiniteCell;
    // Do not round an identifier or underflow a nonzero reading to 0.
    if((Number.isInteger(n)&&!Number.isSafeInteger(n))||
       (n===0&&/[1-9]/.test(token.split(/[eE]/,1)[0])))return nonNumericCell;
    return n;
  }

  function numeric(values){
    const numbers=[];
    let count=0,missing=0,nonNumeric=0,nonFinite=0,numericText=0;
    for(const cell of values){
      count++;
      const n=numericCell(cell);
      if(n===missingCell){missing++;continue;}
      if(n===nonNumericCell){nonNumeric++;continue;}
      if(n===nonFiniteCell){nonFinite++;continue;}
      if(typeof cell==='string')numericText++;
      numbers.push(n);
    }
    const finite=numbers.length,counts={count,finite,missing,nonNumeric,nonFinite,numericText};
    if(!finite)return {...counts,min:null,max:null,mean:null,median:null,std:null};

    // Work on the one numeric column, never sort source values in place.
    // Scale before summing / squaring to avoid overflowing ordinary means
    // and standard deviations for large finite readings.
    numbers.sort((a,b)=>a-b);
    const min=numbers[0],max=numbers.at(-1);
    // Close readings share a large offset. Subtract it first, while their
    // differences are exact. For wide/cross-zero ranges keep cancellation
    // around zero and scale by a power of two (not a rounded decimal).
    const offset=max-min<=Math.max(Math.abs(min),Math.abs(max))/2?min:0;
    const radius=Math.max(Math.abs(min-offset),Math.abs(max-offset))||1;
    const scale=2**Math.min(1023,Math.floor(Math.log2(radius)));
    let sum=0,correction=0;
    for(const value of numbers){
      const n=(value-offset)/scale,next=sum+n;
      correction+=Math.abs(sum)>=Math.abs(n)?(sum-next)+n:(n-next)+sum;
      sum=next;
    }
    const average=(sum+correction)/finite,mean=offset+average*scale;
    let squared=0;
    for(const value of numbers)squared+=((value-offset)/scale-average)**2;
    const std=Math.sqrt(squared/Math.max(1,finite-1))*scale;
    const m=Math.floor(finite/2),a=numbers[m-1],b=numbers[m];
    const median=finite%2?b:Number.isFinite(a+b)?(a+b)/2:a/2+b/2;
    return {...counts,min,max,mean,median,std:Number.isFinite(std)?std:null};
  }

  function tableColumn(c,values){
    return {id:c.id,key:c.key,name:c.name,unit:c.unit||'',role:c.role||'',dtype:c.dtype||'',stats:numeric(values)};
  }

  const curves=new Set(['data.series','data.sweep','data.transform']);
  const supports=kind=>kind==='data.table'||kind==='result.matrix'||curves.has(kind);
  function artifact(a,readColumn=c=>c.values){
    if(!a)return null;
    const base={id:a.id,kind:a.kind,name:a.name};
    if(a.kind==='data.table')return {...base,rowCount:a.rowCount,
      columns:a.columns.map((c,i)=>tableColumn(c,readColumn(c,i)))};
    if(curves.has(a.kind))return {...base,
      xUnit:a.xUnit||'',yUnit:a.yUnit||'',x:numeric(a.x||[]),y:numeric(a.y||[])};
    if(a.kind==='result.matrix'){
      function* cells(){for(const row of a.z||[])yield* row;}
      return {...base,shape:[a.z?.length||0,a.z?.[0]?.length||0],valueUnit:a.valueUnit||'',z:numeric(cells())};
    }
    return base;
  }

  function fromStore(store,{id,artifactRevision:expected,fingerprint:expectedHash}){
    const metadata=store.listMetadata?.({id,includeTransient:true})?.find(a=>a.id===id);
    const ranged=metadata?.kind==='data.table'&&typeof store.readColumnRange==='function';
    const data=ranged?metadata:store.get(id);
    if(!data){
      if(expected!==undefined||expectedHash!==undefined)throw new Error('Artifact not found: '+id);
      return null;
    }
    const artifactRevision=store.artifactRevision?.(id)??data.artifactRevision;
    if(expected!==undefined&&expected!==artifactRevision)throw new Error('Artifact revision changed: '+id);
    const fingerprint=store.fingerprint?.(id)??(ranged?undefined:D.fingerprintArtifact(data));
    if(expectedHash!==undefined&&(!fingerprint||fingerprint!==expectedHash))throw new Error('Artifact fingerprint changed: '+id);
    function* read(column,index){
      const total=data.rowCount;
      for(let start=0;start<total;start+=D.MAX_COLUMN_RANGE_VALUES){
        const limit=Math.min(D.MAX_COLUMN_RANGE_VALUES,total-start);
        // Resolve by position. A label can collide with another column's ID.
        const slice=store.readColumnRange(id,index,{start,limit});
        if(!slice||slice.version!==D.COLUMN_RANGE_VERSION||slice.dtype!==column.dtype||slice.length!==limit||
           slice.owner?.artifactId!==id||slice.owner.columnId!==column.id||
           slice.owner.columnKey!==column.key||slice.artifactRevision!==artifactRevision||
           slice.bufferRevision!==column.bufferRevision||slice.start!==start||slice.end!==start+limit||
           slice.totalLength!==total||slice.values?.length!==limit)throw new Error('Artifact range changed: '+id);
        yield* slice.values;
      }
    }
    const result=artifact(data,ranged?read:undefined);
    if(store.artifactRevision&&store.artifactRevision(id)!==artifactRevision)throw new Error('Artifact revision changed: '+id);
    return {...result,artifactRevision,input:{artifactId:id,artifactRevision,fingerprint}};
  }

  // A workflow input may be an unpublished intermediate, not a Store row.
  // Assign a revision only to a snapshot that actually matches that Store.
  function source(table,store){
    const artifactId=table.id,fingerprint=D.fingerprintArtifact(table);
    const rev=store?.artifactRevision?.(artifactId);
    return rev&&store.fingerprint?.(artifactId)===fingerprint
      ?{artifactId,artifactRevision:rev,fingerprint}:{artifactId,fingerprint};
  }

  function summaryRows(table,keys=[]){
    const selected=new Set(keys),rows=[];
    for(const key of selected){
      if(table.columns.filter(c=>c.key===key).length!==1)throw new Error('Unknown or ambiguous column: '+key);
    }
    for(const c of table.columns){
      const declared=D.COLUMN_BUFFER_DTYPES.includes(c.dtype);
      if(selected.size?!selected.has(c.key):!declared&&!c.values.some(Number.isFinite))continue;
      // Keep the workflow's historical count (finite cells). Kernel count is
      // total observations. Both views now report the denominator explicitly.
      const {count:total,finite:count,...rest}=numeric(c.values);
      rows.push({key:c.key,name:c.name,unit:c.unit||'',count,total,...rest,dtype:c.dtype||''});
    }
    return rows;
  }

  D.statistics=Object.freeze({supports,numeric,isFiniteCell:cell=>typeof numericCell(cell)==='number',artifact:a=>artifact(a),fromStore,source,summaryRows});
})();
