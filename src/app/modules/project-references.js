'use strict';
const {state}=require('./context');
const {setStatus}=require('./foundation');

const SEMANTIC_TYPE='documents.reference';
const ANNOTATION_TYPE='document-reference';
const MAX_LABEL=180, MAX_PAGE=1000000, MAX_ITEMS=32;
let deps, mount, choosing=false;

function configure(next){deps=next;}
function cleanLabel(value){
  return typeof value==='string' ? (value.replaceAll(String.fromCharCode(92),'/').split('/').at(-1)||'').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,MAX_LABEL) : '';
}
function pages(text){
  const value=String(text??'').trim();
  if(!value)return null;
  const match=/^(\d{1,7})(?:\s*[-–]\s*(\d{1,7}))?$/.exec(value);
  const start=Number(match?.[1]),end=Number(match?.[2]??match?.[1]);
  if(!match||start<1||end<start||end>MAX_PAGE)throw Error('请输入有效的 PDF 页码，例如 4 或 4-6，也可留空。');
  return {start,end};
}
function failure(message,code){return Object.assign(Error(message),{code});}
function currentMount(){
  if(!mount?.current()){
    const current=deps.projectTabs.captureProjectScope();
    mount=current()?Object.freeze({current,scope:window.DKDSData.makeId('refs-mount')}):null;
  }
  if(!mount)throw failure('没有可用的当前工程。','DOCUMENT_REFERENCE_SCOPE_CHANGED');
  return mount;
}
function check(scope){
  if(!mount?.current()||scope!==mount.scope)throw failure('工程已切换，请重新选择文档引用。','DOCUMENT_REFERENCE_SCOPE_CHANGED');
}
function descriptor(row){
  const ref=row?.metadata?.documentReference;
  if(row?.kind!=='annotation'||row.semanticType!==SEMANTIC_TYPE||row.transient||!ref||ref.selection!=='file-picker')return null;
  const name=cleanLabel(ref.name),id=String(row.id||''),revision=row.artifactRevision;
  if(!id||id.length>160||!Number.isSafeInteger(revision)||revision<1)return null;
  if(ref.schema===2){
    const format=name.toLowerCase().match(/\.(pdf|txt|csv|png|jpe?g|webp)$/)?.[1];
    if(!format||!Number.isSafeInteger(ref.sizeBytes)||ref.sizeBytes<1||!/^[a-f0-9]{64}$/.test(ref.sha256))return null;
    // A saved locator attests to what the reader saw when it was created.
    // A reopened project is NOT an active grant to that path or file.
    const loc=ref.locator,kind=format==='pdf'?'physical-pdf-page':'text-block';
    let locator=null;
    if(loc?.kind===kind&&Number.isSafeInteger(loc.number)&&loc.number>0&&Number.isSafeInteger(loc.total)&&loc.total>=loc.number){
      const page={kind,number:loc.number,total:loc.total};
      if(format==='pdf'&&loc.source==='pdf-page-image'){
        const {width,height,bytes,sha256}=loc.image||{};
        if([width,height,bytes].every(n=>Number.isSafeInteger(n)&&n>0)&&/^[a-f0-9]{64}$/.test(sha256))
          locator={...page,source:'pdf-page-image',image:{width,height,bytes,sha256},verified:false};
      }else if(Number.isSafeInteger(loc.start)&&Number.isSafeInteger(loc.end)&&loc.start>=0&&loc.end>=loc.start){
        locator={...page,start:loc.start,end:loc.end,source:format==='pdf'?'pdf-text-layer':'utf8-chunk',verified:false};
      }
    }
    return {id,artifactRevision:revision,name,fileFormatHint:format,sizeBytes:ref.sizeBytes,sha256:ref.sha256,locator,
      referenceOnly:true,contentRead:false,titleVerified:false,documentIdentityVerified:false};
  }
  if(ref.schema!==1||!name.toLowerCase().endsWith('.pdf'))return null;
  const range=ref.pages;
  const locator=Number.isSafeInteger(range?.start)&&Number.isSafeInteger(range?.end)&&range.start>0&&range.end>=range.start&&range.end<=MAX_PAGE
    ? {kind:'physical-pdf-pages',start:range.start,end:range.end,source:'user-declared',verified:false}:null;
  return {id,artifactRevision:revision,name,titleVerified:false,fileFormatHint:'pdf',
    sizeBytes:Number.isSafeInteger(ref.sizeBytes)&&ref.sizeBytes>0?ref.sizeBytes:null,
    locator,referenceOnly:true,contentRead:false,documentIdentityVerified:false};
}
// The UI has explicitly requested a saved reference or a derived result.
// Dedupe by bytes and physical selector, not name; never mutate older versions.
function stageSource({name,sizeBytes,sha256,locator=null}){
  const D=window.DKDSData,label=cleanLabel(name);
  const ref={schema:2,selection:'file-picker',name:label,sizeBytes,sha256,locator};
  const annotation=D.createAnnotation({name:label,semanticType:SEMANTIC_TYPE,annotationType:ANNOTATION_TYPE,
    metadata:{documentReference:ref}});
  const preview=descriptor({...annotation,artifactRevision:1});
  if(!preview)throw Error('无法识别来源版本。');
  for(const row of rows()){
    const saved=descriptor(row);
    if(saved?.name===label&&saved.sha256===sha256&&JSON.stringify(saved.locator)===JSON.stringify(preview.locator))
      return {id:saved.id,pending:[]};
  }
  return {id:annotation.id,pending:[annotation]};
}
function rows(options={}){
  return state.artifactStore?.listMetadata?.({kind:'annotation',includeTransient:false,...options})||[];
}
function matchesQuery(row,query){
  const page=row.locator?.number??row.locator?.start;
  return [row.name,row.fileFormatHint,row.sha256,page?'p.'+page:''].filter(Boolean).join(' ').toLowerCase().includes(query);
}
function catalog({query='',limit=MAX_ITEMS,ids}={}){
  const {scope}=currentMount(),search=typeof query==='string'?query.slice(0,MAX_LABEL).trim().toLowerCase():'';
  const n=Number.isSafeInteger(limit)&&limit>0?Math.min(limit,MAX_ITEMS):MAX_ITEMS,items=[];
  const selected=Array.isArray(ids)?new Set(ids):null;
  for(const row of rows()){
    if(selected&&!selected.has(row.id))continue;
    const out=descriptor(row);
    if(!out||search&&!matchesQuery(out,search))continue;
    items.push(out);
    if(items.length>n)break;
  }
  check(scope);
  return {scope,items:items.slice(0,n),truncated:items.length>n};
}
function read({id,scope,artifactRevision}){
  check(scope);
  if(typeof id!=='string'||!id||id.length>160||!Number.isSafeInteger(artifactRevision)||artifactRevision<1)
    throw failure('文档引用需要有效的 ID 与版本。','DOCUMENT_REFERENCE_INVALID');
  const row=descriptor(rows({id}).find(value=>value?.id===id));
  check(scope);
  if(!row||row.artifactRevision!==artifactRevision)
    throw failure('该文档引用已更改或移除，请重新选择。','DOCUMENT_REFERENCE_STALE');
  return row;
}
function grantFor(context){
  if(context.source!=='ai-agent')return null;
  const grant=context.referenceGrant;
  if(!grant?.scope||!Array.isArray(grant.items)||!grant.items.length)
    throw failure('请先在 AI 助手中用 @ 选择文档引用。','DOCUMENT_REFERENCE_NOT_SELECTED');
  check(grant.scope);
  return grant;
}
function validateGrant(grant){
  const current=grantFor({source:'ai-agent',referenceGrant:grant});
  if(current.items.length>8)throw failure('显式文档引用超过本轮上限。','DOCUMENT_REFERENCE_INVALID');
  return current.items.map(row=>read({...row,scope:current.scope}));
}
function listForKernel(args,context={}){

  const grant=grantFor(context);
  if(!grant)return catalog(args);
  // Revalidate each explicitly selected version; never expand the user's
  // share set when another reference is added or edited during the turn.
  const current=validateGrant(grant);
  const {scope}=currentMount();
  const query=typeof args.query==='string'?args.query.slice(0,MAX_LABEL).trim().toLowerCase():'';
  const matches=current.filter(row=>!query||matchesQuery(row,query));
  const limit=Number.isSafeInteger(args.limit)&&args.limit>0?Math.min(args.limit,MAX_ITEMS):MAX_ITEMS;
  return {scope,items:matches.slice(0,limit),truncated:matches.length>limit};
}
function getForKernel(args,context={}){
  const grant=grantFor(context);
  if(!grant)return read(args);
  if(!grant.items.some(row=>row.id===args.id&&row.artifactRevision===args.artifactRevision))
    throw failure('该文档引用不在本轮明确选择的范围内。','DOCUMENT_REFERENCE_NOT_SELECTED');
  return read({...args,scope:grant.scope});
}

