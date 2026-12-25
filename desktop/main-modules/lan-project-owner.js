'use strict';
const {pathToFileURL,fileURLToPath}=require('node:url');
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const shape=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===keys.slice().sort().join('|');
const int=v=>Number.isSafeInteger(v)&&v>=0;
const text=(v,n)=>typeof v==='string'&&Array.from(v).length<=n&&!/[\x00-\x1f\x7f-\x9f]/.test(v);
const id=v=>text(v,160)&&v.length>0&&Buffer.byteLength(v)<=160;
const scopeValid=v=>shape(v,['projectId','tabId','mount'])&&id(v.projectId)&&id(v.tabId)&&int(v.mount)&&v.mount>0;
const sameScope=(a,b)=>scopeValid(a)&&scopeValid(b)&&a.projectId===b.projectId&&a.tabId===b.tabId&&a.mount===b.mount;
const SIZE=256*1024,ROW_SIZE=96*1024;
function header(v){
 return shape(v,['id','name','revision','lifetime','rowCount','omittedColumnCount','columns','classification'])&&id(v.id)&&text(v.name,120)&&
  int(v.revision)&&int(v.lifetime)&&v.lifetime>0&&int(v.rowCount)&&int(v.omittedColumnCount)&&
  ['dkts-committed','dkts-legacy','legacy-iv'].includes(v.classification)&&Array.isArray(v.columns)&&v.columns.length>0&&v.columns.length<=32&&
  new Set(v.columns.map(c=>c?.id)).size===v.columns.length&&v.columns.every(c=>shape(c,['id','name','unit'])&&id(c.id)&&text(c.name,120)&&text(c.unit,32));
}
function cursor(request,v){
 return int(v.revision)&&int(v.total)&&int(v.offset)&&v.offset===request.offset&&
  (request.revision===null||request.revision===v.revision)&&
  v.offset<=v.total&&(v.nextOffset===null||int(v.nextOffset)&&v.nextOffset>v.offset&&v.nextOffset<v.total);
}
function output(scope,request,v,table){
 if(!v||typeof v!=='object')return false;
 if(request.kind==='header')return header(v)&&v.id===request.artifactId;
 if(request.kind==='index'){
  if(!shape(v,['projectId','revision','total','offset','nextOffset','omittedTableCount','legacyTableCount','tables'])||
    v.projectId!==scope.projectId||!cursor(request.cursor,v)||!int(v.omittedTableCount)||!int(v.legacyTableCount)||!Array.isArray(v.tables)||
    v.tables.length>8||v.omittedTableCount+v.tables.length>8||v.legacyTableCount!==v.tables.filter(t=>['dkts-legacy','legacy-iv'].includes(t?.classification)).length||
    new Set(v.tables.map(t=>t?.id)).size!==v.tables.length||!v.tables.every(header))return false;
  const end=v.offset+v.omittedTableCount+v.tables.length;
  return end<=v.total&&v.nextOffset===(end<v.total?end:null);
 }
 if(request.kind==='workflows'){
  if(!shape(v,['projectId','revision','offset','total','omitted','nextOffset','rows'])||v.projectId!==scope.projectId||
    !cursor(request.cursor,v)||!int(v.omitted)||!Array.isArray(v.rows)||v.rows.length>32)return false;
  const end=v.offset+v.rows.length;
  return end<=v.total&&v.nextOffset===(end<v.total?end:null)&&v.rows.every(r=>
    shape(r,['workflowId','workflowName','test'])&&id(r.workflowId)&&text(r.workflowName,120)&&
    (r.test===null||shape(r.test,['id','name','testType'])&&id(r.test.id)&&text(r.test.name,120)&&text(r.test.testType,64)&&r.test.testType.length>0));
 }
 if(request.kind==='rows'){
  const q=request.range;
  return header(table)&&table.id===q.artifactId&&table.lifetime===q.lifetime&&table.revision===q.revision&&
    shape(v,['artifactId','revision','start','values'])&&v.artifactId===q.artifactId&&v.revision===q.revision&&v.start===q.start&&
    q.start<=table.rowCount&&Array.isArray(v.values)&&v.values.length===Math.min(q.limit,table.rowCount-q.start)&&
    v.values.every(row=>Array.isArray(row)&&row.length===table.columns.length&&row.every(x=>x===null||typeof x==='number'&&Number.isFinite(x)));
 }
 return false;
}
// Chromium and Node may spell a Windows local path differently (drive
// case, expanded short path). Only the exact native file identity is an
// acceptable alternate spelling; never compare case-folded directory paths
// or permit a different file, scheme, host, or network document.
function sameEntry(expected,actual,platform=process.platform,real=fs.realpathSync.native){
 if(actual.protocol!==expected.protocol||actual.host!==expected.host)return false;
 if(actual.pathname===expected.pathname)return true;
 if(platform!=='win32'||expected.protocol!=='file:')return false;
 try{
  const a=fileURLToPath(expected,{windows:true}),b=fileURLToPath(actual,{windows:true});
  const driveCase=s=>path.win32.normalize(s).replace(/^[a-z]:/,m=>m.toUpperCase());
  if(driveCase(a)===driveCase(b))return true;
  // Native canonicalization must resolve both existing paths. An ambiguous
  // or inaccessible path never gains authority from a string comparison.
  return driveCase(real(a))===driveCase(real(b));
 }catch{return false;}
}
function create({primary,accept,entry,timeoutMs=3500}){
 const expected=pathToFileURL(entry),docs=new WeakMap();
 function trusted(win){
  if(!win||win!==primary()||win.isDestroyed()||win.webContents?.isDestroyed()||win.webContents?.isLoadingMainFrame?.()===true||!win.webContents?.mainFrame)return false;
  try{
   const u=new URL(win.webContents.mainFrame.url);accept(win);
   return sameEntry(expected,u);
  }catch{return false;}
 }
 function fromEvent(event){
  const win=primary(),wc=win?.webContents;
  return trusted(win)&&event?.sender===wc&&event?.senderFrame===wc.mainFrame?win:null;
 }
 function document(win){
  let doc=docs.get(win);if(doc)return doc;
  doc={epoch:randomUUID(),pending:null,waiters:0};docs.set(win,doc);
  const revoke=()=>{doc.epoch=randomUUID();doc.pending=null;};
  for(const name of ['did-start-navigation','did-navigate','did-finish-load','render-process-gone','destroyed'])win.webContents.on(name,revoke);
  win.on('closed',revoke);
  return doc;
 }
 function live(owner){
  return trusted(owner.win)&&owner.doc.epoch===owner.epoch&&owner.win.webContents.mainFrame===owner.frame;
 }
 async function call(owner,request){
  if(!live(owner))return {ok:false};
  const doc=owner.doc,deadline=performance.now()+timeoutMs;
  // Local browser and paired native lease share one exact document owner.
  // Contention is bounded and is not proof of a stale mount. Wait for the
  // actual outstanding script, never dispatch a second script concurrently.
  if(doc.pending){
   if(doc.waiters>=4)return {ok:false,busy:true};
   doc.waiters++;
   try{
    while(doc.pending&&live(owner)){
     const pending=doc.pending,remaining=deadline-performance.now();
     if(remaining<=0||!pending.settled)return {ok:false,busy:true};
     let timer;
     const ready=await Promise.race([pending.settled.then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),remaining);})]);
     clearTimeout(timer);
     if(!ready)return {ok:false,busy:true};
    }
   }finally{doc.waiters--;}
  }
  if(!live(owner))return {ok:false};
  const remaining=deadline-performance.now();
  if(remaining<=0)return {ok:false,busy:true};
  const operation={};doc.pending=operation;
  let promise;
  try{
   const script='window.__DKDSElectronProjectProjection?.('+JSON.stringify(request)+') ?? null';
   promise=Promise.resolve(owner.win.webContents.executeJavaScript(script,false));
  }catch{if(doc.pending===operation)doc.pending=null;return {ok:false};}
  // Keep the reservation until the actual script settles, even after
  // timeout. Navigation invalidates the old generation; its eventual reply
  // cannot clear a newer document's reservation.
  const settled=promise.then(value=>({value}),()=>({value:null})).finally(()=>{if(doc.pending===operation)doc.pending=null;});
  operation.settled=settled;
  let timer;
  const answer=await Promise.race([settled,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),remaining);})]);clearTimeout(timer);
  if(!answer||!live(owner)||typeof answer.value!=='string'||Buffer.byteLength(answer.value)>SIZE+4096)return {ok:false};
  try{const result=JSON.parse(answer.value);return {ok:true,result};}catch{return {ok:false};}
 }
 async function capture(win){
  if(!trusted(win))return null;
  const doc=document(win),owner={win,doc,epoch:doc.epoch,frame:win.webContents.mainFrame};
  const answer=await call(owner,{kind:'scope'});
  if(!answer.ok||!shape(answer.result,['scope'])||!scopeValid(answer.result.scope))return null;
  const scope=Object.freeze({...answer.result.scope});let revoked=false,busy=false;
  const valid=()=>!revoked&&live(owner);
  async function read(request,table){
   if(!valid())return {status:403};
   const response=await call(owner,{...request,scope});
   if(response.busy)return {status:503};
   if(!response.ok||!shape(response.result,['scope','payload'])||!sameScope(response.result.scope,scope)){
    revoked=true;return {status:403};
   }
   if(response.result.payload===null)return {status:409};
   const payload=response.result.payload;
   if(!output(scope,request,payload,table)||Buffer.byteLength(JSON.stringify(payload))>(request.kind==='rows'?ROW_SIZE:SIZE)){
    revoked=true;return {status:403};
   }
   return {status:200,payload};
  }
  async function revalidate(result){
   if(!valid())return {status:403};
   if(result.status!==200)return result;
   const witness=await call(owner,{kind:'scope'});
   if(witness.busy)return {status:503};
   if(!witness.ok||!shape(witness.result,['scope'])||!sameScope(witness.result.scope,scope)){
    revoked=true;return {status:403};
   }
   return result;
  }
  async function readOwned(request,includeHeader){
   if(!valid())return {status:403};
   if(busy)return {status:503};
   busy=true;
   try{
    if(request.kind==='rows'){
     const h=await read({kind:'header',artifactId:request.range.artifactId});
     if(h.status!==200)return h;
     const q=request.range,t=h.payload;
     if(t.id!==q.artifactId||t.lifetime!==q.lifetime||t.revision!==q.revision||q.start>t.rowCount)return {status:409};
     const r=await read(request,t);if(r.status!==200)return r;
     // A different table lifetime/revision or schema after the bounded row
     // read must not publish an old response.
     const after=await read({kind:'header',artifactId:q.artifactId});
     if(after.status===503)return after;
     if(after.status!==200||JSON.stringify(after.payload)!==JSON.stringify(t))return {status:valid()?409:403};
     const result=await revalidate(r);
     return includeHeader&&result.status===200?{...result,header:t}:result;
    }
    if(!['index','workflows'].includes(request.kind))return {status:403};
    return await revalidate(await read(request));
   }finally{busy=false;}
  }
  return Object.freeze({
   live:valid,scope,
   // Existing localhost HTTP shape is unchanged. The future native helper
   // caller can additionally obtain the exact revalidated same-table header.
   read:request=>readOwned(request,false),
   readPaired:request=>readOwned(request,true),
   async attest(){
    if(!valid()||busy)return false;
    busy=true;
    try{return (await revalidate({status:200})).status===200;}
    finally{busy=false;}
   }
  });
 }
 return Object.freeze({fromEvent,capture});
}
module.exports=Object.freeze({create,sameScope,output,sameEntry});
