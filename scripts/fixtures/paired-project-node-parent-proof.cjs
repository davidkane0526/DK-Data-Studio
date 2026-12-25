'use strict';
// Hosted-only mixed Rust helper / exact Electron-source Node parent fixture.
// This script is never a product launcher or user data provider.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawn}=require('node:child_process');
const CAP=2048,ARG='--paired-parent-node-proof';
const root=fs.realpathSync.native(process.env.DKDS_PARENT_HELPER_PROOF_ROOT||'');
const temp=fs.realpathSync.native(process.env.RUNNER_TEMP||'');
const node=fs.realpathSync.native(process.execPath),pinnedNode=fs.realpathSync.native(process.env.DKDS_PARENT_NODE_EXE||'');
const cache=fs.realpathSync.native(path.join(process.env.RUNNER_TOOL_CACHE||'','node'));
const rel=path.relative(cache,node).split(path.sep);
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||
 path.dirname(root)!==temp||!/^dkds-parent-helper-proof-[a-f0-9]{32}$/i.test(path.basename(root))||
 fs.realpathSync.native(__filename)!==path.join(root,'node-fixture.cjs')||node!==pinnedNode||
 rel.length!==3||!/^\d+\.\d+\.\d+$/.test(rel[0])||rel[1]!=='x64'||rel[2].toLowerCase()!=='node.exe')
 throw Error('Exact hosted Node fixture only');
