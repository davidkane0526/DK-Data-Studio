'use strict';
// Independent native verification of the existing official DKTS recovery feed.
// Minisign Ed25519 hashed format: https://jedisct1.github.io/minisign/#signature-format
// Legacy signatures are deliberately rejected, matching Tauri.
const crypto=require('node:crypto');
const {digest:blake2b}=require('./official-blake2b');
const {TextDecoder}=require('node:util');
const ID='com.dkts.keithley-4200',ACTIVITY='dkts-keithley-4200',API='1.19.0';
const URL='https://davidkane0526.github.io/DK-Test-Studio/plugin-2/';
const INDEX_MAX=16*1024,SIG_MAX=4096,ARCHIVE_MAX=10*1024*1024;
const bad=()=>{throw Error('Invalid official DKTS plugin signature, index or archive.');};
function decode(text,max){
 if(typeof text!=='string'||!text.length||text.length>4*Math.ceil(max/3)||!/^[A-Za-z0-9+/]+={0,2}$/.test(text))bad();
 const bytes=Buffer.from(text,'base64');if(bytes.length>max||bytes.toString('base64')!==text)bad();return bytes;
}
function utf8(bytes){try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{bad();}}
function lines(text,n){
 const rows=utf8(decode(text,SIG_MAX)).replace(/\r\n/g,'\n').split('\n');if(rows.at(-1)==='')rows.pop();
 if(rows.length!==n||rows.some(v=>v.includes('\r')||v.includes('\0')))bad();return rows;
}
function publicKey(encoded){
 const [comment,line]=lines(encoded,2);if(!comment.startsWith('untrusted comment: '))bad();
 const raw=decode(line,42);if(raw.length!==42||raw.subarray(0,2).toString()!=='Ed')bad();
 return {keyId:raw.subarray(2,10),key:crypto.createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw.subarray(10)]),format:'der',type:'spki'})};
}
function verifySignature(raw,signature,key){
 if(!Buffer.isBuffer(raw)||raw.length===0||raw.length>INDEX_MAX)bad();
 const [comment,line,trusted,globalLine]=lines(signature,4);if(!comment.startsWith('untrusted comment: ')||!trusted.startsWith('trusted comment: '))bad();
 const s=decode(line,74),global=decode(globalLine,64);if(s.length!==74||global.length!==64||s.subarray(0,2).toString()!=='ED'||!crypto.timingSafeEqual(s.subarray(2,10),key.keyId))bad();
 const sig=s.subarray(10),digest=blake2b(raw);
 if(!crypto.verify(null,digest,key.key,sig)||!crypto.verify(null,Buffer.concat([sig,Buffer.from(trusted.slice(17),'utf8')]),key.key,global))bad();
}
const version=v=>typeof v==='string'&&/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(v);
const compare=(a,b)=>{if(!version(a)||!version(b))bad();const x=a.split('.').map(Number),y=b.split('.').map(Number);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];};
const fields=['schema','id','version','apiVersion','packageFormat','bytes','sha256','file','url','commit','publishedAt','minimumCoreVersion'];
function parseIndex(raw){
 const text=utf8(raw);let row;try{row=JSON.parse(text);}catch{bad();}
 if(!row||Array.isArray(row)||Object.keys(row).length!==fields.length||!fields.every(k=>Object.hasOwn(row,k)))bad();
 // Strict flat schema, reject duplicate properties even if JSON.parse keeps one.
 const token=/"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
 const whitespace=/[ \t\r\n]*/y;let pos=0;const seen=new Set();
 const ws=()=>{whitespace.lastIndex=pos;pos+=whitespace.exec(text)[0].length;};
 const chr=c=>{ws();if(text[pos++]!==c)bad();};
 const string=()=>{ws();token.lastIndex=pos;const hit=token.exec(text);if(!hit)bad();pos=token.lastIndex;return JSON.parse(hit[0]);};
 chr('{');for(let i=0;i<fields.length;i++){if(i)chr(',');const key=string();if(!fields.includes(key)||seen.has(key))bad();seen.add(key);chr(':');ws();
  if(['packageFormat','bytes'].includes(key)){const m=/^(0|[1-9]\d*)/.exec(text.slice(pos));if(!m)bad();pos+=m[0].length;}else string();}
 chr('}');ws();if(pos!==text.length)bad();
 if(row.schema!=='dkts-plugin-channel-v1'||row.id!==ID||row.apiVersion!==API||row.packageFormat!==2||!version(row.version)||!version(row.minimumCoreVersion)||!Number.isSafeInteger(row.bytes)||row.bytes<1||row.bytes>ARCHIVE_MAX||!/^[a-f0-9]{64}$/.test(row.sha256)||!/^[a-f0-9]{40}$/.test(row.commit)||typeof row.publishedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.publishedAt)||!Number.isFinite(Date.parse(row.publishedAt))||new Date(row.publishedAt).toISOString()!==row.publishedAt||row.file!=='DKTS-4200A-native-v'+row.version+'.dkplugin'||row.url!==URL+row.file)bad();
 if(!raw.equals(Buffer.from(JSON.stringify(row,null,2)+'\n')))bad();
 return Object.freeze(row);
}
function create({encodedPublicKey,expectedKeySha256,coreVersion,baselineVersion,readPackage,compatibleTop}){
 if(!/^[a-f0-9]{64}$/.test(expectedKeySha256)||typeof encodedPublicKey!=='string'||crypto.createHash('sha256').update(encodedPublicKey,'utf8').digest('hex')!==expectedKeySha256||!version(coreVersion)||!version(baselineVersion)||typeof readPackage!=='function'||typeof compatibleTop!=='function')bad();
 const key=publicKey(encodedPublicKey);
 function index(raw,signature){
  verifySignature(raw,signature,key);const row=parseIndex(raw);
  if(compare(row.minimumCoreVersion,coreVersion)>0){const error=Error('此 DKTS 插件需要先更新主程序后才能安装。');error.code='OFFICIAL_DKTS_CORE_UPDATE_REQUIRED';throw error;}return row;
 }
 function validateArchive(bytes,witness,historical){
  if(!Buffer.isBuffer(bytes)||!witness||Object.keys(witness).length!==2||typeof witness.signature!=='string')bad();
  const row=index(decode(witness.index,INDEX_MAX),witness.signature);
  if(!historical&&compare(row.version,baselineVersion)<=0||bytes.length!==row.bytes||crypto.createHash('sha256').update(bytes).digest('hex')!==row.sha256)bad();
  const pkg=readPackage(bytes),m=pkg?.manifest;
  if(m?.id!==ID||m.version!==row.version||m.apiVersion!==API||m.pluginType!=='workbench'||m.workspace?.activity!==ACTIVITY||m.window?.activity!==ACTIVITY||m.systemCritical===true||compatibleTop(pkg)!==true)bad();
  return Object.freeze({id:ID,version:row.version,digest:row.sha256});
 }
 return Object.freeze({index,verifyArchive:(bytes,witness)=>validateArchive(bytes,witness,false),verifyHistoricalArchive:(bytes,witness)=>validateArchive(bytes,witness,true)});
}
module.exports=Object.freeze({verifyMinisign:(raw,signature,encodedPublicKey)=>{verifySignature(raw,signature,publicKey(encodedPublicKey));return true;},create,compare,URL,INDEX_MAX,SIG_MAX,ARCHIVE_MAX});