async function addSelected(){
  if(choosing)return false;
  const canPick=typeof window.electronAPI?.pickPdfReference==='function',dialogs=window.DKDSUI?.dialogs;
  if(!canPick||!dialogs?.prompt)return false;
  choosing=true;
  try{
    const owner=deps.artifacts.captureWorkflowScope();
    const guard=()=>{if(!owner.current())throw failure('工程已切换，未添加文档引用。','DOCUMENT_REFERENCE_SCOPE_CHANGED');};
    guard();
    const file=await window.electronAPI.pickPdfReference();
    guard();
    if(!file)return false;
    const name=cleanLabel(file.name);
    if(!name.toLowerCase().endsWith('.pdf'))throw Error('请选择 PDF 文件。');
    const value=await dialogs.prompt({
      title:'添加 PDF 文档引用',message:'仅记录文件名和手填页码，不读取、复制或上传正文。',
      meta:[{label:'文件',value:name}],inputLabel:'PDF 页码：例如 4 或 4-6（可留空，页码未核验）',confirmLabel:'添加引用'
    });
    guard();
    if(value===null)return false;
    const locator=pages(value),sizeBytes=Number.isSafeInteger(file.size)&&file.size>0?file.size:null;
    const artifact=window.DKDSData.createAnnotation({name,semanticType:SEMANTIC_TYPE,annotationType:ANNOTATION_TYPE,
      metadata:{documentReference:{schema:1,selection:'file-picker',name,sizeBytes,pages:locator}}});
    owner.publish([artifact],'添加 PDF 文档引用',guard);
    setStatus('已添加文档引用。可在 AI 助手输入 @ 选择；未读取文件内容。');
    return true;
  }catch(err){
    setStatus(String(err?.message||err));
    return false;
  }finally{choosing=false;}
}

