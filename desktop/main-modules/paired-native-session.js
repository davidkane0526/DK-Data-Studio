'use strict';
// Exact sealed native helper parent protocol. No launcher, renderer export,
// arbitrary process or URL. Trusted main binder supplies its genuine primary
// window and shared native owner coordinator, never a renderer mount claim.
const crypto=require('node:crypto');
const {PassThrough,Writable}=require('node:stream');
const {openParentChannel}=require('./paired-project-parent-channel');
const COMMAND_CAP=16*1024,PROMPT_CAP=8*1024,CONSENT_CAP=1024,PROJECTION_REQUEST_CAP=2048,PROJECT_CAP=288*1024;
const shape=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===k.slice().sort().join('|');
const nonce=v=>Array.isArray(v)&&v.length===32&&v.every(x=>Number.isInteger(x)&&x>=0&&x<=255)&&v.some(Boolean);
const sameNonce=(a,b)=>nonce(a)&&nonce(b)&&Buffer.from(a).equals(Buffer.from(b));
const hex64=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const safe=n=>Number.isSafeInteger(n)&&n>=0;
const validScope=v=>shape(v,['projectId','tabId','mount'])&&['projectId','tabId'].every(k=>typeof v[k]==='string'&&Buffer.byteLength(v[k])>0&&Buffer.byteLength(v[k])<=160&&!/[\x00-\x1f\x7f-\x9f]/.test(v[k]))&&safe(v.mount)&&v.mount>0;
const sameScope=(a,b)=>validScope(a)&&validScope(b)&&a.projectId===b.projectId&&a.tabId===b.tabId&&a.mount===b.mount;
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
// Reject duplicate object keys before JSON.parse, without rejecting valid
// Rust f64 encodings (e.g. 1.0) in verified typed scientific rows.
function strictJson(raw){
 const text=new TextDecoder('utf-8',{fatal:true}).decode(raw);
 let i=0,items=0;
 const ws=()=>{while(i<text.length&&/[ \t\r\n]/.test(text[i]))i++;};
 function string(){
  if(text[i]!=='"')throw Error('expected string');const start=i++;
  while(i<text.length){
   const ch=text[i++];if(ch==='"')return JSON.parse(text.slice(start,i));
   if(ch==='\\'){if(i>=text.length)throw Error('invalid escape');i++;}
   else if(ch.charCodeAt(0)<32)throw Error('invalid string');
  }
  throw Error('unterminated string');
 }
 function value(depth){
  if(depth>48||++items>200000)throw Error('JSON shape cap');ws();const ch=text[i];
  if(ch==='{'){
   i++;ws();const keys=new Set();if(text[i]==='}'){i++;return;}
   for(;;){ws();const key=string();if(keys.has(key))throw Error('duplicate JSON key');keys.add(key);ws();if(text[i++]!==':')throw Error('expected colon');value(depth+1);ws();const sep=text[i++];if(sep==='}')return;if(sep!==',')throw Error('expected object separator');}
  }
  if(ch==='['){
   i++;ws();if(text[i]===']'){i++;return;}
   for(;;){value(depth+1);ws();const sep=text[i++];if(sep===']')return;if(sep!==',')throw Error('expected array separator');}
  }
  if(ch==='"'){string();return;}
  const start=i;while(i<text.length&&!/[ \t\r\n,\]}]/.test(text[i]))i++;
  const token=text.slice(start,i);if(!/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(token))throw Error('invalid scalar');
  if(!['true','false','null'].includes(token)&&!Number.isFinite(Number(token)))throw Error('nonfinite number');
 }
 value(0);ws();if(i!==text.length)throw Error('trailing JSON');
 return JSON.parse(text);
}
function frameReader(stream){
 const iterator=stream[Symbol.asyncIterator]();let buffer=Buffer.alloc(0);
 async function read(maximum){
  let size=null;
  for(;;){
   if(size===null&&buffer.length>=4){size=buffer.readUInt32LE();if(size===0||size>maximum)throw Error('native frame size');}
   if(size!==null&&buffer.length>=size+4){const frame=buffer.subarray(4,size+4);buffer=buffer.subarray(size+4);return frame;}
   const row=await iterator.next();if(row.done)return null;
   if(!Buffer.isBuffer(row.value)||row.value.length===0||buffer.length+row.value.length>PROJECT_CAP+65536+5)throw Error('native input cap');
   buffer=Buffer.concat([buffer,row.value]);
  }
 }
 return read;
}
function allowed(domain,request){
 if(!request||typeof request!=='object'||Array.isArray(request))return false;
 const a=request.action;
 if(domain==='peer')return ['status','initialize','pair','revoke'].includes(a);
 if(domain==='project')return ['status','share','receive','stop_share','close_view','read_index','read_workflows','select_table','read_rows'].includes(a);
 return false;
}
function validatePrompt(raw,pending,ownerNonce){
 const outer=strictJson(raw);
 if(!shape(outer,['kind','payload','digest'])||outer.kind!=='consent_prompt'||typeof outer.payload!=='string'||Buffer.byteLength(outer.payload)>PROMPT_CAP||!hex64(outer.digest)||sha(Buffer.from(outer.payload))!==outer.digest)throw Error('invalid native consent digest');
 const data=strictJson(Buffer.from(outer.payload));
 if(!shape(data,['owner_nonce','sequence','consent_nonce','scope','prompt'])||!sameNonce(data.owner_nonce,ownerNonce)||data.sequence!==pending.sequence||!nonce(data.consent_nonce))throw Error('invalid native consent owner');
 const s=data.scope,p=data.prompt,r=pending.request;
 const pair=pending.domain==='peer'&&r.action==='pair';
 const sharing=pending.domain==='project'&&r.action==='share';
 const receive=pending.domain==='project'&&r.action==='receive';
 if(!(pair||sharing||receive)||!s||!hex64(s.fingerprint)||!/^dkds-[0-9a-f]{64}$/.test(s.peer)||!safe(s.revision))throw Error('unexpected consent scope');
 if(pair){
  if(!shape(s,['kind','peer','fingerprint','revision','replaces','card_digest'])||s.kind!=='pair'||s.card_digest!==sha(Buffer.from(r.card))||(s.replaces!==null&&!hex64(s.replaces)))throw Error('card scope differs');
 }else{
  const keys=['kind','peer','fingerprint','revision','owner','index','address','port',...(receive?['target']:[])];
  if(!shape(s,keys)||s.kind!==r.action||!sameScope(s.owner,pending.scope)||['peer','fingerprint','revision','index','address','port',...(receive?['target']:[])].some(k=>s[k]!==r[k]))throw Error('project scope differs');
 }
 const title=pair?'确认设备配对':sharing?'配对设备只读查看当前工程':'连接配对设备当前工程';
 const accept=pair?'确定':sharing?'共享':'连接';
 if(!shape(p,['title','accept_label','message','rows'])||p.title!==title||p.accept_label!==accept||typeof p.message!=='string'||Buffer.byteLength(p.message)>2048||!Array.isArray(p.rows))throw Error('invalid native prompt copy');
 const rows=pair?[]:[{label:'共享端',value:(receive?s.target:s.address)+':'+s.port},{label:'配对设备',value:s.peer},{label:'指纹',value:s.fingerprint}];
 if(p.rows.length!==rows.length||p.rows.some((row,i)=>!shape(row,['label','value'])||row.label!==rows[i].label||row.value!==rows[i].value))throw Error('invalid prompt identity rows');
 return {data,digest:outer.digest,options:{title,message:p.message,meta:rows.map(row=>[row.label,row.value]),accept,cancel:'取消'}};
}
async function open({child,childCurrent,ownerCoordinator,confirm,parentCreated}){
 if(!child||!child.stdin||!child.stdout||typeof childCurrent!=='function'||typeof ownerCoordinator?.capture!=='function'||typeof confirm!=='function'||typeof parentCreated!=='string'||!/^[0-9a-f]{16}$/.test(parentCreated))throw Error('exact native owner required');
 let closed=false,owner=null,scope=null,channel=null,projectionReader=null,projectionWriter=null,pending=null,preparing=false,sequence=0,writing=0;
 const read=frameReader(child.stdout);
 function live(){try{return !closed&&childCurrent()===true&&(!owner||owner.live()===true);}catch{return false;}}
 function close(reason='配对工程连接已结束。'){
  if(closed)return;closed=true;channel?.close();projectionReader?.destroy();projectionWriter?.destroy();
  if(pending){const command=pending;pending=null;clearTimeout(command.timer);command.reject(Error(reason));}
  try{child.stdin.end();}catch{}
 }
 child.once('exit',()=>close());child.once('error',()=>close());child.stdin.on('error',()=>close());child.stdout.on('error',()=>close());
 async function write(raw,kind,maximum){
  if(!live()||!Buffer.isBuffer(raw)||raw.length===0||raw.length>maximum||writing>=2){close();return false}
  writing++;
  try{
   const body=kind===null?raw:Buffer.concat([Buffer.from([kind]),raw]);
   const prefix=Buffer.alloc(4);prefix.writeUInt32LE(body.length);
   const frame=Buffer.concat([prefix,body]);
   const ok=await new Promise(resolve=>{let timer=setTimeout(()=>resolve(false),2000);try{child.stdin.write(frame,error=>{clearTimeout(timer);resolve(!error);});}catch{clearTimeout(timer);resolve(false);}});
   if(!ok||!live()){close();return false}return true;
  }finally{writing--;}
 }
 const witness=await Promise.race([read(1024),new Promise(resolve=>setTimeout(()=>resolve(null),5000))]);
 if(!witness){close();throw Error('本机配对助手未就绪。')}
 const hello=strictJson(witness);
 if(!shape(hello,['nonce','parent_pid','parent_created','helper_pid'])||!nonce(hello.nonce)||hello.parent_pid!==process.pid||hello.helper_pid!==child.pid||hello.parent_created!==parentCreated||!live()){close();throw Error('本机配对助手身份无效。')}
 const ownerNonce=Object.freeze(hello.nonce.slice());
 if(!await write(Buffer.from(JSON.stringify(hello)),null,1024))throw Error('本机配对助手身份未确认。');
 function bindProjection(captured){
  if(owner){if(!sameScope(scope,captured.scope)||!owner.live()){close();throw Error('当前工程已变更。')}return}
  owner=captured;scope=Object.freeze({...captured.scope});
  projectionReader=new PassThrough({highWaterMark:PROJECTION_REQUEST_CAP+5});
  projectionWriter=new Writable({highWaterMark:PROJECT_CAP+4,write(chunk,_encoding,done){
   if(!Buffer.isBuffer(chunk)||chunk.length<5||chunk.length!==4+chunk.readUInt32BE(0)||chunk.length-4>PROJECT_CAP){done(Error('invalid projection reply frame'));close();return}
   write(chunk.subarray(4),3,PROJECT_CAP).then(ok=>done(ok?null:Error('native projection write denied')),done);
  }});
  channel=openParentChannel({owner,reader:projectionReader,writer:projectionWriter,childCurrent,expiresAt:performance.now()+2*60*60*1000});
  channel.done.then(()=>close()).catch(()=>close());
 }
 async function showConsent(raw){
  const command=pending;
  if(!command||command.prompted||!live()){close();return}
  command.prompted=true;
  try{
   const plan=validatePrompt(raw,command,ownerNonce);
   if(command.win.isDestroyed()||!command.win.isFocused()||!live()||(owner&&!await owner.attest())){close();return}
   const approved=await confirm(command.win,plan.options);
   if(pending!==command||command.win.isDestroyed()||!live()||(owner&&!await owner.attest())){close();return}
   const answer={kind:'consent_reply',owner_nonce:ownerNonce,sequence:command.sequence,consent_nonce:plan.data.consent_nonce,digest:plan.digest,decision:approved===true?'approve':'cancel'};
   if(!await write(Buffer.from(JSON.stringify(answer)),2,CONSENT_CAP))close();
  }catch{close('配对确认已失效。');}
 }
 const done=(async()=>{
  try{
   while(live()){
    const frame=await read(PROJECT_CAP+1);if(!frame||frame.length<2)break;
    const kind=frame[0],raw=frame.subarray(1);
    if(kind===5&&raw.length<=PROMPT_CAP){
     // Do not await the physical dialog in the pipe receive loop.
     void showConsent(raw);continue;
    }
    if(kind===6&&raw.length<=PROJECTION_REQUEST_CAP){
     if(!channel?.isOpen()||!projectionReader||projectionReader.writableLength!==0)break;
     const prefix=Buffer.alloc(4);prefix.writeUInt32BE(raw.length);
     if(!projectionReader.write(Buffer.concat([prefix,raw])))break;
     continue;
    }
    if(kind!==4||raw.length>PROJECT_CAP||!pending)break;
    const reply=strictJson(raw);
    if(!shape(reply,['nonce','sequence','result'])||!sameNonce(reply.nonce,ownerNonce)||reply.sequence!==pending.sequence)break;
    const command=pending,result=reply.result;pending=null;clearTimeout(command.timer);
    if(shape(result,['kind','value'])&&result.kind==='ok')command.resolve(result.value);
    else if(shape(result,['kind','message'])&&result.kind==='error'&&typeof result.message==='string'&&result.message.length<=512)command.reject(Error(result.message));
    else{command.reject(Error('配对助手返回无效。'));break;}
   }
  }catch{}
  finally{close();}
 })();
 async function request(win,domain,request){
  if(!live()||!win||win.isDestroyed()||!allowed(domain,request))throw Error('配对工程操作不可用。');
  if(pending||preparing)throw Error('正在处理配对工程操作。');
  preparing=true;
  try{
   const needsScope=domain==='project'&&['share','receive'].includes(request.action);
   if(needsScope){
    const captured=await ownerCoordinator.capture(win);
    if(!captured||!validScope(captured.scope)||!captured.live()||!await captured.attest()||!live())throw Error('当前工程不可用。');
    bindProjection(captured);
   }
   if(pending||!live())throw Error('正在处理配对工程操作。');
   if(!Number.isSafeInteger(sequence+1))throw Error('配对助手请求已结束。');
   const number=sequence+1;
   const frame={nonce:ownerNonce,sequence:number,command:{domain,request},...(needsScope?{ownerScope:scope}:{})};
   const raw=Buffer.from(JSON.stringify(frame));
   if(raw.length>COMMAND_CAP)throw Error('配对请求过长。');
   sequence=number;
   const answer=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{close('配对操作超时。');},needsScope||(domain==='peer'&&request.action==='pair')?130000:15000);
    pending={sequence:number,domain,request,scope:needsScope?scope:null,win,resolve,reject,timer,prompted:false};
   });
   answer.catch(()=>{}); // Session closure may reject before write callback settles.
   if(!await write(raw,1,COMMAND_CAP)){close();return answer}
   return answer;
  }finally{preparing=false;}
 }
 return Object.freeze({request,close,done,current:live});
}
module.exports=Object.freeze({open,strictJson});