const adapter=path.join(root,'paired-project-parent-channel.js'),bytes=fs.readFileSync(adapter);
const blob=crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
if(blob!=='e72ecb1ef6c1f2fc6b24c084684905147dccd26e')throw Error('Exact reviewed Electron parent adapter differs');
const {openParentChannel}=require(adapter);
const exe=fs.realpathSync.native(path.join(root,'target','release','dkds-tauri-desktop.exe'));
const shape=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===keys.slice().sort().join('|');
const nonceValid=v=>Array.isArray(v)&&v.length===32&&v.every(x=>Number.isInteger(x)&&x>=0&&x<=255)&&v.some(x=>x!==0);
const scope={projectId:'project',tabId:'tab-a',mount:8};
const sameScope=v=>shape(v,['projectId','tabId','mount'])&&v.projectId===scope.projectId&&v.tabId===scope.tabId&&v.mount===scope.mount;
const HEADER={id:'iv',name:'Sampling',classification:'dkts-committed',lifetime:1,revision:2,rowCount:1,omittedColumnCount:0,columns:[{id:'v',name:'Voltage',unit:'V'}]};
const INDEX={projectId:'project',revision:2,total:1,offset:0,nextOffset:null,omittedTableCount:0,legacyTableCount:0,tables:[HEADER]};
const FLOWS={projectId:'project',revision:2,total:1,offset:0,omitted:0,nextOffset:null,rows:[{workflowId:'flow',workflowName:'Test flow',test:{id:'test',name:'Sweep',testType:'dc'}}]};
const ROWS={artifactId:'iv',revision:2,start:0,values:[[-3.5]]};
function readable(stream,end){
 return new Promise((resolve,reject)=>{
  const delay=end-Date.now();
  if(delay<=0||stream.destroyed||stream.readableEnded){reject(Error('fixture pipe closed'));return;}
  let timer;
  const clean=()=>{clearTimeout(timer);stream.off('readable',ready);stream.off('end',fail);stream.off('error',fail);stream.off('close',fail);};
  const ready=()=>{clean();resolve();};
  const fail=()=>{clean();reject(Error('fixture pipe closed'));};
  timer=setTimeout(fail,delay);
  stream.once('readable',ready);stream.once('end',fail);stream.once('error',fail);stream.once('close',fail);
 });
}
async function readExact(stream,n,end){
 const bytes=Buffer.alloc(n);let at=0;
 while(at<n){
  const piece=stream.read(n-at);
  if(piece!==null){
   if(!Buffer.isBuffer(piece)||!piece.length||piece.length>n-at)throw Error('fixture framing error');
   piece.copy(bytes,at);at+=piece.length;
  }else await readable(stream,end);
 }
 return bytes;
}
async function readFrame(stream,ms){
 const end=Date.now()+ms;
 const head=await readExact(stream,4,end),size=head.readUInt32BE(0);
 if(!size||size>CAP)throw Error('fixture frame cap');
 const bytes=await readExact(stream,size,end);
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
async function writeFrame(stream,value){
 const body=Buffer.from(JSON.stringify(value),'utf8');
 if(!body.length||body.length>CAP)throw Error('fixture frame cap');
 const head=Buffer.alloc(4);head.writeUInt32BE(body.length);
 await new Promise((resolve,reject)=>stream.write(Buffer.concat([head,body]),err=>err?reject(err):resolve()));
}
async function main(){
 let child=null,channel=null,finished=false;
 try{
  const input=await readFrame(process.stdin,8000);
  if(!shape(input,['nonce','parent_pid','parent_created','scope','remote_card'])||!nonceValid(input.nonce)||
    input.parent_pid!==process.pid||typeof input.parent_created!=='string'||!/^[a-f0-9]{16}$/.test(input.parent_created)||
    !sameScope(input.scope)||typeof input.remote_card!=='string'||Buffer.byteLength(input.remote_card)>512)
   throw Error('fixed mixed bootstrap rejected');
  child=spawn(exe,[ARG],{stdio:['pipe','pipe','inherit'],windowsHide:true,shell:false});
  const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
  void exited.catch(()=>{});
  child.stdin.on('error',()=>{});
  await writeFrame(child.stdin,input);
  // read(n) consumes exactly the Hello frame, preserving any following
  // Attest bytes in the same readable buffer for openParentChannel.
  const hello=await readFrame(child.stdout,10000);
  if(!shape(hello,['nonce','parent_pid','parent_created','child_pid','card','address'])||
   !nonceValid(hello.nonce)||!Buffer.from(hello.nonce).equals(Buffer.from(input.nonce))||
   hello.parent_pid!==process.pid||hello.parent_created!==input.parent_created||hello.child_pid!==child.pid||
   typeof hello.card!=='string'||Buffer.byteLength(hello.card)>512||
   typeof hello.address!=='string'||!/^127\.0\.0\.1:[1-9]\d{0,4}$/.test(hello.address))
   throw Error('fixed helper hello rejected');
  let active=true,reads=0,attests=0;
  const owner=Object.freeze({
   scope:Object.freeze({...scope}),live:()=>active,attest:async()=>{attests++;return active;},
   readPaired:async op=>{
    if(!active)return {status:403};
    reads++;
    if(op.kind==='index'&&op.cursor.offset===0&&op.cursor.revision===null)return {status:200,payload:INDEX};
    if(op.kind==='workflows'&&op.cursor.offset===0&&op.cursor.revision===null)return {status:200,payload:FLOWS};
    if(op.kind==='rows'&&op.range.artifactId==='iv'&&op.range.lifetime===1&&op.range.revision===2&&op.range.start===0&&op.range.limit===1)
     return {status:200,header:HEADER,payload:ROWS};
    return {status:409};
   }
  });
  channel=openParentChannel({owner,reader:child.stdout,writer:child.stdin,
   childCurrent:()=>child.pid===hello.child_pid&&child.exitCode===null&&child.signalCode===null,
   expiresAt:performance.now()+45000});
  await writeFrame(process.stdout,hello);
  const stop=await readFrame(process.stdin,35000);
  if(!shape(stop,['kind'])||stop.kind!=='close')throw Error('fixed mixed stop rejected');
  active=false;channel.close();await channel.done;
  let exitTimer;
  const status=await Promise.race([exited,new Promise((_,reject)=>{exitTimer=setTimeout(()=>reject(Error('helper did not retire')),10000);})]).finally(()=>clearTimeout(exitTimer));
  if(status.code!==0||status.signal!==null||reads!==3||attests<3)throw Error('mixed owner proof incomplete');
  await writeFrame(process.stdout,{kind:'closed',child_pid:hello.child_pid,reads,attests});
  finished=true;
 }finally{
  channel?.close();
  if(!finished&&child&&child.exitCode===null&&child.signalCode===null)child.kill();
 }
}
main().catch(()=>{console.error('DKDS_NODE_PARENT_FIXTURE_FAILED');process.exitCode=1;});
