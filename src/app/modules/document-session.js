'use strict';
const {makeReader}=require('./document-reader');

// Core owns revision checks, reading and publishing. The panel owns the
// current selection. A saved result is a fresh, undoable DataTable, never
// a mutation of a referenced table, a measurement or an imported raw file.
const MAX_ROWS=256,MAX_COLUMNS=12,MAX_CONTEXT=48000;
const cleanName=name=>String(name||'').split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim();
const columnInfo=({id,key,name,role,unit,dtype,quantity,dimension})=>({id,key,name,role,unit,dtype,quantity,dimension});
function tableChoices(store){
  return store.listMetadata({kind:'data.table',includeTransient:false}).filter(row=>row.rowCount&&row.columns.length)
    .map(({id,name,artifactRevision,rowCount,columns})=>({id,name,artifactRevision,rowCount,columns:columns.map(columnInfo)}));
}
function takeRange(store,grant){
  const {id,artifactRevision,columns,first,last}=grant;
  if(typeof id!=='string'||!id||!Number.isSafeInteger(artifactRevision)||artifactRevision<1||artifactRevision!==store.artifactRevision(id))
    throw Error('所选数据表已更改，请重新选择列和行范围。');
  if(!Array.isArray(columns)||!columns.length||columns.length>MAX_COLUMNS||new Set(columns).size!==columns.length)
    throw Error('请选择 1 到 '+MAX_COLUMNS+' 个不同的列。');
  const schema=store.columnMetadata(id);
  if(!schema||!Number.isSafeInteger(first)||first<1||!Number.isSafeInteger(last)||last<first||last-first+1>MAX_ROWS)
    throw Error('请选择连续的 1 到 '+MAX_ROWS+' 行。');
  const fields=columns.map(columnId=>{
    const col=schema.find(item=>item.id===columnId);
    if(!col||schema.filter(item=>item.id===columnId).length!==1||last>col.length)
      throw Error('列不存在、不唯一或所选范围超出表格。');
    const range=store.readColumnRange(id,columnId,{start:first-1,limit:last-first+1});
    if(range?.owner.columnId!==columnId||range.artifactRevision!==artifactRevision||range.length!==last-first+1)
      throw Error('列标识不唯一或数据已变化。');
    const {name,role,unit,dtype,quantity,dimension}=columnInfo(col);
    const values=range.values.map(v=>{
      if(v==null||Number.isNaN(v))return null;
      if(typeof v==='number'&&Number.isFinite(v)||typeof v==='string'||typeof v==='boolean')return v;
      throw Error('选择的列含无穷值或复杂对象，请先在工程中处理该列。');
    });
    // No source paths, project labels, credentials, unselected column values,
    // arbitrary metadata or free-form notes are sent to the model.
    return {name,role,unit,dtype,quantity,dimension,values};
  });
  const data={kind:'selected-range',sample:'none',artifactRevision,first,last,rows:last-first+1,totalRows:schema[0].length,
    columnCount:fields.length,totalColumns:schema.length,nullMeans:'empty or NaN',columns:fields};
  const fingerprint=window.DKDSData.fingerprintArtifact(data);
  if(JSON.stringify(data).length>MAX_CONTEXT)throw Error('所选数据过长，请减少行数或列数，不会截断单元格。');
  return {data:{...data,fingerprint},source:{id,artifactRevision,first,last,columnIds:[...columns],fingerprint}};
}
function matrixFromText(text,name='',mime=''){
  const raw=text.trim(),fence=/^\x60{3}(json|csv)\s*\r?\n([\s\S]*?)\n\x60{3}$/i.exec(raw);
  const body=fence?fence[2]:text;
  if(/\.csv$/i.test(name)||/^text\/csv\b/i.test(mime)||fence?.[1].toLowerCase()==='csv'){
    const [columns,...rows]=window.DKDSIO.csv.parseRows(body);
    return {columns,rows,kind:'csv'};
  }
  if(body.trimStart().startsWith('{')){
    let value;
    try{value=JSON.parse(body);}catch{}
    if(Array.isArray(value?.columns)&&value.columns.length&&Array.isArray(value?.rows))
      return {columns:value.columns,rows:value.rows,kind:'json',summary:typeof value.summary==='string'?value.summary:''};
    if(typeof value?.summary==='string'&&value.summary.trim()&&!value.columns?.length&&!value.rows?.length)
      return {columns:['AI 回答'],rows:[[value.summary]],kind:'report'};
  }
  const lines=body.split(/\r?\n/),cells=line=>line.trim().replace(/^\||\|$/g,'').split('|').map(v=>v.trim());
  for(let i=1;i<lines.length;i++){
    if(!lines[i].includes('|')||!lines[i-1].includes('|')||!cells(lines[i]).every(v=>/^:?-{3,}:?$/.test(v)))continue;
    const columns=cells(lines[i-1]),rows=[];
    for(let n=i+1;n<lines.length&&lines[n].includes('|');n++)rows.push(cells(lines[n]));
    if(columns.length===cells(lines[i]).length&&rows.length&&rows.every(r=>r.length===columns.length))
      return {columns,rows,kind:'markdown-table'};
  }
  return {columns:['AI 回答'],rows:[[text]],kind:'report'};
}
function makeColumns(matrix){
  const {columns,rows,kind}=matrix;
  if(!columns?.length||!rows?.length||columns.length>256||rows.length>65536||
    columns.some(label=>typeof label!=='string'||!label.trim())||
    rows.some(row=>!Array.isArray(row)||row.length!==columns.length||
      row.some(value=>!(value===null||typeof value==='string'||Number.isFinite(value)))))
    throw Error('结果需要完整表头，每行列数一致，最多 256 列、65,536 行。');
  return columns.map((label,index)=>{
    const match=label.match(/^(.+?)\s*[\[(]([^\[\]()]{1,24})[\])]$/);
    const cells=rows.map(r=>r[index]);
    const numeric=kind!=='report'&&cells.some(v=>v!==null&&v!=='')&&cells.every(v=>
      v==null||v===''||Number.isFinite(v)||typeof v==='string'&&
      /^[-+]?(?:0|[1-9]\d*)(?:\.\d*)?(?:[eE][-+]?\d+)?$/.test(v)&&Number.isFinite(Number(v))&&
      (!Number.isInteger(Number(v))||Number.isSafeInteger(Number(v)))&&
      (Number(v).toString()===v||v.split(/[eE]/)[0].replace(/\D/g,'').length<=15&&!(Number(v)===0&&/[1-9]/.test(v.split(/[eE]/)[0]))));
    return {key:'result_'+(index+1),name:match?.[1]||label,unit:match?.[2]||'',dtype:numeric?'number':'string',
      metadata:{originalLabel:label},values:cells.map(v=>v==null||numeric&&v===''?null:numeric?Number(v):String(v))};
  });
}
function resultArtifact(result,source,parents){
  const D=window.DKDSData,{text,name,mime,provider,model,compute,responseId}=result;
  const image=/^image\/(png|jpeg|webp)$/.test(mime);
  if(!image&&(typeof text!=='string'||!text.trim()||text.length>4000000))throw Error('无法保存空文本或超过 400 万字符的结果。');
  const matrix=image?{kind:'image'}:matrixFromText(text,name,mime);
  const verified=compute?.verified===true;
  // Code, if returned by the provider, is inert provenance. Never run it.
  const calls=(Array.isArray(compute?.calls)?compute.calls:[]).map(({id,status,code})=>({id,status,code}));
  const evidence={provider,model,responseId,receivedAt:result.receivedAt||new Date().toISOString(),origin:'ai-generated',
    format:matrix.kind,source,coverage:result.coverage,summary:matrix.summary,verifiedComputation:verified,calls,
    limitation:verified?'服务商返回了代码执行记录。结论仍需复核。':'未提供可核验的代码执行记录，非实测数据。'};
  if(matrix.kind==='markdown-table'||matrix.kind==='json')evidence.originalResponse=text;
  const spec={name:cleanName(name)||'AI · '+(image?'派生图片':matrix.kind==='report'?'分析报告':'派生数据'),
    source:{type:'ai-generated'},metadata:{agentGenerated:true,importedSource:false,aiDocument:evidence},
    lineage:{parents,role:'derived',producer:'core.ai-context',operation:'document-analysis'},
    provenance:[{type:'document-analysis',providerId:provider,inputs:parents,parameters:{model,source,verifiedComputation:verified}}]};
  if(image){
    const {sha256,size,base64,width,height}=result;
    if(![size,width,height].every(x=>Number.isSafeInteger(x)&&x>0)||
       typeof base64!=='string'||base64.length!==4*Math.ceil(size/3)||!/^[0-9a-f]{64}$/.test(sha256))
      throw Error('图片尺寸、字节数或校验值无效。');
    // channels describes the decoded preview. Original encoded bytes stay unchanged.
    spec.metadata.encodedFile={sha256,size,mime,channelInterpretation:'decoded-rgba8'};
    return D.createImageData({...spec,width,height,channels:4,data:{encoding:'base64',mime,base64}});
  }
  return D.createTable({...spec,columns:makeColumns(matrix)});
}
function openDocumentSession({file,store,artifacts,references}){
  const owner=artifacts.captureWorkflowScope(),current=owner.current;
  if(!current())throw Error('请先打开工程。');
  const reader=file?makeReader(file,current):null;
  let closed=false;
  function guard(){
    if(closed||!current())throw Error('工程已切换，请重新选择附件和数据。');
  }
  function publish(rows,label){
    if(!rows.length)return;
    const check=()=>{if(!current())throw Error('工程已切换，未写入。');};
    check();
    const ids=new Set(rows.map(row=>row.id));
    if(ids.size!==rows.length||rows.some(row=>store.has(row.id)))throw Error('无法分配新的数据 ID。');
    owner.publish(rows,label,check);
  }
  async function fileInfo(excerpt){
    guard();
    if(!file)return null;
    const sha256=await reader.revision();
    guard();
    if(excerpt&&(!reader.owns(excerpt)||excerpt.sha256!==sha256))throw Error('所选内容与本地文档版本不一致。');
    const locator=excerpt?{kind:excerpt.source==='utf8-chunk'?'text-block':'physical-pdf-page',number:excerpt.number,
      total:excerpt.total,source:excerpt.source,
      ...(excerpt.source==='pdf-page-image'?{image:excerpt.image}:{start:excerpt.start,end:excerpt.end})}:null;
    return {name:cleanName(file.name),sizeBytes:file.size,sha256,locator};
  }
  async function remember(excerpt){
    const info=await fileInfo(excerpt);
    guard();
    if(!info)throw Error('请先选择文档。');
    const ref=references.stageSource(info);
    publish(ref.pending,'添加文档引用');
    return {id:ref.id,created:!!ref.pending.length};
  }
  async function transfer({selection,excerpt}={}){
    const document=await fileInfo(excerpt);
    guard();
    const selected=selection?takeRange(store,selection):null;
    const table=selected?.source;
    function verify(){
      if(!current()||table&&store.artifactRevision(table.id)!==table.artifactRevision)
        throw Error('项目或输入表版本已变化，请重新选择后分析。');
    }
    function saveResult(result){
      verify();
      const ref=document?references.stageSource(document):null;
      const parents=[ref?.id,table?.id].filter(Boolean);
      const artifact=resultArtifact(result,{document,table},parents);
      publish([...(ref?.pending||[]),artifact],'保存 AI 派生结果');
      return {id:artifact.id,name:artifact.name,kind:artifact.kind,rows:artifact.rowCount??artifact.height};
    }
    return Object.freeze({document,table,context:selected?.data,verify,saveResult});
  }
  return Object.freeze({reader,tables(){guard();return tableChoices(store);},preview(grant){guard();return takeRange(store,grant);},
    transfer,remember,current,close(){closed=true;reader?.close();}});
}
module.exports=Object.freeze({openDocumentSession});
