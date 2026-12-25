(() => {
  const ARTIFACT_VERSION=2;
  const STORE_VERSION=2;
  const COLUMN_BUFFER_VERSION=1;
  const COLUMN_RANGE_VERSION=1;
  const MAX_COLUMN_RANGE_VALUES=65536;
  const COLUMN_BUFFER_DTYPES=Object.freeze(['number','float64','float32','int32','uint32','int16','uint16','int8','uint8']);
  const COLUMN_BUFFER_RANGES=Object.freeze({int32:[-2147483648,2147483647],uint32:[0,4294967295],int16:[-32768,32767],uint16:[0,65535],int8:[-128,127],uint8:[0,255]});

  function nowIso(){ return new Date().toISOString(); }
  function deepClone(value){
    if(value===undefined)return undefined;
    if(typeof structuredClone==='function'){
      try{return structuredClone(value);}catch{}
    }
    return JSON.parse(JSON.stringify(value));
  }
  function hashString(value){
    const text=String(value??'');
    let h=2166136261;
    for(let i=0;i<text.length;i++){
      h^=text.charCodeAt(i);
      h=Math.imul(h,16777619);
    }
    return (h>>>0).toString(36);
  }
  function makeId(prefix='artifact'){
    if(globalThis.crypto?.randomUUID)return `${prefix}:${crypto.randomUUID()}`;
    return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2,10)}`;
  }
  function stableId(prefix,value){ return `${prefix}:${hashString(value)}`; }
  function safeArray(v){ return Array.isArray(v)?v:[]; }
  function isTypedSequence(v){ return typeof ArrayBuffer!=='undefined'&&ArrayBuffer.isView?.(v)&&!(v instanceof DataView)&&typeof v.length==='number'; }
  function sequenceArray(v){
    if(Array.isArray(v))return v.map(item=>item&&typeof item==='object'?deepClone(item):item);
    if(isTypedSequence(v))return Array.from(v);
    return [];
  }
  function dataArray(v){
    if(Array.isArray(v))return v;
    if(typeof ArrayBuffer!=='undefined'&&ArrayBuffer.isView?.(v)&&typeof v.length==='number'){
      const values=Array.from(v);
      if(values.some(value=>typeof value==='bigint'))throw new TypeError('BigInt TypedArrays are not supported by the serializable Artifact contract.');
      return values;
    }
    return [];
  }
  function normalizeMetadata(v){ return v&&typeof v==='object'&&!Array.isArray(v)?deepClone(v):{}; }
  const ACQUISITION_PROVENANCE=Object.freeze(['source','import-batch','unknown']);
  function normalizeAcquisition(value,options={}){
    const source=value&&typeof value==='object'&&!Array.isArray(value)?value:{};
    const out={};
    const runId=String(source.runId??'').trim();if(runId)out.runId=runId.slice(0,256);
    const sequenceIndex=Number(source.sequenceIndex);if(Number.isInteger(sequenceIndex)&&sequenceIndex>=0)out.sequenceIndex=sequenceIndex;
    const timestamp=String(source.timestamp??'').trim();if(timestamp)out.timestamp=timestamp.slice(0,256);
    const parentSequenceIndex=Number(source.parentSequenceIndex);if(Number.isInteger(parentSequenceIndex)&&parentSequenceIndex>=0)out.parentSequenceIndex=parentSequenceIndex;
    const requested=String(options.provenance??source.provenance??'').trim();
    if(ACQUISITION_PROVENANCE.includes(requested))out.provenance=requested;
    return out;
  }
  function acquisitionMetadata(artifact){
    if(!artifact||typeof artifact!=='object')return {};
    const merged={
      ...normalizeMetadata(artifact?.source?.acquisition),
      ...normalizeMetadata(artifact?.acquisition),
      ...normalizeMetadata(artifact?.metadata?.acquisition)
    };
    const normalized=normalizeAcquisition(merged);
    if(!normalized.provenance&&Number.isInteger(normalized.sequenceIndex))normalized.provenance='source';
    return normalized;
  }
  function normalizeColumnBufferDtype(dtype){const kind=String(dtype||'').trim().toLowerCase();if(!COLUMN_BUFFER_DTYPES.includes(kind))throw new TypeError(`Unsupported Column Buffer dtype: ${dtype||'(empty)'}.`);return kind;}
  function validateColumnBufferValues(dtype,values){
    const kind=normalizeColumnBufferDtype(dtype);
    for(let index=0;index<values.length;index++){
      const value=values[index];
      if(typeof value!=='number'||(!Number.isFinite(value)&&!Number.isNaN(value)))throw new TypeError(`Column Buffer ${kind} value at ${index} must be a finite number or NaN.`);
      if(Number.isNaN(value))continue;
      if(kind==='float32'&&!Object.is(Math.fround(value),value))throw new RangeError(`Column Buffer float32 value at ${index} is not exactly representable.`);
      const range=COLUMN_BUFFER_RANGES[kind];
      if(range&&(!Number.isInteger(value)||value<range[0]||value>range[1]))throw new RangeError(`Column Buffer ${kind} value at ${index} is outside its exact integer range.`);
    }
    return kind;
  }

  function normalizeLineage(spec={}){
    const source=spec&&typeof spec==='object'?spec:{};
    const parents=[...new Set([...(Array.isArray(source.parents)?source.parents:[]),source.parentId,source.parent].filter(Boolean).map(String))];
    return {parents,role:String(source.role||''),producer:String(source.producer||source.providerId||''),operation:String(source.operation||source.type||''),parameters:normalizeMetadata(source.parameters),metadata:normalizeMetadata(source.metadata)};
  }
  function canonicalize(value){
    if(value===null||value===undefined)return value;
    if(Array.isArray(value))return value.map(canonicalize);
    if(typeof value==='object'){const out={};for(const key of Object.keys(value).sort()){if(['createdAt','updatedAt'].includes(key))continue;out[key]=canonicalize(value[key]);}return out;}
    if(typeof value==='number'&&Number.isNaN(value))return null;
    return value;
  }
  function isCanonicalArrayIndex(key){
    const number=Number(key);return Number.isInteger(number)&&number>=0&&number<4294967295&&String(number)===key;
  }
  function canonicalObjectKeys(value){
    const keys=Object.keys(value).filter(key=>!['createdAt','updatedAt'].includes(key)).sort(),indices=[],names=[];
    for(const key of keys)(isCanonicalArrayIndex(key)?indices:names).push(key);
    indices.sort((left,right)=>Number(left)-Number(right));return indices.concat(names);
  }
  function fingerprintArtifact(value){
    let hash=2166136261,buffer='';
    const stack=new Set();
    const hashText=text=>{for(let index=0;index<text.length;index++){hash^=text.charCodeAt(index);hash=Math.imul(hash,16777619);}};
    const flush=()=>{hashText(buffer);buffer='';};
    const write=text=>{const token=String(text);if(buffer&&buffer.length+token.length>=65536)flush();if(token.length>=65536)hashText(token);else buffer+=token;};
    const stream=current=>{
      if(current===null){write('null');return true;}
      const type=typeof current;
      if(type==='string'){write(JSON.stringify(current));return true;}
      if(type==='number'){write(Number.isFinite(current)?String(current):'null');return true;}
      if(type==='boolean'){write(current?'true':'false');return true;}
      if(type==='bigint')throw new TypeError('Do not know how to serialize a BigInt');
      if(type==='undefined'||type==='function'||type==='symbol')return false;
      if(type!=='object')return false;
      if(stack.has(current))throw new TypeError('Converting circular structure to JSON');
      stack.add(current);
      if(isTypedSequence(current)){
        write('[');for(let start=0;start<current.length;start+=8192){if(start)write(',');const slice=current.subarray?current.subarray(start,Math.min(current.length,start+8192)):current.slice(start,start+8192),chunk=JSON.stringify(Array.from(slice));write(chunk.slice(1,-1));}write(']');stack.delete(current);return true;
      }
      if(Array.isArray(current)){
        if(current.length>=1024&&current.every(item=>item===null||typeof item==='number')){
          write('[');for(let start=0;start<current.length;start+=8192){if(start)write(',');const chunk=JSON.stringify(current.slice(start,start+8192));write(chunk.slice(1,-1));}write(']');stack.delete(current);return true;
        }
        write('[');for(let index=0;index<current.length;index++){if(index)write(',');if(!stream(current[index]))write('null');}write(']');stack.delete(current);return true;
      }
      write('{');let emitted=0;
      for(const key of canonicalObjectKeys(current)){
        const item=current[key],itemType=typeof item;if(itemType==='undefined'||itemType==='function'||itemType==='symbol')continue;
        if(emitted++)write(',');write(JSON.stringify(key));write(':');stream(item);
      }
      write('}');stack.delete(current);return true;
    };
    stream(value);flush();return (hash>>>0).toString(36);
  }

  function provenanceStep(spec={}){
    return {
      id:spec.id||makeId('prov'),
      timestamp:spec.timestamp||nowIso(),
      type:spec.type||'process',
      label:spec.label||spec.type||'process',
      providerId:spec.providerId||'',
      pluginId:spec.pluginId||'',
      version:spec.version||'',
      parameters:normalizeMetadata(spec.parameters),
      inputs:safeArray(spec.inputs).map(String),
      outputs:safeArray(spec.outputs).map(String),
      manual:!!spec.manual,
      note:String(spec.note||''),
      source:normalizeMetadata(spec.source),
      environment:normalizeMetadata(spec.environment)
    };
  }

  function envelope(kind,spec={}){
    const metadata=normalizeMetadata(spec.metadata),source=normalizeMetadata(spec.source);
    const acquisition=normalizeAcquisition({...normalizeMetadata(source.acquisition),...normalizeMetadata(spec.acquisition),...normalizeMetadata(metadata.acquisition)});
    if(Object.keys(acquisition).length)metadata.acquisition=acquisition;
    const out={
      artifactVersion:ARTIFACT_VERSION,
      id:spec.id||makeId(kind.replace(/[^a-z0-9]+/gi,'-')),
      kind,
      name:String(spec.name||kind),
      createdAt:spec.createdAt||nowIso(),
      updatedAt:spec.updatedAt||nowIso(),
      metadata,
      tags:safeArray(spec.tags).map(String),
      source,
      provenance:safeArray(spec.provenance).map(p=>provenanceStep(p)),
      lineage:normalizeLineage(spec.lineage||{parents:spec.parents,parentId:spec.parentId,parent:spec.parent,role:spec.role,producer:spec.producer,operation:spec.operation,parameters:spec.parameters}),
      transient:!!spec.transient
    };
    const semanticType=String(spec.semanticType||spec.dataType||spec.metadata?.dataType||'').trim();if(semanticType)out.semanticType=semanticType;
    return out;
  }

  function normalizeColumn(column,index,rowCountHint=0){
    const values=dataArray(column?.values).map(v=>v===null?NaN:v);
    const name=String(column?.name||column?.key||`Column ${index+1}`);
    const key=String(column?.key||name).trim()||`col_${index+1}`;
    const unit=String(column?.unit||''),dimension=String(column?.dimension||'').trim(),quantity=String(column?.quantity||'').trim();
    return {
      id:String(column?.id||`col:${hashString(`${key}:${index}`)}`),
      key,
      name,
      unit,
      ...(dimension?{dimension}:{}),
      ...(quantity?{quantity}:{}),
      dtype:String(column?.dtype||'number'),
      role:String(column?.role||''),
      values,
      metadata:normalizeMetadata(column?.metadata),
      length:values.length||Number(rowCountHint)||0
    };
  }

  function createTable(spec={}){
    const cols=safeArray(spec.columns).map((c,i)=>normalizeColumn(c,i));
    const rowCount=cols.length?Math.max(...cols.map(c=>c.values.length)):Math.max(0,Number(spec.rowCount)||0);
    for(const c of cols){
      if(c.values.length<rowCount)c.values=c.values.concat(new Array(rowCount-c.values.length).fill(NaN));
      c.length=rowCount;
    }
    const explicitRowIds=safeArray(spec.rowIds).slice(0,rowCount).map((value,index)=>String(value??`row:${index}`));
    return {
      ...envelope('data.table',spec),
      schemaVersion:1,
      rowCount,
      columns:cols,
      ...(explicitRowIds.length?{rowIds:explicitRowIds}: {})
    };
  }

  function createSeries(spec={}){
    const x=dataArray(spec.x),y=dataArray(spec.y);
    const n=Math.min(x.length,y.length);
    return {
      ...envelope('data.series',spec),
      schemaVersion:1,
      x:x.slice(0,n),y:y.slice(0,n),
      xName:String(spec.xName||'x'),yName:String(spec.yName||'y'),
      xUnit:String(spec.xUnit||''),yUnit:String(spec.yUnit||''),
      ...(String(spec.xDimension||'').trim()?{xDimension:String(spec.xDimension).trim()}:{}),
      ...(String(spec.yDimension||'').trim()?{yDimension:String(spec.yDimension).trim()}:{}),
      ...(String(spec.xQuantity||'').trim()?{xQuantity:String(spec.xQuantity).trim()}:{}),
      ...(String(spec.yQuantity||'').trim()?{yQuantity:String(spec.yQuantity).trim()}:{}),
      length:n
    };
  }

  function createSweep(spec={}){
    const series=createSeries(spec);
    return {...series,kind:'data.sweep',direction:Number(spec.direction)||0,scanAxis:String(spec.scanAxis||series.xName)};
  }


  function createTransform(spec={}){
    const series=createSeries(spec);
    return {...series,kind:'data.transform',transform:String(spec.transform||spec.operation||''),parameters:normalizeMetadata(spec.parameters),inputKind:String(spec.inputKind||''),lineage:normalizeLineage(spec.lineage||{parents:spec.parents||spec.parentId,role:'transform',producer:spec.producer,operation:spec.transform||spec.operation,parameters:spec.parameters})};
  }

  function createMatrix(spec={}){
    const x=dataArray(spec.x),y=dataArray(spec.y),z=dataArray(spec.z).map(row=>dataArray(row));
    return {...envelope('result.matrix',spec),schemaVersion:1,x,y,z,xName:String(spec.xName||'x'),yName:String(spec.yName||'y'),valueName:String(spec.valueName||'value'),xUnit:String(spec.xUnit||''),yUnit:String(spec.yUnit||''),valueUnit:String(spec.valueUnit||''),...(String(spec.xDimension||'').trim()?{xDimension:String(spec.xDimension).trim()}:{}),...(String(spec.yDimension||'').trim()?{yDimension:String(spec.yDimension).trim()}:{}),...(String(spec.valueDimension||'').trim()?{valueDimension:String(spec.valueDimension).trim()}:{}),...(String(spec.xQuantity||'').trim()?{xQuantity:String(spec.xQuantity).trim()}:{}),...(String(spec.yQuantity||'').trim()?{yQuantity:String(spec.yQuantity).trim()}:{}),...(String(spec.valueQuantity||'').trim()?{valueQuantity:String(spec.valueQuantity).trim()}:{}),parameters:normalizeMetadata(spec.parameters)};
  }

  function createEventSeries(spec={}){
    return {
      ...envelope('data.events',spec),schemaVersion:1,
      events:safeArray(spec.events).map((e,i)=>({id:e?.id||`event-${i+1}`,...deepClone(e)}))
    };
  }

  function createPeakSet(spec={}){
    return {
      ...envelope('result.peaks',spec),schemaVersion:1,
      peaks:safeArray(spec.peaks).map((p,i)=>({id:p?.id||`peak-${i+1}`,...deepClone(p)}))
    };
  }

  function createFitResult(spec={}){
    return {...envelope('result.fit',spec),schemaVersion:1,model:String(spec.model||''),parameters:normalizeMetadata(spec.parameters),statistics:normalizeMetadata(spec.statistics),series:deepClone(spec.series||null)};
  }

  function createAnalysisResult(spec={}){
    return {...envelope('result.analysis',spec),schemaVersion:1,summary:normalizeMetadata(spec.summary),tables:safeArray(spec.tables).map(deepClone),payload:deepClone(spec.payload??null)};
  }

  function createAnnotation(spec={}){
    return {...envelope('annotation',spec),schemaVersion:1,targetId:String(spec.targetId||''),annotationType:String(spec.annotationType||'note'),payload:deepClone(spec.payload??null)};
  }

  function createImageData(spec={}){
    return {...envelope('data.image',spec),schemaVersion:1,width:Number(spec.width)||0,height:Number(spec.height)||0,channels:Number(spec.channels)||1,unit:String(spec.unit||''),data:deepClone(spec.data||null)};
  }

  function isArtifact(value){ return !!value&&typeof value==='object'&&typeof value.id==='string'&&typeof value.kind==='string'; }
  function validateArtifact(a){
    const errors=[];
    if(!isArtifact(a))errors.push('Artifact requires string id and kind.');
    if(a?.kind==='data.table'){
      if(!Array.isArray(a.columns))errors.push('DataTable.columns must be an array.');
      else{
        const names=new Set();
        for(const c of a.columns){
          if(!c?.key)errors.push('Every DataTable column requires key.');
          if(names.has(c?.key))errors.push(`Duplicate column key: ${c?.key}`);
          names.add(c?.key);
          if(!Array.isArray(c?.values))errors.push(`Column ${c?.key||'?'} values must be an array.`);
        }
      }
    }
    if(a?.kind==='result.matrix'){
      if(!Array.isArray(a.x))errors.push('ResultMatrix.x must be an array.');
      if(!Array.isArray(a.y))errors.push('ResultMatrix.y must be an array.');
      if(!Array.isArray(a.z))errors.push('ResultMatrix.z must be an array of rows.');
      if(Array.isArray(a.x)&&Array.isArray(a.y)&&Array.isArray(a.z)){
        if(a.z.length!==a.y.length)errors.push(`ResultMatrix.z row count ${a.z.length} must match y length ${a.y.length}.`);
        for(let index=0;index<a.z.length;index++){
          const row=a.z[index];
          if(!Array.isArray(row))errors.push(`ResultMatrix.z[${index}] must be an array.`);
          else if(row.length!==a.x.length)errors.push(`ResultMatrix.z[${index}] length ${row.length} must match x length ${a.x.length}.`);
        }
      }
    }
    return {ok:!errors.length,errors};
  }

  function column(table,ref){
    if(!table||table.kind!=='data.table')return null;
    if(typeof ref==='number')return table.columns[ref]||null;
    const target=String(ref??'');
    return table.columns.find(c=>c.id===target||c.key===target||c.name===target)||null;
  }

  function columnValues(table,ref){ return column(table,ref)?.values||[]; }
  function seriesId(table,ref){const c=column(table,ref);return c?String(c.id||c.key||''):'';}
  function rowId(table,index){
    if(table?.kind!=='data.table')return '';
    const i=Math.trunc(Number(index));if(!Number.isInteger(i)||i<0||i>=Number(table.rowCount||0))return '';
    const explicit=Array.isArray(table.rowIds)?table.rowIds[i]:undefined;return explicit!==undefined&&explicit!==null&&String(explicit).trim()!==''?String(explicit):`row:${i}`;
  }

  function rows(table,{start=0,limit=Infinity,includeRowId=false}={}){
    if(table?.kind!=='data.table')return [];
    const out=[];
    const end=Math.min(table.rowCount,start+limit);
    for(let r=Math.max(0,start);r<end;r++){
      const row={};
      for(const c of table.columns)row[c.key]=c.values[r];
      if(includeRowId)row.rowId=rowId(table,r);
      out.push(row);
    }
    return out;
  }

  function withProvenance(artifact,step){
    const out=deepClone(artifact);
    out.updatedAt=nowIso();
    out.provenance=safeArray(out.provenance);
    out.provenance.push(provenanceStep({...step,outputs:[...(step?.outputs||[]),out.id]}));
    return out;
  }

  function derive(parent,spec={},step={}){
    const out=deepClone(parent);
    out.id=spec.id||makeId(parent.kind.replace(/[^a-z0-9]+/gi,'-'));
    out.name=String(spec.name||parent.name);
    out.createdAt=nowIso();out.updatedAt=out.createdAt;
    out.transient=!!spec.transient;
    if(spec.metadata)out.metadata={...normalizeMetadata(parent.metadata),...normalizeMetadata(spec.metadata)};
    Object.assign(out,deepClone(spec.patch||{}));
    out.provenance=safeArray(parent.provenance).map(provenanceStep);
    out.provenance.push(provenanceStep({...step,inputs:[...(step.inputs||[]),parent.id],outputs:[out.id]}));
    out.lineage=normalizeLineage(spec.lineage||{parents:[parent.id,...safeArray(step.inputs)],role:spec.role||step.role||'derived',producer:step.providerId||step.pluginId||'',operation:step.type||'derive',parameters:step.parameters});
    // Keep the import evidence, not membership in the original source catalog.
    if(out.id!==parent.id&&out.lineage.role==='derived'&&parent.metadata?.importedSource===true&&out.metadata?.importedSource===true){
      out.metadata.importedSource=false;
    }
    return out;
  }

  const DATA_TAG_RULES=Object.freeze([
    ['vd',[/\bvd\b/i,/\bvds\b/i,/\bv[_\s-]*d\b/i,/\bdrain[_\s-]*voltage\b/i,/漏极电压|源漏电压/]],
    ['id',[/\b(?:Id|id)\b/,/\b(?:Ids|ids)\b/,/\b(?:I|i)[_\s-]+[dD]\b/,/\bdrain[_\s-]*current\b/i,/漏极电流|源漏电流/]],
    ['vg',[/\bvg\b/i,/\bvgs\b/i,/\bv[_\s-]*g\b/i,/\bgate[_\s-]*voltage\b/i,/栅压|栅极电压/]],
    ['ig',[/\big\b/i,/\bigs\b/i,/\bi[_\s-]*g\b/i,/\bgate[_\s-]*current\b/i,/栅流|栅极电流/]],
    ['vth',[/\bvth\b/i,/\bthreshold[_\s-]*voltage\b/i,/阈值电压/]],
    ['didv',[/\bd\s*i\s*\/\s*d\s*v\b/i,/\bdidv\b/i,/微分电导/]],
    ['dvdi',[/\bd\s*v\s*\/\s*d\s*i\b/i,/\bdvdi\b/i]],
    ['resistance',[/\bresistance\b/i,/\bresistivity\b/i,/\bohm\b/i,/电阻/]],
    ['conductance',[/\bconductance\b/i,/电导/]],
    ['time',[/\btime\b/i,/\btimestamp\b/i,/时间/]],
    ['temperature',[/\btemperature\b/i,/\btemp\b/i,/温度/]]
  ]);
  const DATA_TAG_LABELS=Object.freeze({vd:'Vd',id:'Id',vg:'Vg',ig:'Ig',vth:'Vth',didv:'dI/dV',dvdi:'dV/dI',resistance:'R',conductance:'G',time:'Time',temperature:'T'});
  function dataTagLabel(tag){const key=normalizeDataTag(tag);return DATA_TAG_LABELS[key]||String(tag||'');}
  function normalizeDataTag(value){
    const text=String(value??'').normalize?.('NFKC')||String(value??'');
    const lowered=text.trim().toLowerCase().replace(/[µμ]/g,'u').replace(/[^a-z0-9_./+-]+/g,'-').replace(/^-+|-+$/g,'');
    return lowered;
  }
  function dataTagsFromText(value){
    const text=String(value??'').normalize?.('NFKC')||String(value??'');
    const out=[];
    for(const [tag,patterns] of DATA_TAG_RULES)if(patterns.some(pattern=>pattern.test(text)))out.push(tag);
    return [...new Set(out)];
  }
  function columnDataTags(column){
    const values=[column?.key,column?.name,column?.metadata?.label,column?.metadata?.sourceHeader];
    const tags=new Set();for(const value of values)for(const tag of dataTagsFromText(value))tags.add(tag);
    const role=String(column?.role||'').toLowerCase();if(role==='x')tags.add('x');if(role==='y')tags.add('y');if(role==='group')tags.add('group');
    return [...tags];
  }
  function artifactDataTags(artifact){
    if(!artifact||typeof artifact!=='object')return [];
    const tags=new Set();
    const add=value=>{for(const tag of dataTagsFromText(value))tags.add(tag);};
    for(const tag of safeArray(artifact.tags)){const normalized=normalizeDataTag(tag);if(normalized)tags.add(normalized);add(tag);}
    for(const value of [artifact.name,artifact.semanticType,artifact?.source?.name,artifact?.source?.path,artifact?.metadata?.sourceName,artifact?.metadata?.seriesPath,artifact?.metadata?.label])add(value);
    for(const column of safeArray(artifact.columns))for(const tag of columnDataTags(column))tags.add(tag);
    return [...tags];
  }

  function transportDatasetFromTable(artifact){
    const table=rehydrateArtifact(artifact);if(!table||table.kind!=='data.table')return null;
    const semantic=String(table.semanticType||table.metadata?.dataType||'');if(semantic&&semantic!=='science.transport.iv')return null;
    const x=column(table,'Vd')||table.columns?.find(c=>c.role==='x')||table.columns?.[0],y=column(table,'Id')||table.columns?.find(c=>c.role==='y')||table.columns?.[1];if(!x||!y)return null;
    const vgColumn=column(table,'Vg')||table.columns?.find(c=>c.role==='group'),sourceLineColumn=column(table,'sourceLine')||table.columns?.find(c=>c.role==='index');
    const length=Math.min(safeArray(x.values).length,safeArray(y.values).length),metaVg=table.metadata?.vg,vgValue=metaVg!==null&&metaVg!==undefined&&String(metaVg).trim()!==''&&Number.isFinite(Number(metaVg))?Number(metaVg):safeArray(vgColumn?.values).map(Number).find(Number.isFinite),points=[];
    for(let index=0;index<length;index++){const v=Number(x.values[index]),i=Number(y.values[index]);if(!Number.isFinite(v)||!Number.isFinite(i))continue;const sourceLine=Number(sourceLineColumn?.values?.[index]);points.push({v,i,index,rowId:rowId(table,index),sourceLine:Number.isFinite(sourceLine)?sourceLine:index+1});}
    return {path:String(table.metadata?.seriesPath||table.id),name:String(table.name||table.source?.name||'I-V data'),sourcePath:String(table.source?.path||''),sourceName:String(table.source?.name||table.name||''),encoding:String(table.source?.encoding||''),vg:Number.isFinite(vgValue)?vgValue:null,points,importSpec:deepClone(table.metadata?.importSpec||null),assignments:safeArray(table.metadata?.dataAssignments).map(String).filter(Boolean),excluded:table.metadata?.excluded===true,artifactId:String(table.id),seriesId:String(y.id||y.key||'')};
  }
  function transportDatasetsFromArtifacts(artifacts,{consumer=''}={}){
    const id=String(consumer||'').trim();return safeArray(artifacts).map(transportDatasetFromTable).filter(Boolean).filter(dataset=>{if(!id)return true;const assignments=safeArray(dataset.assignments);return assignments.includes('*')||assignments.includes(id);});
  }

  function summarize(a){
    if(!a)return null;
    if(a.kind==='data.table')return {id:a.id,kind:a.kind,name:a.name,rows:a.rowCount,columns:a.columns.length,provenance:a.provenance?.length||0};
    if(a.kind==='data.series'||a.kind==='data.sweep')return {id:a.id,kind:a.kind,name:a.name,length:a.length,provenance:a.provenance?.length||0};
    return {id:a.id,kind:a.kind,name:a.name,provenance:a.provenance?.length||0};
  }

  function rehydrateArtifact(artifact){
    if(!artifact||typeof artifact!=='object')return artifact;
    if(artifact.kind==='data.table')return createTable({...artifact,columns:safeArray(artifact.columns).map(c=>({...c,values:dataArray(c.values).map(v=>v===null?NaN:v)}))});
    if(artifact.kind==='data.series')return createSeries({...artifact,x:dataArray(artifact.x).map(v=>v===null?NaN:v),y:dataArray(artifact.y).map(v=>v===null?NaN:v)});
    if(artifact.kind==='data.sweep')return createSweep({...artifact,x:dataArray(artifact.x).map(v=>v===null?NaN:v),y:dataArray(artifact.y).map(v=>v===null?NaN:v)});
    if(artifact.kind==='data.transform')return createTransform({...artifact,x:dataArray(artifact.x).map(v=>v===null?NaN:v),y:dataArray(artifact.y).map(v=>v===null?NaN:v)});
    if(artifact.kind==='result.matrix')return createMatrix({...artifact,x:dataArray(artifact.x).map(v=>v===null?NaN:v),y:dataArray(artifact.y).map(v=>v===null?NaN:v),z:dataArray(artifact.z).map(row=>dataArray(row).map(v=>v===null?NaN:v))});
    const out=deepClone(artifact);out.lineage=normalizeLineage(out.lineage||{parents:out.parents||out.parentId});return out;
  }

  const editMemory=window.DKDSDataEditMemory;

  const createStore=window.DKDSArtifactStoreFactory.create({
    STORE_VERSION,COLUMN_BUFFER_VERSION,COLUMN_RANGE_VERSION,MAX_COLUMN_RANGE_VALUES,COLUMN_BUFFER_RANGES,
    nowIso,deepClone,safeArray,isTypedSequence,sequenceArray,normalizeMetadata,acquisitionMetadata,
    validateColumnBufferValues,normalizeLineage,fingerprintArtifact,validateArtifact,column,rehydrateArtifact,editMemory
  });

  function serializeStore(store,{includeTransient=false}={}){
    const artifacts=store?.list?store.list({includeTransient}):safeArray(store?.artifacts).filter(a=>includeTransient||!a.transient);
    return {schema:STORE_VERSION,artifacts:artifacts.map(deepClone)};
  }
  function restoreStore(data){ return createStore(safeArray(data?.artifacts)); }

  window.DKDSData={
    ARTIFACT_VERSION,STORE_VERSION,COLUMN_BUFFER_VERSION,COLUMN_RANGE_VERSION,MAX_COLUMN_RANGE_VALUES,COLUMN_BUFFER_DTYPES,validateColumnBufferValues,nowIso,deepClone,hashString,makeId,stableId,
    provenanceStep,normalizeLineage,fingerprintArtifact,createTable,createSeries,createSweep,createTransform,createMatrix,createEventSeries,createPeakSet,
    createFitResult,createAnalysisResult,createAnnotation,createImageData,isArtifact,validateArtifact,
    column,columnValues,seriesId,rowId,rows,withProvenance,derive,summarize,
    rehydrateArtifact,createStore,serializeStore,restoreStore,transportDatasetFromTable,transportDatasetsFromArtifacts,normalizeDataTag,dataTagLabel,dataTagsFromText,columnDataTags,artifactDataTags,normalizeAcquisition,acquisitionMetadata,ACQUISITION_PROVENANCE
  };
})();
