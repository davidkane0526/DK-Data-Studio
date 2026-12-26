'use strict';
// One trusted local Browse click, captured in isolated preload. No native
// picker invocation from an input draft, a background script or an auxiliary
// window. The main process re-attests the actual primary document as well.
function createSmbPickerBridge({ipcRenderer,document,eligible,now=Date.now}={}){
 if(eligible!==true||!document||typeof document.addEventListener!=='function'||typeof ipcRenderer?.invoke!=='function')return Object.freeze({});
 let intent=null;
 document.addEventListener('click',event=>{
  if(event.isTrusted!==true)return;
  intent=null;
  const button=event.target?.closest?.('button');
  if(button?.id==='dksmbNativeBrowse'&&button.disabled!==true)intent={expires:now()+1500};
 },true);
 const invalid=()=>Promise.reject(Error('无效的 SMB 原生目录操作。'));
 const empty=(channel,args)=>args.length?invalid():ipcRenderer.invoke(channel);
 const bounded=value=>typeof value==='string'&&Buffer.byteLength(value,'utf8')<=4096;
 const picker=Object.freeze({
  status:(...args)=>empty('smb:pickerStatus',args),
  pick:(...args)=>{
   const captured=intent;intent=null;
   if(args.length||!captured||now()>captured.expires)return Promise.reject(Error('请直接点击 SMB 浏览按钮。'));
   return ipcRenderer.invoke('smb:pickerPick');
  },
  list:(value,...rest)=>rest.length||!bounded(value)?invalid():ipcRenderer.invoke('smb:pickerList',{relative:value}),
  read:(paths,...rest)=>rest.length||!Array.isArray(paths)||paths.length<1||paths.length>32||!paths.every(bounded)?invalid():ipcRenderer.invoke('smb:pickerRead',{paths:paths.slice()}),
  revoke:(...args)=>empty('smb:pickerRevoke',args),
  close:(...args)=>empty('smb:pickerClose',args)
 });
 return Object.freeze({smbPicker:picker});
}
module.exports=Object.freeze({createSmbPickerBridge});
