'use strict';
// Exact packaged Electron main process launcher for the independent SMB
// folder selector. Same fixed product family and existing publisher pin,
// separate binary, protocol and lifecycle. No caller paths, process IDs,
// argv, credentials or command execution.
const path=require('node:path'),crypto=require('node:crypto'),{spawn,execFile}=require('node:child_process');
const {forProfile}=require('./paired-native-product');
const {verifyPinnedSignature}=require('./paired-native-signature');
const {openOwnerWire}=require('./smb-picker-owner-wire');
const {create:createOwnerClient}=require('./smb-picker-owner-client');
const PRODUCT=forProfile(require('../../src/core/host/product-profile'));
const HELPER='dkds-smb-picker-host.exe',MAX_BINARY=512*1024*1024;
const failure=()=>Error('本机 SMB 目录选择器暂不可用。');
function create({app}={}){
 if(!app)throw failure();
 // Physical app.asar/path identity uses original-fs, not Electron's
 // virtual archive filesystem. This module is installed in main only.
 const fs=require('original-fs');
 const canonical=value=>fs.realpathSync.native(value);
 function ordinary(file,dir=false){const row=fs.lstatSync(file);return !row.isSymbolicLink()&&(dir?row.isDirectory():row.isFile());}
 function exactPackage(){
  try{
   if(process.platform!=='win32'||!app.isPackaged||!PRODUCT||app.getName()!==PRODUCT.name)return null;
   const rawResources=process.resourcesPath,rawExe=process.execPath;
   if(!path.isAbsolute(rawResources)||!path.isAbsolute(rawExe)||!ordinary(rawResources,true)||!ordinary(rawExe))return null;
   const resources=canonical(rawResources),exe=canonical(rawExe);
   if(path.dirname(resources)!==path.dirname(exe)||path.basename(resources)!=='resources'||path.basename(exe)!==PRODUCT.parentExe)return null;
   const native=path.join(resources,'dkds-native'),helper=path.join(native,HELPER),asar=path.join(resources,'app.asar');
   if(!ordinary(native,true)||!ordinary(helper)||!ordinary(asar)||canonical(native)!==native||canonical(helper)!==helper||
     canonical(asar)!==asar||canonical(app.getAppPath())!==asar)return null;
   const info=fs.statSync(helper);if(info.size<=0||info.size>MAX_BINARY)return null;
   return Object.freeze({helper,exe,asar});
  }catch{return null;}
 }
 const samePackage=(a,b)=>!!a&&!!b&&a.helper===b.helper&&a.exe===b.exe&&a.asar===b.asar;
 async function digest(file){
  const before=await fs.promises.lstat(file,{bigint:true});
  if(!before.isFile()||before.isSymbolicLink()||before.size<=0n||before.size>BigInt(MAX_BINARY)||canonical(file)!==file)throw failure();
  const handle=await fs.promises.open(file,'r');
  const same=(a,b)=>a.isFile()&&b.isFile()&&a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeNs===b.mtimeNs;
  try{
   const info=await handle.stat({bigint:true});if(!same(before,info))throw failure();
   const hash=crypto.createHash('sha256'),bytes=Buffer.allocUnsafe(65536);let total=0;
   for(;;){const {bytesRead}=await handle.read(bytes,0,bytes.length,null);if(!bytesRead)break;total+=bytesRead;if(BigInt(total)>info.size)throw failure();hash.update(bytes.subarray(0,bytesRead));}
   const after=await handle.stat({bigint:true}),entry=await fs.promises.lstat(file,{bigint:true});
   if(BigInt(total)!==info.size||!same(info,after)||!same(after,entry)||entry.isSymbolicLink()||canonical(file)!==file)throw failure();
   return hash.digest('hex');
  }finally{await handle.close();}
 }
 function fixedPowerShell(script,values){
  return new Promise((resolve,reject)=>{
   const root=process.env.SystemRoot,ps=typeof root==='string'&&path.isAbsolute(root)?path.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe'):null;
   if(!ps||!fs.existsSync(ps)){reject(failure());return;}
   // Both scripts are fixed below. Only actual local parent/direct-child
   // PIDs from this process are passed as native environment values.
   execFile(ps,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
    {encoding:'utf8',timeout:8000,maxBuffer:4096,windowsHide:true,env:{...process.env,...values}},(err,stdout)=>{
     if(err){reject(failure());return;}resolve(String(stdout).trim());
    });
  });
 }
 async function parentCreated(){
  const value=await fixedPowerShell('([Diagnostics.Process]::GetProcessById([int]$env:DKDS_SMB_PICKER_PARENT_PID).StartTime.ToUniversalTime()).ToFileTimeUtc().ToString("x16")',{DKDS_SMB_PICKER_PARENT_PID:String(process.pid)});
  if(!/^[a-f0-9]{16}$/.test(value))throw failure();return value;
 }
 async function actualChildPath(child){
  if(!Number.isInteger(child?.pid)||child.pid<=0)throw failure();
  const value=await fixedPowerShell('[Console]::Out.Write([Diagnostics.Process]::GetProcessById([int]$env:DKDS_SMB_PICKER_CHILD_PID).MainModule.FileName)',{DKDS_SMB_PICKER_CHILD_PID:String(child.pid)});
  return canonical(value);
 }
 function handleFor(owner){
  const win=owner.window;
  if(!owner.live()||!win||win.isDestroyed()||!win.isVisible()||typeof win.getNativeWindowHandle!=='function')throw failure();
  const handle=win.getNativeWindowHandle();
  if(!Buffer.isBuffer(handle)||![4,8].includes(handle.length))throw failure();
  const value=handle.length===8?handle.readBigUInt64LE():BigInt(handle.readUInt32LE());
  if(value<=0n||value>BigInt(Number.MAX_SAFE_INTEGER))throw failure();return Number(value);
 }
 async function launch(owner,{fresh,attach}){
  const source=exactPackage();if(!source||!fresh())throw failure();
  const handle=handleFor(owner);
  const [before,created]=await Promise.all([digest(source.helper),parentCreated()]);
  await verifyPinnedSignature(source.helper);
  if(!fresh()||!samePackage(source,exactPackage())||handleFor(owner)!==handle)throw failure();
  // Spawn exactly this verified binary. Attach our direct child before the
  // first await so an updater/quit can never miss the held package lock.
  const child=spawn(source.helper,['--dkds-smb-picker-owner-v1'],{stdio:['pipe','pipe','pipe'],cwd:path.dirname(source.helper),windowsHide:true,shell:false,detached:false});
  child.stderr?.resume();child.on('error',()=>{});
  let wire=null;
  if(!attach(child,()=>wire?.close())){
   try{child.stdin?.end();}catch{}try{if(child.exitCode===null&&child.signalCode===null)child.kill();}catch{}
   throw failure();
  }
  const childCurrent=()=>fresh()&&Number.isInteger(child.pid)&&child.pid>0&&child.exitCode===null&&child.signalCode===null&&!child.killed;
  const ownerCurrent=()=>{try{return fresh()&&handleFor(owner)===handle;}catch{return false;}};
  try{
   if(!childCurrent())throw failure();
   const [childPath,after]=await Promise.all([actualChildPath(child),digest(source.helper)]);
   if(childPath!==source.helper||before!==after||!samePackage(source,exactPackage())||!childCurrent()||!ownerCurrent())throw failure();
   // Exact signed native owner independently attests parent executable,
   // archive bytes, creation, both pipe peers and the actual HWND.
   wire=await openOwnerWire({child,parentPid:process.pid,parentCreated:created,windowHandle:handle,childCurrent,ownerCurrent});
   if(!childCurrent()||!ownerCurrent()||!wire.current())throw failure();
   return wire;
  }catch(error){wire?.close();throw error;}
 }
 return createOwnerClient({supported:()=>!!exactPackage(),launch});
}
module.exports=Object.freeze({create});
