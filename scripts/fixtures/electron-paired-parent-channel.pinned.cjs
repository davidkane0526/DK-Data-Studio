'use strict';
// Future native Electron helper's parent-side fixed pipe protocol. No IPC
// route, process launch, user consent, URL/path/command or renderer bridge.
// The native launcher must supply the exact captured owner and an independent
// child process identity/handle witness. Only the verified fixed data scope
// from lan-project-owner.js can be returned.
const MAX_REQUEST=2048, PAGE_CAP=256*1024,ROW_CAP=96*1024,HEADER_CAP=32*1024,MAX_REPLY=PAGE_CAP+HEADER_CAP;
const MAX_LEASE=2*60*60*1000,IO_LIMIT=4000,IDLE_LIMIT=5000;
const shape=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===keys.slice().sort().join('|');
const int=v=>Number.isSafeInteger(v)&&v>=0;
const id=v=>typeof v==='string'&&v.length>0&&Buffer.byteLength(v)<=160&&!/[\x00-\x1f\x7f-\x9f]/.test(v);
const scopeValid=v=>shape(v,['projectId','tabId','mount'])&&id(v.projectId)&&id(v.tabId)&&int(v.mount)&&v.mount>0;
const sameScope=(a,b)=>scopeValid(a)&&scopeValid(b)&&a.projectId===b.projectId&&a.tabId===b.tabId&&a.mount===b.mount;
const nonceValid=v=>Array.isArray(v)&&v.length===32&&v.every(x=>Number.isInteger(x)&&x>=0&&x<=255)&&v.some(x=>x!==0);
function operation(v){
 if(!v||typeof v!=='object')return null;
 if(v.kind==='attest'&&shape(v,['kind']))return {kind:'attest'};
 if(['index','workflows'].includes(v.kind)&&shape(v,['kind','offset','revision'])&&int(v.offset)&&v.offset<=100000&&
   (v.revision===null||int(v.revision))&&(v.offset===0||v.revision!==null))
  return {kind:v.kind,cursor:{offset:v.offset,revision:v.revision}};
 if(v.kind==='rows'&&shape(v,['kind','artifact_id','lifetime','revision','start','limit'])&&id(v.artifact_id)&&
   int(v.lifetime)&&v.lifetime>0&&int(v.revision)&&v.lifetime<=v.revision&&int(v.start)&&int(v.limit)&&v.limit>=1&&v.limit<=100)
  return {kind:'rows',range:{artifactId:v.artifact_id,lifetime:v.lifetime,revision:v.revision,start:v.start,limit:v.limit}};
 return null;
}
// Helper writes exactly one request then waits for the response. Fragments
// are allowed, concatenated frames are not. Reject length before copying.
async function readFrame(iterator){
 let bytes=Buffer.alloc(0),size=null;
 for(;;){
  const next=await iterator.next();
  if(next.done)return null;
  const chunk=next.value;
  if(!Buffer.isBuffer(chunk)||!chunk.length||bytes.length+chunk.length>MAX_REQUEST+4)throw Error('invalid frame');
  bytes=Buffer.concat([bytes,chunk],bytes.length+chunk.length);
  if(size===null&&bytes.length>=4){
   size=bytes.readUInt32BE(0);
   if(size===0||size>MAX_REQUEST)throw Error('invalid frame');
  }
  if(size===null||bytes.length<size+4)continue;
  if(bytes.length!==size+4)throw Error('unexpected pipelined frame');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(4));
  const v=JSON.parse(text);
  // Rust compact fixed request serialization is canonical. Reject duplicate
  // members, alternate numeric encodings or ambiguous whitespace, rather
  // than allowing JSON.parse's last-key-wins interpretation.
  if(JSON.stringify(v)!==text)throw Error('noncanonical frame');
  return v;
 }
}
function resultOf(op,r){
 if(shape(r,['status'])&&(r.status===409||r.status===503))return {kind:'unavailable'};
 if(op.kind==='rows'){
  if(!shape(r,['status','header','payload'])||r.status!==200)return null;
  if(Buffer.byteLength(JSON.stringify(r.header))>HEADER_CAP||Buffer.byteLength(JSON.stringify(r.payload))>ROW_CAP)return null;
  return {kind:'rows',header:r.header,payload:r.payload};
 }
 if(!shape(r,['status','payload'])||r.status!==200||Buffer.byteLength(JSON.stringify(r.payload))>PAGE_CAP)return null;
 return {kind:op.kind,payload:r.payload};
}
function openParentChannel({owner,reader,writer,childCurrent,expiresAt}={}){
 const now=performance.now();
 if(!owner||!scopeValid(owner.scope)||typeof owner.live!=='function'||typeof owner.attest!=='function'||
    typeof owner.readPaired!=='function'||typeof childCurrent!=='function'||!reader?.[Symbol.asyncIterator]||
    typeof reader.destroy!=='function'||typeof writer?.write!=='function'||typeof writer.destroy!=='function'||!Number.isFinite(expiresAt)||expiresAt<=now||expiresAt>now+MAX_LEASE)
  throw Error('native owner and inherited helper pipe witness required');
 const scope=Object.freeze({...owner.scope});
 let closed=false,sequence=0,pin=null,settle,watchdog;
 const closedSignal=new Promise(resolve=>{settle=resolve;});
 const live=()=>{
  if(closed||performance.now()>=expiresAt)return false;
  try{return childCurrent()===true&&owner.live()===true;}catch{return false;}
 };
 function close(){
  if(closed)return;
  closed=true;clearInterval(watchdog);settle(false);
  reader.destroy();writer.destroy();
 }
 reader.on('error',close);writer.on('error',close);
 reader.on('end',close);writer.on('close',close);
 watchdog=setInterval(()=>{if(!live())close();},250);
 watchdog.unref?.();
 const untilClosed=async(p,end)=>{
  let timer;
  try{
   const delay=Math.max(0,Math.min(end,expiresAt)-performance.now());
   if(!delay){close();return false;}
   return await Promise.race([Promise.resolve(p).catch(()=>false),closedSignal,new Promise(resolve=>{timer=setTimeout(()=>{close();resolve(false);},delay);})]);
  }finally{clearTimeout(timer);}
 };
 async function attest(end){
  if(!live())return false;
  return await untilClosed(owner.attest(),end)===true&&live();
 }
 async function write(reply,end){
  if(!live())return false;
  let body;try{body=Buffer.from(JSON.stringify(reply),'utf8');}catch{return false;}
  if(!body.length||body.length>MAX_REPLY)return false;
  const prefix=Buffer.alloc(4);prefix.writeUInt32BE(body.length);
  const bytes=Buffer.concat([prefix,body],body.length+4);
  return await untilClosed(new Promise(resolve=>{
   if(!live()){resolve(false);return;}
   try{writer.write(bytes,err=>resolve(!err));}catch{resolve(false);}
  }),end)===true&&live();
 }
 const done=(async()=>{
  try{
   const iterator=reader[Symbol.asyncIterator]();
   while(live()){
    const req=await untilClosed(readFrame(iterator),performance.now()+IDLE_LIMIT);
    if(!req||!shape(req,['lease','sequence','scope','operation'])||!nonceValid(req.lease)||
      !int(req.sequence)||req.sequence!==sequence+1||!sameScope(req.scope,scope)||!live())break;
    const op=operation(req.operation);
    if(!op)break;
    const supplied=Buffer.from(req.lease);
    if(pin&&!pin.equals(supplied))break;
    if(!pin)pin=supplied;
    sequence=req.sequence;
    const end=performance.now()+IO_LIMIT;
    if(!await attest(end))break;
    let result={kind:'attested'};
    if(op.kind!=='attest'){
     const response=await untilClosed(owner.readPaired(op),end);
     if(!response||!live()||!await attest(end))break;
     result=resultOf(op,response);
     if(!result)break;
    }
    if(!await write({lease:Array.from(pin),sequence,scope,result},end))break;
   }
  }catch{/* Fail closed; no error payload or data to an invalid child. */}
  finally{close();}
 })();
 return Object.freeze({done,close,isOpen:live});
}
module.exports=Object.freeze({openParentChannel});
