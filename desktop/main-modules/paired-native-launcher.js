'use strict';
// Packaged Electron main only. Fixed resource helper, existing signer pin,
// exact direct child and owner witness, no renderer path/process/command.
// Electron's patched fs treats app.asar itself as a virtual directory.
// Physical package identity must use the built-in original-fs, never
// globally disable ASAR support (the signer script lives inside it).
const fs=require('original-fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const {verifyPinnedSignature}=require('./paired-native-signature');
const {create:lifeCreate}=require('./paired-helper-lifecycle');
const {open:openSession}=require('./paired-native-session');
const {forProfile}=require('./paired-native-product');
const NATIVE_PRODUCT=forProfile(require('../../src/core/host/product-profile'));
const MAX_BINARY=512*1024*1024;
function canonical(file){return fs.realpathSync.native(file);}
function ordinary(file,wantDirectory){
 const info=fs.lstatSync(file);return !info.isSymbolicLink()&&(wantDirectory?info.isDirectory():info.isFile());
}
function exactPackage(app){
 try{
  if(process.platform!=='win32'||!app.isPackaged||!NATIVE_PRODUCT||app.getName()!==NATIVE_PRODUCT.name)return null;
  const rawResources=process.resourcesPath,rawExe=process.execPath;
  if(!path.isAbsolute(rawResources)||!path.isAbsolute(rawExe)||!ordinary(rawResources,true)||!ordinary(rawExe,false))return null;
  const resources=canonical(rawResources),exe=canonical(rawExe),install=path.dirname(exe);
  if(path.basename(exe)!==NATIVE_PRODUCT.parentExe||path.dirname(resources)!==install||path.basename(resources)!=='resources')return null;
  const native=path.join(resources,'dkds-native'),helper=path.join(native,'dkds-paired-project-host.exe'),asar=path.join(resources,'app.asar');
  if(!ordinary(native,true)||!ordinary(helper,false)||!ordinary(asar,false)||canonical(native)!==native||canonical(helper)!==helper||canonical(asar)!==asar||canonical(app.getAppPath())!==asar)return null;
  const stat=fs.statSync(helper);if(stat.size<=0||stat.size>MAX_BINARY)return null;
  return Object.freeze({helper,exe,asar});
 }catch{return null;}
}
function powershell(script,extra={}){
 return new Promise((resolve,reject)=>{
  const root=process.env.SystemRoot;
  if(typeof root!=='string'||!path.isAbsolute(root)){reject(Error('本机系统签名验证不可用。'));return}
  const ps=path.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe');
  if(!fs.existsSync(ps)){reject(Error('本机系统签名验证不可用。'));return}
  execFile(ps,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{encoding:'utf8',timeout:8000,maxBuffer:4096,windowsHide:true,env:{...process.env,...extra}},(error,stdout)=>{
   if(error){reject(Error('本机配对助手身份验证失败。'));return}
   resolve(String(stdout).trim());
  });
 });
}
async function digest(file){
 const before=await fs.promises.stat(file);if(!before.isFile()||before.size<=0||before.size>MAX_BINARY)throw Error('本机配对助手文件无效。');
 const hash=crypto.createHash('sha256');let total=0;
 for await(const chunk of fs.createReadStream(file)){total+=chunk.length;if(total>before.size)throw Error('本机配对助手文件已变更。');hash.update(chunk);}
 const after=await fs.promises.stat(file);
 if(total!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw Error('本机配对助手文件已变更。');
 return hash.digest('hex');
}
async function parentCreated(){
 const value=await powershell('([Diagnostics.Process]::GetProcessById([int]$env:DKDS_PAIRED_PARENT_PID).StartTime.ToUniversalTime()).ToFileTimeUtc().ToString("x16")',{DKDS_PAIRED_PARENT_PID:String(process.pid)});
 if(!/^[0-9a-f]{16}$/.test(value))throw Error('本机配对助手身份验证失败。');return value;
}
async function actualChildPath(child){
 if(!Number.isInteger(child.pid)||child.pid<=0)throw Error('本机配对助手未启动。');
 const result=await powershell('[Console]::Out.Write([Diagnostics.Process]::GetProcessById([int]$env:DKDS_PAIRED_CHILD_PID).MainModule.FileName)',{DKDS_PAIRED_CHILD_PID:String(child.pid)});
 return canonical(result);
}
function create({app,ownerCoordinator,confirm}){
 const lifecycle=lifeCreate();
 let session=null,launching=null,blocked=false,epoch=0;
 const supported=()=>!!exactPackage(app);
 const idle=()=>({supported:supported(),sharing:null,view:null});
 async function launch(){
  if(blocked)throw Error('应用正在退出或更新。');
  if(session?.current())return session;
  if(launching)return launching;
  const token=epoch;
  const fresh=()=>!blocked&&token===epoch;
  const operation=(async()=>{
   const source=exactPackage(app);
   if(!source)throw Error('本机配对助手暂不可用。');
   const before=await digest(source.helper);
   await verifyPinnedSignature(source.helper);
   const created=await parentCreated();
   if(!fresh()||exactPackage(app)?.helper!==source.helper)throw Error('本机配对助手启动已取消。');
   if(!lifecycle.canLaunch()){
    lifecycle.retryDrain();const drained=await lifecycle.beginDrain();
    if(!drained.drained||!fresh()||!lifecycle.finishFailedUpdate(drained.token))throw Error('上一配对助手尚未退出。');
   }
   if(!fresh()||!lifecycle.canLaunch())throw Error('本机配对助手启动已取消。');
   let active=null,child=null;
   try{
    // Attach the direct child synchronously before the first await; update
    // drain can never miss a newly created process/package lock.
    child=spawn(source.helper,['--dkds-paired-project-owner-v1'],{stdio:['pipe','pipe','pipe'],windowsHide:true,shell:false,detached:false});
    child.stderr?.resume();child.on('error',()=>{});
    if(!lifecycle.attach(child,()=>active?.close())){try{child.stdin?.end()}catch{};throw Error('本机配对助手未启动。')}
    const childCurrent=()=>fresh()&&child.exitCode===null&&child.signalCode===null&&!child.killed;
    if(!childCurrent())throw Error('本机配对助手身份验证失败。');
    // Native witness is issued after its own exact parent/app archive hash.
    // Run the independent child image and signed helper byte rechecks in
    // parallel, never echoing witness or enabling a route until both settle.
    const [childPath,after]=await Promise.all([actualChildPath(child),digest(source.helper)]);
    if(childPath!==source.helper||after!==before||!childCurrent())throw Error('本机配对助手身份验证失败。');
    active=await openSession({child,childCurrent,ownerCoordinator,confirm,parentCreated:created});
    if(!fresh()||!active.current()){active.close();throw Error('本机配对助手启动已取消。')}
    session=active;
    active.done.finally(()=>{if(session===active)session=null;}).catch(()=>{});
    return active;
   }catch(error){
    active?.close();
    if(child&&fresh()){
     const drained=await lifecycle.beginDrain();
     if(drained.drained)lifecycle.finishFailedUpdate(drained.token);
    }
    throw error;
   }
  })();
  launching=operation;
  try{return await operation}finally{if(launching===operation)launching=null;}
 }
 async function request(win,domain,request){
  if(blocked)throw Error('应用正在退出或更新。');
  if(domain==='project'&&request?.action==='status'&&!session?.current())return idle();
  if(domain==='project'&&['stop_share','close_view'].includes(request?.action)&&!session?.current())return idle();
  if(domain==='project'&&!['share','receive','status','stop_share','close_view'].includes(request?.action)&&!session?.current())throw Error('尚未打开配对工程视图。');
  return (await launch()).request(win,domain,request);
 }
 async function beginUpdateDrain(){
  blocked=true;epoch++;
  lifecycle.retryDrain();
  return lifecycle.beginDrain();
 }
 function failedUpdate(token){
  if(!lifecycle.finishFailedUpdate(token))return false;
  blocked=false;return true;
 }
 async function stopForQuit(){blocked=true;epoch++;lifecycle.retryDrain();return lifecycle.beginDrain();}
 return Object.freeze({supported,request,beginUpdateDrain,failedUpdate,stopForQuit});
}
module.exports=Object.freeze({create});
