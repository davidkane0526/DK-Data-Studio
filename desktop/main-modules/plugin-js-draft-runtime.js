'use strict';

// Export-only SDK drafts. The chooser owns the two input paths and the output
// path. Neither renderer-supplied paths nor executable source cross this IPC.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {writePluginPackage,readValidatedPluginPackageBytes}=require('../plugin-package-reader');
const {sameOwner}=require('./plugin-activation-rollback');
const MAX_MANIFEST=32*1024,MAX_SCRIPT=256*1024,MAX_ZIP=512*1024,TTL=5*60*1000;
const SOURCE='core.plugin-manager.js-authoring';
const INVALID='JS 插件草稿无效或已失效，请重新选择源码。';
const scriptName=/^[a-z0-9_-]+[.]js$/;
const tokenName=/^[0-9a-f]{48}$/;
const reservedFields=['tasks','workspace','window','platformPresentation','algorithmProvider','algorithmProvides','pluginDependencies'];
function readSource(file,maximum){
 const fd=fs.openSync(file,'r');
 try{
  const stat=fs.fstatSync(fd);
  if(!stat.isFile()||stat.size<1||stat.size>maximum)throw Error(INVALID);
  const bytes=Buffer.alloc(stat.size);
  let offset=0;
  while(offset<bytes.length){const n=fs.readSync(fd,bytes,offset,bytes.length-offset,offset);if(!n)throw Error(INVALID);offset+=n;}
  if(fs.readSync(fd,Buffer.alloc(1),0,1,offset))throw Error(INVALID);
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 }finally{fs.closeSync(fd);}
}
function checkedDraft(files,builtins){
 if(!Array.isArray(files)||files.length!==2||files.some(file=>typeof file!=='string'||!path.isAbsolute(file)))throw Error(INVALID);
 const manifestPath=files.find(file=>path.basename(file)==='plugin.json');
 const scriptPath=files.find(file=>scriptName.test(path.basename(file)));
 if(!manifestPath||!scriptPath||manifestPath===scriptPath)throw Error(INVALID);
 const manifest=JSON.parse(readSource(manifestPath,MAX_MANIFEST));
 const entry=path.basename(scriptPath);
 if(!manifest||typeof manifest!=='object'||Array.isArray(manifest)||typeof manifest.id!=='string'||!manifest.id.startsWith('generated.')||
    manifest.pluginType!=='extension'||manifest.entry!==entry||builtins.has(manifest.id)||reservedFields.some(key=>Object.hasOwn(manifest,key)))throw Error(INVALID);
 const source=readSource(scriptPath,MAX_SCRIPT);
 // Canonical SDK ZIP first, independent desktop package/source-contract recheck
 // second. This is the exact model used by the normal installer, not eval.
 const bytes=writePluginPackage({schema:1,manifest,files:{[entry]:source}});
 if(!bytes.length||bytes.length>MAX_ZIP)throw Error(INVALID);
 const checked=readValidatedPluginPackageBytes(bytes);
 if(checked.manifest.id!==manifest.id||checked.manifest.entry!==entry||Object.keys(checked.files).length!==1||checked.files[entry]!==source)throw Error(INVALID);
 return {bytes,summary:Object.freeze({id:checked.manifest.id,version:checked.manifest.version,name:checked.manifest.name})};
}
function persistNew(file,bytes){
 const name=path.basename(file);
 if(/[\x00-\x1f\x7f:]/.test(name)||path.extname(name).toLowerCase()!=='.dkplugin')throw Error(INVALID);
 const directory=fs.realpathSync(path.dirname(file)),final=path.join(directory,name);
 // Create+flush the private staging file in the chosen parent and atomically
 // link it as a NEW filename; a pre-existing target is never overwritten.
 const staging=fs.mkdtempSync(path.join(directory,'.dkds-js-draft-')),temp=path.join(staging,'draft');
 try{
  const fd=fs.openSync(temp,'wx');
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  fs.linkSync(temp,final);
 }finally{
  if(fs.existsSync(temp))fs.unlinkSync(temp);
  fs.rmdirSync(staging);
 }
 return name;
}
function createJsDraftRuntime({app,dialog,nativeDialogBroker,nativeSaveRuntime,identify,builtinPluginIds,now=Date.now,nonce=()=>crypto.randomBytes(24).toString('hex')}){
 let active=null,busy=false;
 function current(event){const owner=identify(event);if(!owner)throw Error(INVALID);return owner;}
 function begin(){if(busy)throw Error(INVALID);busy=true;}
 async function choose(event){
  const owner=current(event);begin();active=null;
  try{
   const picked=await nativeDialogBroker.run(event,{kind:'pluginJsDraftSource',source:SOURCE},parent=>{
    if(!parent||parent.webContents!==owner.owner)return null;
    return dialog.showOpenDialog(parent,{title:'选择 plugin.json 和 JavaScript 入口',properties:['openFile','multiSelections'],filters:[{name:'JS 插件草稿',extensions:['json','js']}]});
   },{blockedValue:null});
   if(!picked||picked.canceled)return null;
   if(!sameOwner(owner,current(event)))throw Error(INVALID);
   const candidate=checkedDraft(picked.filePaths,builtinPluginIds());
   if(!sameOwner(owner,current(event)))throw Error(INVALID);
   const token=nonce();if(!tokenName.test(token))throw Error(INVALID);
   active={owner,token,expires:now()+TTL,candidate};
   return {token,summary:candidate.summary};
  }finally{busy=false;}
 }
 async function exportDraft(event,payload){
  const owner=current(event);
  if(!nativeSaveRuntime.authorized(payload,'export')){
   nativeSaveRuntime.blockMissing({source:SOURCE},'export');return null;
  }
  if(!active||active.expires<=now()){active=null;throw Error(INVALID);}
  if(!tokenName.test(payload?.token||'')||active.token!==payload.token||!sameOwner(active.owner,owner))throw Error(INVALID);
  begin();const row=active;active=null;
  try{
   const defaultName=row.candidate.summary.id+'.dkplugin';
   const picked=await nativeDialogBroker.run(event,{kind:'pluginJsDraftExport',source:SOURCE,defaultName},parent=>{
    if(!parent||parent.webContents!==owner.owner)return null;
    return dialog.showSaveDialog(parent,{title:'导出 JS 插件草稿',defaultPath:path.join(app.getPath('downloads'),defaultName),filters:[{name:'DKDS 插件 ZIP',extensions:['dkplugin']}]});
   },{blockedValue:null});
   if(!picked||picked.canceled)return null;
   if(!sameOwner(owner,current(event))||row.expires<=now()||typeof picked.filePath!=='string'||!path.isAbsolute(picked.filePath)||path.extname(picked.filePath).toLowerCase()!=='.dkplugin')throw Error(INVALID);
   // The draft exporter cannot replace an installed package or existing file.
   return {name:persistNew(picked.filePath,row.candidate.bytes)};
  }finally{busy=false;}
 }
 function installIpc(ipcMain){
  ipcMain.handle('plugins:jsDraftChoose',(event,...args)=>{if(args.length)throw Error(INVALID);return choose(event);});
  ipcMain.handle('plugins:jsDraftExport',(event,payload,...args)=>{if(args.length)throw Error(INVALID);return exportDraft(event,payload);});
 }
 return Object.freeze({installIpc});
}
module.exports=Object.freeze({checkedDraft,createJsDraftRuntime});
