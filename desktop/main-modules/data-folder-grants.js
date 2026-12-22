'use strict';
// Folder authority is an owning renderer + native picker grant + snapshot index.
// The renderer never supplies a filesystem path for discovery or reading.
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),crypto=require('node:crypto');
const EXTENSIONS=new Set(['csv','txt','dat','tsv','asc','xy','iv','prn','out','log','json']);
const MAX_FILES=1024,MAX_SCAN=16384,PAGE=32,CHUNK=512*1024,IDLE=600000,MAX_FOLDERS=4,MAX_READS=16;
const validToken=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{32}$/.test(s);
const nonce=()=>crypto.randomBytes(24).toString('base64url');
const canonicalKey=p=>process.platform==='win32'?p.replace(/^\\\\\?\\/,'').toLowerCase():p;
const samePath=(a,b)=>canonicalKey(a)===canonicalKey(b);
const sameStat=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeNs===b.mtimeNs;
const fail=()=>Error('数据文件夹选择或读取会话已失效，请重新选择。');
async function directoryRoot(input){
 if(typeof input!=='string'||!path.isAbsolute(input)||(process.platform==='win32'&&!/^[A-Za-z]:[\\/]/.test(input)))throw Error('请选择本地普通数据文件夹。');
 const resolved=path.resolve(input);
 // Reject intentionally traversing links/junctions rather than following them.
 const parents=[];for(let p=resolved;;p=path.dirname(p)){parents.push(p);if(path.dirname(p)===p)break;}
 for(const p of parents.reverse()){const st=await fsp.lstat(p,{bigint:true});if(!st.isDirectory()||st.isSymbolicLink())throw Error('请选择不含链接的普通数据文件夹。');}
 const real=await fsp.realpath(resolved);
 if(!samePath(real,resolved))throw Error('数据文件夹路径已改变。');
 return real;
}
function supported(name){
 if(typeof name!=='string'||!name||name.length>255||/[\x00-\x1f\x7f\\/]/.test(name)||name.toLowerCase().endsWith('.dkds.json'))return false;
 return EXTENSIONS.has(path.extname(name).slice(1).toLowerCase());
}
function cap(name){return path.extname(name).toLowerCase()==='.json'?32*1024*1024:512*1024*1024;}
class FolderGrants{
 constructor(){this.folders=new Map();this.reads=new Map();}
 async sweep(){
  const now=Date.now();
  for(const [id,row] of this.folders)if(now-row.touched>=IDLE)await this.release(row.owner,id);
  for(const [id,row] of this.reads)if(now-row.touched>=IDLE)await this.close(row.owner,id);
 }
 async accept(owner,chosen){
  await this.sweep();
  const root=await directoryRoot(chosen),entries=[];let skipped=0,scanned=0;
  const dir=await fsp.opendir(root);
  for await(const row of dir){
   if(++scanned>MAX_SCAN)throw Error('文件夹条目过多，请选择较小的文件夹。');
   if(!row.isFile()||row.isSymbolicLink()||!supported(row.name)){skipped++;continue;}
   const full=path.join(root,row.name);let st,real;
   try{st=await fsp.lstat(full,{bigint:true});real=await fsp.realpath(full);}catch{skipped++;continue;}
   if(!st.isFile()||st.isSymbolicLink()||!samePath(real,full)||!samePath(path.dirname(real),root)||st.size>BigInt(cap(row.name))){skipped++;continue;}
   if(entries.length>=MAX_FILES)throw Error('每个数据文件夹最多 1024 个可导入文件，请选择较小的文件夹。');
   entries.push({name:row.name,size:Number(st.size),stat:st,sourceKey:crypto.createHash('sha256').update(canonicalKey(full)).digest('hex')});
  }
  entries.sort((a,b)=>a.name.toLowerCase()<b.name.toLowerCase()?-1:a.name.toLowerCase()>b.name.toLowerCase()?1:a.name<b.name?-1:a.name>b.name?1:0);
  if(!samePath(await directoryRoot(root),root))throw fail();
  if(this.folders.size>=MAX_FOLDERS)throw Error('打开的数据文件夹过多，请移除不再使用的文件夹。');
  const grant=nonce();this.folders.set(grant,{owner,root,entries,touched:Date.now()});return {grant,total:entries.length,skipped};
 }
 folder(owner,grant){
  const row=validToken(grant)&&this.folders.get(grant);
  if(!row||row.owner!==owner)throw fail();row.touched=Date.now();return row;
 }
 async page(owner,{grant,offset,limit}={}){
  await this.sweep();const row=this.folder(owner,grant);
  if(!Number.isSafeInteger(offset)||offset<0||offset>row.entries.length||!Number.isSafeInteger(limit)||limit<1||limit>PAGE)throw Error('无效的文件夹分页。');
  const end=Math.min(offset+limit,row.entries.length);
  return {offset,total:row.entries.length,nextOffset:end<row.entries.length?end:null,
   rows:row.entries.slice(offset,end).map((f,i)=>({index:offset+i,name:f.name,size:f.size,sourceKey:f.sourceKey}))};
 }
 async open(owner,{grant,index}={}){
  await this.sweep();const folder=this.folder(owner,grant);
  if(!Number.isSafeInteger(index)||index<0||index>=folder.entries.length||this.reads.size>=MAX_READS)throw fail();
  const entry=folder.entries[index],file=path.join(folder.root,entry.name);
  if(!samePath(await directoryRoot(folder.root),folder.root)||!samePath(path.dirname(file),folder.root))throw fail();
  const before=await fsp.lstat(file,{bigint:true});
  if(!before.isFile()||before.isSymbolicLink()||!sameStat(before,entry.stat))throw Error('所选数据文件已改变，请重新选择后再导入。');
  const handle=await fsp.open(file,'r');
  try{
   const actual=await handle.stat({bigint:true}),after=await fsp.lstat(file,{bigint:true}),real=await fsp.realpath(file);
   if(!actual.isFile()||!sameStat(actual,entry.stat)||!sameStat(actual,after)||after.isSymbolicLink()||!samePath(real,file)||!samePath(path.dirname(real),folder.root))throw fail();
   if(this.folders.get(grant)!==folder||this.reads.size>=MAX_READS)throw fail();
   const token=nonce();this.reads.set(token,{owner,grant,handle,stat:actual,size:entry.size,touched:Date.now()});
   return {token,name:entry.name,size:entry.size,maxChunkBytes:CHUNK};
  }catch(e){await handle.close().catch(()=>{});throw e;}
 }
 async read(owner,{token,offset,length}={}){
  await this.sweep();const row=validToken(token)&&this.reads.get(token);
  if(!row||row.owner!==owner)throw fail();
  this.folder(owner,row.grant);row.touched=Date.now();
  if(!Number.isSafeInteger(offset)||offset<0||offset>row.size||!Number.isSafeInteger(length)||length<1||length>CHUNK)throw Error('无效的读取范围。');
  if(!sameStat(await row.handle.stat({bigint:true}),row.stat))throw fail();
  const buffer=Buffer.alloc(Math.min(length,row.size-offset));let n=0;
  while(n<buffer.length){const {bytesRead}=await row.handle.read(buffer,n,buffer.length-n,offset+n);if(!bytesRead)throw fail();n+=bytesRead;}
  if(!sameStat(await row.handle.stat({bigint:true}),row.stat)||this.reads.get(token)!==row||!this.folders.has(row.grant))throw fail();
  return {token,offset,nextOffset:offset+n,size:row.size,bytesRead:n,eof:offset+n===row.size,base64:buffer.toString('base64')};
 }
 async close(owner,token){
  const row=this.reads.get(token);if(!row||row.owner!==owner)return false;
  this.reads.delete(token);await row.handle.close().catch(()=>{});return true;
 }
 async release(owner,grant){
  const row=this.folders.get(grant);if(!row||row.owner!==owner)return false;
  this.folders.delete(grant);await Promise.allSettled([...this.reads].filter(([,r])=>r.grant===grant).map(([id])=>this.close(owner,id)));return true;
 }
 async releaseOwner(owner){await Promise.allSettled([...this.folders].filter(([,r])=>r.owner===owner).map(([id])=>this.release(owner,id)));}
}
function installFolderIpc({ipcMain,dialog,mainWindow}){
 const grants=new FolderGrants();let busy=false;const attached=new WeakSet();
 const owned=event=>{
  const main=mainWindow();
  if(!main||main.isDestroyed()||event.sender!==main.webContents||event.senderFrame!==event.sender.mainFrame)throw Error('数据文件夹只能由 DKDS 主窗口选择。');
  if(!attached.has(event.sender)){attached.add(event.sender);const id=event.sender.id;event.sender.once('destroyed',()=>void grants.releaseOwner(id));}
  return main;
 };
 ipcMain.handle('files:pickDataFolder',async event=>{
  const main=owned(event);if(busy)throw Error('文件夹选择窗口已经打开。');busy=true;
  try{const picked=await dialog.showOpenDialog(main,{title:'选择本地数据文件夹',properties:['openDirectory']});
   if(picked.canceled||picked.filePaths.length!==1)return null;
   owned(event);const row=await grants.accept(event.sender.id,picked.filePaths[0]);
   try{owned(event);}catch(e){await grants.release(event.sender.id,row.grant);throw e;}return row;
  }finally{busy=false;}
 });
 for(const [name,fn] of [
  ['folderPage',(owner,p)=>grants.page(owner,p)],['folderReadOpen',(owner,p)=>grants.open(owner,p)],['folderReadChunk',(owner,p)=>grants.read(owner,p)],
  ['folderReadClose',(owner,p)=>grants.close(owner,p?.token)],['releaseDataFolder',(owner,p)=>grants.release(owner,p?.grant)]])
  ipcMain.handle('files:'+name,(event,payload)=>{owned(event);return fn(event.sender.id,payload||{});});
 return grants;
}
module.exports={FolderGrants,installFolderIpc};
