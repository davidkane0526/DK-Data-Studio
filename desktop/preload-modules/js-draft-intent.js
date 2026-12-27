'use strict';
// Capture only exact trusted clicks on the visible Core Plugin Manager.
function createJsDraftBridge({ipcRenderer,document,eligible,authorizeSave,now=Date.now}={}){
 if(eligible!==true||typeof document?.addEventListener!=='function'||typeof authorizeSave!=='function')return Object.freeze({});
 const chooseId='pluginManagerAuthorJsBtn',exportId='pluginManagerExportJsBtn';
 let intent=null;
 document.addEventListener('click',event=>{
  if(event.isTrusted!==true)return;
  intent=null;
  const button=event.target?.closest?.('button'),id=button?.id,page=document.getElementById('pluginManagerPage');
  if((id===chooseId||id===exportId)&&button===document.getElementById(id)&&
    button.disabled!==true&&!button.hidden&&page?.contains(button)&&!page.classList.contains('hidden'))
   intent={id,expires:now()+1500};
 },true);
 function take(id){const row=intent;intent=null;return row?.id===id&&now()<=row.expires;}
 const invalid=()=>Promise.reject(Error('请直接点击插件管理中的对应操作。'));
 return Object.freeze({jsDraft:Object.freeze({
  choose:(...args)=>args.length||!take(chooseId)?invalid():ipcRenderer.invoke('plugins:jsDraftChoose'),
  export:(token,...rest)=>{
   if(rest.length||typeof token!=='string'||!(/^[0-9a-f]{48}$/).test(token)||!take(exportId))return invalid();
   const payload=authorizeSave({token,source:'core.plugin-manager.js-authoring'});
   return payload?ipcRenderer.invoke('plugins:jsDraftExport',payload):invalid();
  }
 })});
}
module.exports=Object.freeze({createJsDraftBridge});