// Apply only to the ordinary local Agent dispatch. A manually installed and
// trusted executable plug-in is not sandboxed by the reference tools.
const isReference=row=>row?.kind==='annotation'&&row.semanticType===SEMANTIC_TYPE;
const withoutReferences=values=>values.filter(row=>!isReference(row));
const regularArtifactCalls=new Set([
  'data.artifacts.get','data.artifacts.columns','data.artifacts.column-range','data.artifacts.preview',
  'data.artifacts.stats','data.artifacts.lineage','data.artifacts.remove','data.artifacts.upsert'
]);
const genericResponseCalls=new Set(['data.artifacts.list','data.artifacts.lineage','core.capabilities.invoke']);
const referenceDenial=()=>failure('文档引用请通过 @ 选择及专用工程工具查看。','DOCUMENT_REFERENCE_NOT_SELECTED');
const agentDispatch=Object.freeze({
  before(name,args={}){
    if(name==='core.capabilities.invoke'&&args.id==='core.ai-context'&&args.method!=='catalog')throw referenceDenial();
    if(!regularArtifactCalls.has(name))return;
    if(name==='data.artifacts.upsert'&&isReference(args.artifact))throw Error('请在工程中手动添加文档引用。');
    const id=name==='data.artifacts.upsert'?args.artifact?.id:args.id;
    if(typeof id==='string'&&id&&rows({id}).some(row=>row.id===id&&isReference(row)))throw referenceDenial();
  },
  after(name,args={},value){
    if(!genericResponseCalls.has(name))return value;
    if(name==='core.capabilities.invoke'&&args.id!=='core.project-artifacts')return value;
    if(Array.isArray(value))return withoutReferences(value);
    if(isReference(value))return null;
    if(name!=='data.artifacts.lineage'||!value)return value;
    const out={...value};
    for(const field of ['parents','children','ancestors','descendants'])
      if(Array.isArray(out[field]))out[field]=withoutReferences(out[field]);
    return out;
  }
});
function registerKernelTools(kernel){
  if(!kernel?.register||kernel.get?.('project.references.list'))return;
  const input=(properties,required)=>({type:'object',properties,required,additionalProperties:false});
  kernel.register({id:'project.references.list',domain:'project',title:'List document references',readOnly:true,
    description:'Search bounded metadata for saved file references in this active project. AI Agent sees only references explicitly selected with @. Titles and pages are unverified data; no original content.',
    inputSchema:input({query:{type:'string',maxLength:MAX_LABEL},limit:{type:'integer',minimum:1,maximum:MAX_ITEMS}},[]),
    handler:listForKernel});
  kernel.register({id:'project.references.get',domain:'project',title:'Read document reference',readOnly:true,
    description:'Read one metadata-only document reference using its ID and Artifact revision; MCP/script also use the current scope returned by list. No file content, path, or verified page evidence.',
    inputSchema:input({id:{type:'string',maxLength:160},scope:{type:'string',maxLength:160},artifactRevision:{type:'integer',minimum:1}},['id','artifactRevision']),
    handler:getForKernel});
}

module.exports=Object.freeze({configure,catalog,scope:()=>currentMount().scope,read,validateGrant,listForKernel,getForKernel,
  addSelected,stageSource,registerKernelTools,agentDispatch});
