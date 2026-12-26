'use strict';
// Independent fixed owner pipe contract for the SMB picker host. No launch,
// renderer access, credentials, local paths or writes. Scope tokens never
// leave this owner-client closure.
const HELLO_CAP=1024,COMMAND_CAP=256*1024,REPLY_CAP=34*1024*1024;
const MAX_LIST=2048,MAX_FILES=32,MAX_BYTES=24*1024*1024;
const EXTENSIONS=new Set(['csv','tsv','txt','dat','json','png','jpg','jpeg']);
const shape=(value,keys)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join('|')===keys.slice().sort().join('|');
const pid=value=>Number.isInteger(value)&&value>0&&value<=0xffffffff;
const integer=value=>Number.isSafeInteger(value)&&value>=0;
const nonce=value=>Array.isArray(value)&&value.length===32&&value.every(v=>Number.isInteger(v)&&v>=0&&v<=255)&&value.some(v=>v!==0);
const sameNonce=(a,b)=>nonce(a)&&nonce(b)&&Buffer.from(a).equals(Buffer.from(b));
const part=value=>typeof value==='string'&&value.length>0&&Buffer.byteLength(value,'utf8')<=255&&value!=='.'&&value!=='..'&&
 !/[. ]$/.test(value)&&!/[\\/:*?"<>|\x00-\x1f\x7f-\x9f]/.test(value)&&!/[\uD800-\uDFFF]/u.test(value);
const relative=(value,allowEmpty=true)=>typeof value==='string'&&Buffer.byteLength(value,'utf8')<=4096&&
 (value===''?allowEmpty:value.split('/').every(part));
const supported=value=>typeof value==='string'&&value.includes('.')&&EXTENSIONS.has(value.split('.').at(-1).toLowerCase());
const canonical=(value,text)=>JSON.stringify(value)===text;
const publicIdentity=value=>shape(value,['server','share','folder'])&&part(value.server)&&!value.server.includes('@')&&part(value.share)&&relative(value.folder);
const genericFailure=()=>Error('原生 SMB 连接已结束，请重新选取目录。');
const knownErrors=new Set([
 '请选择 Windows 网络位置中的 SMB 共享目录。','请选择 Windows 网络位置中的 SMB 共享目录，例如 \\\\NAS\\Data。',
 '所选位置不是可识别的 SMB 共享。','请选择完整的 SMB 目录路径。','请选择 Windows 上的 SMB 网络目录。',
 '请选择 SMB 共享或映射的网络驱动器。','请选择映射的网络驱动器中的完整目录。','网络驱动器和所选目录不一致，请用 UNC 路径重新选取。',
 '请选择已连接的映射网络驱动器；不允许本地磁盘。','无法解析此网络驱动器。请确认它已连接，或使用 UNC 路径选取。',
 '所选网络目录已重定向。请直接选择实际目录。','Windows 无法确认此位置使用 SMB。此处不支持其他网络协议。',
 '无法确认 SMB 文件仍在选取的目录内。','SMB 文件已移出选取的目录。','不跟随 SMB 链接或重解析点。',
 '无法访问所选共享目录。','请选择普通 SMB 目录。','SMB 路径不存在或不可访问。','SMB 路径不能离开所选目录。',
 'SMB 目录条目超过限制，请选择更小的目录。','无法读取所选 SMB 目录。','每次最多导入 32 个 SMB 文件。',
 '不支持此 SMB 文件类型。','仅支持普通 SMB 数据文件，每批最多 24 MiB。','SMB 导入总量超过 24 MiB。','SMB 文件读取失败。'
]);
function nativeError(message){
 if(message==='The exact picker owner is not in the foreground.')return Error('请在当前主窗口打开 SMB 目录。');
 return Error(knownErrors.has(message)?message:'原生 SMB 操作未完成，请重新选择或刷新目录。');
}
function messageValid(value){return typeof value==='string'&&value.length>0&&Buffer.byteLength(value)<=1024&&!/[\x00-\x1f\x7f-\x9f]/.test(value);}
function selectValue(value){
 if(value===null)return null;
 if(!shape(value,['scope','identity','picked_kind'])||!nonce(value.scope)||!publicIdentity(value.identity)||
    !['mapped_drive','direct_unc'].includes(value.picked_kind))throw genericFailure();
 return {scope:Object.freeze(value.scope.slice()),identity:Object.freeze({...value.identity}),pickedKind:value.picked_kind};
}
function listValue(value,parent){
 if(!Array.isArray(value)||value.length>MAX_LIST)throw genericFailure();
 const seen=new Set(),rows=[];
 for(const row of value){
  if(!shape(row,['path','name','directory','size'])||!part(row.name)||!relative(row.path,false)||
     row.path!==(parent?parent+'/'+row.name:row.name)||typeof row.directory!=='boolean'||!integer(row.size)||
     (row.directory?row.size!==0:!supported(row.name))||seen.has(row.path))throw genericFailure();
  seen.add(row.path);rows.push(Object.freeze({...row}));
 }
 return Object.freeze(rows);
}
function base64Bytes(value){
 if(typeof value!=='string'||value.length%4!==0||value.length>Math.ceil(MAX_BYTES/3)*4||
   /[^A-Za-z0-9+/=]/.test(value))return -1;
 const pad=value.endsWith('==')?2:value.endsWith('=')?1:0,at=value.indexOf('=');
 if(at!==-1&&at!==value.length-pad)return -1;
 if(pad){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',last=alphabet.indexOf(value[value.length-pad-1]);
  if(last<0||(pad===2?last&15:last&3)!==0)return -1;
 }
 return value.length/4*3-pad;
}
function readValue(value,paths){
 if(!Array.isArray(value)||value.length!==paths.length)throw genericFailure();
 let total=0;const rows=[];
 for(let i=0;i<paths.length;i++){
  const row=value[i],bytes=shape(row,['name','base64'])?base64Bytes(row.base64):-1;
  if(bytes<0||row.name!==paths[i]||(total+=bytes)>MAX_BYTES)throw genericFailure();
  rows.push(Object.freeze({name:row.name,base64:row.base64}));
 }
 return Object.freeze(rows);
}
// At most one expected frame and one pending command write. The reader is
// active even while idle, rejecting unsolicited/pipelined frames immediately.
// Allocate a bounded exact reply body only after reading its LE header.
function transport({reader,writer,live}){
 if(!reader?.on||typeof reader.destroy!=='function'||typeof writer?.write!=='function'||typeof writer.destroy!=='function'||typeof live!=='function')throw genericFailure();
 let closed=false,pending=null,writing=null,settle,watchdog=null;const done=new Promise(resolve=>{settle=resolve;});
 const current=()=>{try{return !closed&&live()===true;}catch{return false;}};
 function abort(){
  if(closed)return;closed=true;clearInterval(watchdog);
  if(pending){const row=pending;pending=null;clearTimeout(row.timer);row.reject(genericFailure());}
  if(writing){const row=writing;writing=null;row.reject(genericFailure());}
  try{reader.destroy();}catch{}try{writer.destroy();}catch{}settle();
 }
 function receive(chunk){
  if(!current()||!pending||!Buffer.isBuffer(chunk)||!chunk.length||chunk.length>pending.cap+4)return abort();
  const row=pending;let offset=0;
  if(row.prefixUsed<4){
   const take=Math.min(4-row.prefixUsed,chunk.length);
   chunk.copy(row.prefix,row.prefixUsed,0,take);row.prefixUsed+=take;offset+=take;
   if(row.prefixUsed<4)return;
   const size=row.prefix.readUInt32LE(0);
   if(!size||size>row.cap)return abort();
   row.body=Buffer.allocUnsafe(size);
  }
  const remain=row.body.length-row.used,have=chunk.length-offset;
  if(have>remain)return abort(); // no concatenated frames
  chunk.copy(row.body,row.used,offset);row.used+=have;
  if(row.used!==row.body.length)return;
  try{
   const text=new TextDecoder('utf-8',{fatal:true}).decode(row.body),value=JSON.parse(text);
   if(!canonical(value,text)||!current()||pending!==row)return abort();
   pending=null;clearTimeout(row.timer);row.resolve(value);
  }catch{abort();}
 }
 reader.on('data',receive);reader.on('error',abort);reader.on('end',abort);reader.on('close',abort);
 writer.on('error',abort);writer.on('close',abort);
 if(!closed){watchdog=setInterval(()=>{if(!current())abort();},150);watchdog.unref?.();}
 function expect(cap,timeout){
  if(!current()||pending||!Number.isSafeInteger(cap)||cap<1||cap>REPLY_CAP)throw genericFailure();
  return new Promise((resolve,reject)=>{
   const row={cap,resolve,reject,prefix:Buffer.alloc(4),prefixUsed:0,body:null,used:0,timer:null};pending=row;
   if(timeout!==null)row.timer=setTimeout(()=>{if(pending===row)abort();},timeout);
  });
 }
 function send(value,cap){
  if(!current()||writing)throw genericFailure();
  const body=Buffer.from(JSON.stringify(value),'utf8');
  if(!body.length||body.length>cap||cap>COMMAND_CAP)throw genericFailure();
  const prefix=Buffer.alloc(4);prefix.writeUInt32LE(body.length);
  return new Promise((resolve,reject)=>{
   const row={resolve,reject};writing=row;
   try{writer.write(Buffer.concat([prefix,body]),err=>{
    if(writing!==row)return;
    if(err||!current()){abort();return;}
    writing=null;resolve();
   });}catch{abort();}
  });
 }
 return Object.freeze({expect,send,abort,current,done});
}
async function openOwnerWire({child,parentPid,parentCreated,windowHandle,childCurrent,ownerCurrent}={}){
 if(!pid(parentPid)||!pid(child?.pid)||parentPid===child.pid||!/^(?!0{16}$)[a-f0-9]{16}$/.test(parentCreated||'')||
   !integer(windowHandle)||windowHandle===0||typeof childCurrent!=='function'||typeof ownerCurrent!=='function')throw genericFailure();
 const link=transport({reader:child.stdout,writer:child.stdin,live:()=>childCurrent()===true&&ownerCurrent()===true});
 let sequence=0,grant=null,folder='',files=new Map(),directories=new Set(),commandBusy=false,operationBusy=false;
 function clear(){grant=null;folder='';files=new Map();directories=new Set();}
 const close=()=>{clear();link.abort();};
 link.done.then(clear);
 let hello;
 try{
  hello=await link.expect(HELLO_CAP,5000);
  if(!shape(hello,['nonce','parent_pid','parent_created','helper_pid'])||!nonce(hello.nonce)||
     hello.parent_pid!==parentPid||hello.parent_created!==parentCreated||hello.helper_pid!==child.pid||!link.current())throw genericFailure();
  await link.send({witness:hello,window:windowHandle},HELLO_CAP);
  if(!link.current())throw genericFailure();
 }catch(error){close();throw error;}
 const key=Object.freeze(hello.nonce.slice());
 async function call(command,timeout=15000){
  if(!link.current())throw genericFailure();
  if(commandBusy)throw Error('SMB 正在处理另一项操作。');
  commandBusy=true;
  try{
   if(!integer(sequence)||sequence===Number.MAX_SAFE_INTEGER)throw genericFailure();
   const seq=++sequence;
   const result=link.expect(REPLY_CAP,timeout);result.catch(()=>{});
   // Install response expectation before returning any bytes to the child.
   const reply=await Promise.all([result,link.send({nonce:key,seq,command},COMMAND_CAP)]).then(([value])=>value);
   if((!link.current()&&command.action!=='close')||!shape(reply,['nonce','seq','result'])||!sameNonce(reply.nonce,key)||reply.seq!==seq||
     !(shape(reply.result,['kind','value'])&&reply.result.kind==='ok'||shape(reply.result,['kind','message'])&&reply.result.kind==='error'&&messageValid(reply.result.message)))throw genericFailure();
   return reply.result;
  }catch(error){close();throw error;}finally{commandBusy=false;}
 }
 async function operation(fn){
  if(operationBusy)throw Error('SMB 正在处理另一项操作。');
  operationBusy=true;try{return await fn();}finally{operationBusy=false;}
 }
 function success(outcome){
  if(outcome.kind==='error'){
   if(outcome.message==='No current native SMB folder selection.')close();
   throw nativeError(outcome.message);
  }
  return outcome.value;
 }
 async function pick(){
  // A real modal picker waits for the user's selection/cancel, not a
  // synthetic timeout. A dead owner closes the inherited pipes promptly.
  const outcome=await call({action:'pick'},null);
  const raw=success(outcome);
  try{
   if(!link.current())throw genericFailure();
   const selected=selectValue(raw);
   if(!selected)return null; // OS cancel preserves the existing local grant
   if(grant&&sameNonce(selected.scope,grant.scope))throw genericFailure();
   grant=selected;folder='';files=new Map();directories=new Set();
   return selected.identity; // never return scope/nonce/owner PID
  }catch(error){close();throw error;}
 }
 function selected(){if(!grant||!link.current())throw Error('请先选取 SMB 共享目录。');return grant;}
 async function list(value=''){
  const prior=selected();
  if(!relative(value)||!(value===folder||value===''||folder.startsWith(value+'/')||directories.has(value)))throw Error('请选择当前 SMB 目录中的文件夹。');
  const raw=success(await call({action:'list',scope:prior.scope,relative:value}));
  try{
   if(grant!==prior||!link.current())throw genericFailure();
   const rows=listValue(raw,value);folder=value;
   directories=new Set(rows.filter(row=>row.directory).map(row=>row.path));
   files=new Map(rows.filter(row=>!row.directory).map(row=>[row.path,row.size]));
   return rows;
  }catch(error){close();throw error;}
 }
 async function read(paths){
  const prior=selected();
  if(!Array.isArray(paths)||paths.length<1||paths.length>MAX_FILES||new Set(paths).size!==paths.length||
   !paths.every(p=>relative(p,false)&&supported(p)&&files.has(p))||paths.reduce((n,p)=>n+files.get(p),0)>MAX_BYTES)
   throw Error('请选择当前 SMB 目录的文件，每次最多 32 个、24 MiB。');
  const expected=paths.slice(),raw=success(await call({action:'read',scope:prior.scope,paths:expected}));
  try{
   if(grant!==prior||!link.current())throw genericFailure();return readValue(raw,expected);
  }catch(error){close();throw error;}
 }
 async function revoke(){
  if(!grant)return true;
  const prior=selected();
  try{const raw=success(await call({action:'revoke',scope:prior.scope}));
   if(raw!==null||grant!==prior||!link.current())throw genericFailure();clear();return true;
  }catch(error){close();throw error;}
 }
 async function finish(){
  // Used for ordinary explicit scope close. An active OS chooser or
  // stalled operation is canceled by retiring the exact child pipes.
  if(!link.current()||operationBusy||commandBusy){close();return false;}
  try{const raw=success(await call({action:'close'},500));if(raw!==null)throw genericFailure();return true;}
  catch{return false;}finally{close();}
 }
 return Object.freeze({pick:()=>operation(pick),list:value=>operation(()=>list(value)),read:paths=>operation(()=>read(paths)),revoke:()=>operation(revoke),finish,close,current:link.current,done:link.done});
}
module.exports=Object.freeze({openOwnerWire});
