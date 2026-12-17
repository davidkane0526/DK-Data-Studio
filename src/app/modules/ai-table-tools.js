'use strict';
// These commands take references, not copies of rows from a chat transcript.
// Kernel already owns data.clean.table, the Artifact store, history and IO.
const str={type:'string'},rev={type:'integer',minimum:1};
function schema(properties,required){
  return {type:'object',properties,required,additionalProperties:false};
}
function pinned(store,id,revision,derived=false){
  if(typeof id!=='string'||!id||!Number.isSafeInteger(revision)||revision<1||store.artifactRevision(id)!==revision)
    throw Error('Table revision changed; refresh data.artifacts.list.');
  const table=store.get(id);
  if(table?.kind!=='data.table'||!table.columns.length)throw Error('Expected a nonempty table schema.');
  if(derived&&(table.metadata?.importedSource||!table.metadata?.agentGenerated||table.lineage?.role!=='derived'))
    throw Error('Only AI-derived outputs can be edited or reused. Keep the original table.');
  return table;
}
function reference(store,id){
  return {artifactId:id,artifactRevision:store.artifactRevision(id),fingerprint:store.fingerprint(id)};
}
async function exportCsv(store,args,current){
  const table=pinned(store,args.id,args.artifactRevision),input=reference(store,table.id);
  if(args.fingerprint!==undefined&&args.fingerprint!==input.fingerprint)throw Error('Table fingerprint changed.');
  const io=window.DKDSIO,stem=io.names.safe(args.defaultName||table.name).replace(/(?:\.csv)+$/i,'')||'table';
  const defaultName=stem+'.csv',content=io.csv.table(table,{includeUnits:true,lossless:true});
  const approved=await window.DKDSUI.dialogs.show({
    title:'导出完整数据表',message:table.name,meta:[{label:'文件名',value:defaultName},
      {label:'范围',value:table.rowCount+' 行 × '+table.columns.length+' 列，含单位'}],
    actions:[{id:'cancel',label:'取消'},{id:'export',label:'导出 CSV',kind:'primary',nativeSave:'export'}],
    defaultAction:'export',cancelAction:'cancel'
  });
  if(approved!=='export')return {ok:false,saved:false,cancelled:true,input};
  if(!current()||store.artifactRevision(table.id)!==input.artifactRevision||store.fingerprint(table.id)!==input.fingerprint)
    throw Error('Project or table changed before export. Refresh the catalog.');
  const saved=await io.csv.save(content,defaultName);
  // A browser acknowledges a download, Android may return a document URI,
  // and an aborted save must not be reported as a completed export.
  if(saved!==true&&!(typeof saved==='string'&&saved.trim()))return {ok:false,saved:false,input};
  return {ok:true,saved:true,input,defaultName,rowCount:table.rowCount,
    columns:table.columns.map(({key,name,dtype,unit})=>({key,name,dtype,unit})),
    coverage:{start:0,count:table.rowCount,sampling:'none'},truncated:false};
}
function cellValue(column,value){
  const dtype=column.dtype;
  if(dtype==='string'&&typeof value==='string')return value;
  if(dtype==='boolean'&&typeof value==='boolean')return value;
  if(window.DKDSData.COLUMN_BUFFER_DTYPES.includes(dtype)){
    const numeric=value===null?NaN:value;
    window.DKDSData.validateColumnBufferValues(dtype,[numeric]);
    return numeric;
  }
  throw Error('Value does not match column type '+dtype+': '+column.key);
}
function provenanceContext(input,context={}){
  const {source,provider='',model='',runId=''}=context;
  return source==='ai-agent'?{input,agent:{provider,model,runId,execution:'local'}}:{input};
}
function edit(store,upsert,args,context){
  const table=pinned(store,args.id,args.artifactRevision,true),{changes}=args;
  if(!Array.isArray(changes)||!changes.length)throw Error('Expected at least one cell change.');
  const edits=[],seen=new Set(),D=window.DKDSData;
  // get() returns a detached snapshot. Validate all changes before a single
  // publication, so even the last bad cell leaves data and history intact.
  for(const item of changes){
    const {row,column,value}=item||{};
    const matches=table.columns.filter(c=>c.key===column||c.id===column);
    if(!Number.isSafeInteger(row)||row<0||row>=table.rowCount||matches.length!==1)
      throw Error('Expected an existing row index and an unambiguous column key or ID.');
    const target=matches[0],key=JSON.stringify([row,target.id]);
    if(seen.has(key))throw Error('Duplicate edit for the same cell.');
    seen.add(key);
    const next=cellValue(target,value);
    if(Object.is(next,target.values[row]))continue;
    target.values[row]=next;
    edits.push({rowId:D.rowId(table,row),columnId:target.id});
  }
  if(edits.length){
    const updated=D.withProvenance(table,{type:'edit',providerId:'core.kernel.data-edit',pluginId:'core',version:'1.0.0',
      parameters:{edits},inputs:[table.id],environment:provenanceContext(reference(store,table.id),context)});
    upsert(updated,'AI 修改派生数据 · '+table.name);
  }
  return {ok:true,changed:edits.length,id:table.id,...reference(store,table.id)};
}
function replay(kernel,store,args,context){
  const recipe=pinned(store,args.id,args.artifactRevision,true);
  const source=pinned(store,args.sourceId,args.sourceRevision);
  const operations=recipe.provenance.filter(p=>p.outputs.includes(recipe.id)&&p.providerId==='core.kernel.data-clean');
  const [clean,...formulas]=operations;
  if(clean?.type!=='clean'||formulas.some(p=>p.type!=='formula')||source.id===recipe.id)
    throw Error('Select a data.clean.table output and a separate input table.');
  const original=recipe.lineage.metadata.input;
  if(!original?.artifactId)throw Error('Missing input evidence.');
  const signature=cols=>JSON.stringify(cols.map(({key,unit,dtype})=>[key,unit,dtype]));
  const schema=clean.environment.columns;
  if(schema?signature(schema)!==signature(source.columns):store.fingerprint(source.id)!==original.fingerprint)
    throw Error('Source schema, units or data types differ from the saved recipe.');
  // Whitelist only pure cleaning parameters. Never replay an overwrite,
  // a saved output ID, a later manual cell edit or a filesystem operation.
  const {dropNonFinite,filterFormula,deduplicateBy,sortBy,selectColumns,renameColumns}=clean.parameters;
  const deriveColumns=formulas.map(step=>step.parameters);
  return kernel.call('data.clean.table',{id:source.id,artifactRevision:args.sourceRevision,
    name:args.name||recipe.name+' · rerun',dropNonFinite,filterFormula,deduplicateBy,sortBy,selectColumns,
    renameColumns,deriveColumns,summaryOnly:true},context);
}
// Persist only the field bindings, axes and typed styles. The trace arrays,
// renderer state and source tables never become annotation payloads.
function axisSpec(axis={}){
  const title=typeof axis.title==='string'?axis.title:axis.title?.text;
  return { ...(typeof title==='string'?{title}:{}),...(axis.type?{type:axis.type}:{}),
    ...(Array.isArray(axis.range)?{range:[...axis.range]}:{}) };
}
function stagePlot(args,store,upsert,context){
  const D=window.DKDSData,{traces,layout}=args,{x,groupBy,input}=traces[0].meta;
  const ys=[...new Map(traces.map(t=>[t.meta.y.id,t.meta.y])).values()];
  const styles=traces.filter(t=>t.line).map(t=>({group:t.meta.groupValue,y:t.meta.y.id,...t.line}));
  const name=typeof args.title==='string'&&args.title||'AI Plot';
  const payload={version:1,x,ys,...(groupBy?{groupBy,styles}:{}),
    xaxis:axisSpec(layout.xaxis),yaxis:axisSpec(layout.yaxis)};
  const id=D.makeId('plot-recipe'),producer='core.kernel.table-plot';
  const recipe=D.createAnnotation({id,name,annotationType:'table-plot',semanticType:'plot.table-recipe',
    targetId:input.artifactId,payload,metadata:{agentGenerated:true},lineage:{role:'derived',producer,
      parents:[input.artifactId],operation:'plot',metadata:{input}},
    provenance:[{type:'plot',providerId:producer,pluginId:'core',version:'1.0.0',
      inputs:[input.artifactId],outputs:[id],environment:provenanceContext(input,context)}]});
  return ()=>{
    if(store.artifactRevision(input.artifactId)!==input.artifactRevision||store.fingerprint(input.artifactId)!==input.fingerprint)
      throw Error('Table changed during plotting. Refresh before saving the recipe.');
    upsert(recipe,'AI 保存绘图步骤 · '+name);
    return {id,artifactRevision:store.artifactRevision(id)};
  };
}
function reopenPlot(kernel,store,args,context){
  const {id,artifactRevision,targetId,targetRevision}=args;
  if(!Number.isSafeInteger(artifactRevision)||artifactRevision!==store.artifactRevision(id))throw Error('Plot recipe revision changed.');
  const recipe=store.get(id),shape=recipe?.payload,input=recipe?.lineage?.metadata?.input;
  if(recipe?.kind!=='annotation'||recipe.semanticType!=='plot.table-recipe'||shape?.version!==1||!input?.artifactId)
    throw Error('Expected a saved table plot.');
  const explicit=targetId!==undefined||targetRevision!==undefined;
  const sourceId=explicit?targetId:input.artifactId,revision=explicit?targetRevision:store.artifactRevision(sourceId);
  const table=pinned(store,sourceId,revision);
  // Restoring a project may renumber revisions. Only unchanged content can
  // be redrawn implicitly. A new table always requires an explicit revision.
  if(!explicit&&store.fingerprint(sourceId)!==input.fingerprint)throw Error('Plot input changed; select the new table revision explicitly.');
  function field(ref){
    const columns=table.columns.filter(c=>c.id===ref.id||sourceId!==input.artifactId&&c.key===ref.key);
    const c=columns[0];
    if(columns.length!==1||c.key!==ref.key||c.unit!==ref.unit||c.dtype!==ref.dtype)
      throw Error('Plot column, type or unit changed: '+ref.key);
    return c.id;
  }
  const request={artifactIds:[sourceId],artifactRevision:revision,title:recipe.name,x:field(shape.x),ys:shape.ys.map(field),
    layout:{xaxis:axisSpec(shape.xaxis),yaxis:axisSpec(shape.yaxis)}};
  if(shape.groupBy){
    request.groupBy=field(shape.groupBy);
    request.groupStyles=shape.styles.map(({y,...style})=>{
      const ref=shape.ys.find(c=>c.id===y);
      if(!ref)throw Error('Plot style references an unknown column.');
      return {...style,y:field(ref)};
    });
  }
  return kernel.call('plot.render',request,context);
}
function register(kernel,artifacts,upsert,captureScope){
  if(!kernel?.register||kernel.get?.('data.artifacts.export-csv'))return;
  const input={id:str,artifactRevision:rev},required=['id','artifactRevision'];
  kernel.register({id:'plot.reopen',title:'Redraw a saved table chart',
    description:'Use a plot.table-recipe annotation ID and its current revision. Redraw its unchanged source or pass targetId and targetRevision for another compatible table. Never exports.',
    inputSchema:schema({...input,targetId:str,targetRevision:rev},required),
    handler:(args,context)=>reopenPlot(kernel,artifacts(),args,context)});
  kernel.register({id:'data.artifacts.export-csv',title:'Export complete table CSV',filesystem:true,
    description:'Save the entire local table at this revision with units, including rows beyond previews. Optional defaultName. Never reconstruct CSV from chat.',
    inputSchema:schema({...input,fingerprint:str,defaultName:str},required),handler:args=>exportCsv(artifacts(),args,captureScope())});
  kernel.register({id:'data.derived.edit',title:'Edit cells in a derived table',destructive:true,
    description:'Edit an AI-derived table in one undo step using zero-based row indices and column keys or IDs. Use null for a missing numeric value. No formula recalculation.',
    inputSchema:schema({...input,changes:{type:'array',minItems:1,items:schema({row:{type:'integer',minimum:0},column:str,
      value:{type:['number','boolean','string','null']}},['row','column','value'])}},required.concat('changes')),
    handler:(args,context)=>edit(artifacts(),upsert,args,context)});
  kernel.register({id:'data.clean.replay',title:'Reuse a saved table recipe',destructive:true,
    description:'Use id and artifactRevision of a clean result. Re-run its saved cleaning and formula steps on sourceId at sourceRevision (matching table schema and units), creating a NEW table. Excludes later cell edits and saves.',
    inputSchema:schema({...input,sourceId:str,sourceRevision:rev,name:str},required.concat('sourceId','sourceRevision')),
    handler:(args,context)=>replay(kernel,artifacts(),args,context)});
}
module.exports=Object.freeze({register,stagePlot});
