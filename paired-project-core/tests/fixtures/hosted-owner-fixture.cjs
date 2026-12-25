'use strict';
// Hosted packaged actual Electron main fixture; only exact disposable
// packaged source, native helper, primary document and physical UI actions.
const {app,BrowserWindow,ipcMain,screen}=require('electron');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),net=require('node:net'),{spawn,execFileSync}=require('node:child_process'),{once}=require('node:events'),{pathToFileURL}=require('node:url');
const root=fs.realpathSync.native(process.env.DKDS_HOSTED_PRODUCT_ROOT||'');
const temp=fs.realpathSync.native(process.env.RUNNER_TEMP||'');
const install=path.dirname(fs.realpathSync.native(process.execPath)),role=path.basename(install);
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||
 path.dirname(root)!==temp||!/^dkds-native-product-proof-[a-f0-9]{32}$/i.test(path.basename(root))||path.dirname(install)!==root||!['server','client'].includes(role)||path.basename(process.execPath)!=='DK Data Studio.exe'||!app.isPackaged)throw Error('Exact hosted packaged fixture only');
const appRoot=app.getAppPath(),entry=path.join(appRoot,'src','index.html'),helper=path.join(process.resourcesPath,'dkds-native','dkds-paired-project-host.exe');
const digest=crypto.createHash('sha256').update(fs.readFileSync(helper)).digest('hex');
if(digest!==process.env.DKDS_HOSTED_PRODUCT_HELPER_SHA256)throw Error('Exact hosted helper bytes differ');
app.setPath('userData',path.join(root,role+'-user-data'));
const {create,sameEntry}=require(path.join(appRoot,'desktop','main-modules','lan-project-owner.js'));
const {createConfirmWindow}=require(path.join(appRoot,'desktop','main-modules','confirm-window.js'));
const {open}=require(path.join(appRoot,'desktop','main-modules','paired-native-session.js'));
const {create:lifeCreate}=require(path.join(appRoot,'desktop','main-modules','paired-helper-lifecycle.js'));
const cap=512*1024,wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,ms=10000){const end=Date.now()+ms;while(Date.now()<end){try{const found=await fn();if(found)return found;}catch{}await wait(60);}throw Error(label);}
const {Pipe,constants}=process.binding('pipe_wrap');
function adopt(fd,readable,writable){const handle=new Pipe(constants.SOCKET),status=handle.open(fd);if(status!==0){handle.close();throw Error('fixed fixture pipe denied')}return new net.Socket({handle,readable,writable,manualStart:true});}
const input=adopt(3,true,false),output=adopt(4,false,true);
const iterator=input[Symbol.asyncIterator]();let buffer=Buffer.alloc(0);
async function readFrame(){
 for(;;){
  if(buffer.length>=4){const n=buffer.readUInt32BE();if(!n||n>cap)throw Error('control cap');if(buffer.length>=4+n){const row=JSON.parse(buffer.subarray(4,4+n).toString('utf8'));buffer=buffer.subarray(4+n);return row;}}
  const row=await iterator.next();if(row.done)throw Error('controller closed');if(!Buffer.isBuffer(row.value)||buffer.length+row.value.length>cap+65536)throw Error('control cap');buffer=Buffer.concat([buffer,row.value]);
 }
}
async function send(value){const b=Buffer.from(JSON.stringify(value));if(b.length>cap)throw Error('control cap');const h=Buffer.alloc(4);h.writeUInt32BE(b.length);await new Promise((resolve,reject)=>output.write(Buffer.concat([h,b]),e=>e?reject(e):resolve()));}
async function target(win,id,kind){
 if(win.isDestroyed()||!win.isVisible())throw Error('exact visible target required');
 win.focus();const rect=await until(()=>win.webContents.executeJavaScript(`(()=>{const b=document.getElementById(${JSON.stringify(id)});if(!b||b.disabled)return null;const r=b.getBoundingClientRect();return r.width>0&&r.height>0?{x:r.x+r.width/2,y:r.y+r.height/2}:null;})()`),'Actual target rect unavailable');
 const bounds=win.getContentBounds(),pt=screen.dipToScreenPoint({x:Math.round(bounds.x+rect.x),y:Math.round(bounds.y+rect.y)}),hwnd=win.getNativeWindowHandle();
 if(hwnd.length!==8)throw Error('Expected x64 HWND');
 await send({kind:'target',target:kind,hwnd:hwnd.readBigUInt64LE().toString(16).padStart(16,'0'),x:pt.x,y:pt.y});
}
let native,session,owned,helperProcess,current=null,modalCount=0,calls=0;
async function main(){
 await app.whenReady();
 native=new BrowserWindow({title:'DKDS packaged '+role+' current project proof',width:620,height:400,show:false,webPreferences:{preload:path.join(appRoot,'desktop','preload.js'),sandbox:false,contextIsolation:true,nodeIntegration:false}});
 await native.loadFile(entry,{query:{role}});native.show();native.focus();
 await until(()=>native.webContents.executeJavaScript("document.getElementById('status')?.textContent==='Disposable owner ready'"),'Actual renderer readiness');
 const owner=create({primary:()=>native,accept:()=>{},entry}),frameworkConfirm=createConfirmWindow({BrowserWindow,appRoot}),wc=native.webContents;
 await until(()=>owner.fromEvent({sender:wc,senderFrame:wc.mainFrame})===native,'Exact current primary frame');
 const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const parentCreated=execFileSync(ps,['-NoProfile','-NonInteractive','-Command','([Diagnostics.Process]::GetProcessById([int]$env:DKDS_FIXTURE_OWNER_PID).StartTime.ToUniversalTime()).ToFileTimeUtc().ToString("x16")'],{encoding:'utf8',windowsHide:true,timeout:2000,env:{...process.env,DKDS_FIXTURE_OWNER_PID:String(process.pid)}}).trim();
 helperProcess=spawn(helper,[],{stdio:['pipe','pipe','pipe'],windowsHide:true});helperProcess.stderr.resume();
 const childCurrent=()=>helperProcess.exitCode===null&&helperProcess.signalCode===null&&!helperProcess.killed;
 const confirm=async(win,options)=>{
   if(!current||!['approve','cancel'].includes(current.decision))throw Error('Unexpected repeat native consent');
   const expected=current.decision;modalCount++;
   const decision=frameworkConfirm(win,options);
   const dialog=await until(async()=>{
     const w=BrowserWindow.getAllWindows().find(x=>x!==native&&!x.isDestroyed()&&x.getParentWindow()===native&&x.isVisible()&&x.webContents.mainFrame&&sameEntry(pathToFileURL(path.join(appRoot,'src','confirm-window','index.html')),new URL(x.webContents.mainFrame.url)));
     if(!w)return null;
     return await w.webContents.executeJavaScript(`document.getElementById('confirmTitle')?.textContent===${JSON.stringify(options.title)}&&document.getElementById('confirmAccept')?.textContent===${JSON.stringify(options.accept)}`)?w:null;
   },'Actual framework modal not ready');
   await wait(500);await target(dialog,expected==='approve'?'confirmAccept':'confirmCancel','modal-'+expected);
   return decision;
 };
 session=await open({child:helperProcess,childCurrent,ownerCoordinator:owner,confirm,parentCreated});
 owned=lifeCreate({graceMs:1200,killMs:1200});assert.equal(owned.attach(helperProcess,()=>session.close()),true);
 ipcMain.handle('lanweb:sharePublicProjectTables',async event=>{
   if(owner.fromEvent(event)!==native)throw Error('Exact native primary required');
   calls++;
   if(!current||current.running)throw Error('No trusted fixture operation');
   current.running=true;
   try{const value=await session.request(native,current.domain,current.request);current.resolve({ok:true,value});}
   catch{current.resolve({ok:false});}
 });
 // A programmatic page call/click must not reach the actual native binder.
 await wc.executeJavaScript("window.electronAPI.lanWebSharePublicTables().catch(()=>{});document.getElementById('lanWebSharePublicTablesBtn').click();");
 await wait(150);assert.equal(calls,0);
 await send({kind:'ready',role,count:await wc.executeJavaScript('window.scenario.count()')});
 for(;;){
   const request=await readFrame();
   if(request.kind==='end'){
     const drained=await owned.beginDrain();assert.equal(drained.drained,true);
     await send({kind:'ended',role});app.exit(0);return;
   }
   if(request.kind==='scenario'){
     if(!['append','rename','change','count'].includes(request.action))throw Error('unknown scenario');
     const value=await wc.executeJavaScript('window.scenario.'+request.action+'()');
     await send({kind:'scenario-result',value:value??null});continue;
   }
   if(request.kind!=='request'||!['peer','project'].includes(request.domain)||!request.request||!['approve','cancel','none'].includes(request.decision))throw Error('fixed fixture command');
   let result;const before=modalCount;
   if(request.gesture){
     if(current)throw Error('parallel fixture command');
     let resolve;const answer=new Promise(r=>{resolve=r;});current={...request,resolve,running:false};
     await target(native,'lanWebSharePublicTablesBtn','main-action');
     result=await Promise.race([answer,new Promise(r=>setTimeout(()=>r({ok:false}),30000))]);
     current=null;
   }else{
     current={...request};try{result={ok:true,value:await session.request(native,request.domain,request.request)}}catch{result={ok:false}}current=null;
   }
   await send({kind:'result',...result,modals:modalCount-before});
 }
}
main().catch(async error=>{console.error('Hosted native product fixture failed:',String(error?.message||error));try{session?.close();await owned?.beginDrain();}catch{}app.exit(1)});
