(()=>{
 'use strict';
 const bridge=window.electronAPI?.jsDraft;
 if(typeof bridge?.choose!=='function'||typeof bridge?.export!=='function')return;
 const chooseId='pluginManagerAuthorJsBtn',exportId='pluginManagerExportJsBtn';
 const by=id=>document.getElementById(id);
 const visible=()=>{const page=by('pluginManagerPage');return !!page&&!page.classList.contains('hidden');};
 const trusted=(event,id)=>event?.isTrusted===true&&event.type==='click'&&event.currentTarget===by(id)&&
  window.navigator.userActivation?.isActive===true&&visible();
 let token=null,busy=false,host=null;
 const status=text=>host?.setStatus?.(String(text).slice(0,320));
 function refresh(){const save=by(exportId);if(save)save.hidden=!token;}
 async function choose(event){
  if(busy||!trusted(event,chooseId))return;
  token=null;refresh();busy=true;
  try{
   const result=await bridge.choose();
   if(!result||!visible())return;
   if(!/^[0-9a-f]{48}$/.test(result.token||''))throw Error('JS 插件草稿无效。');
   token=result.token;refresh();
   status('SDK 源码检查及原生 ZIP 校验通过。可导出后用“安装插件”审阅安装。');
  }catch(error){status(error?.message||error);}
  finally{busy=false;}
 }
 async function save(event){
  if(busy||!token||!trusted(event,exportId))return;
  const value=token;token=null;refresh();busy=true;
  try{const result=await bridge.export(value);status(result?.name?'已导出 '+result.name:'已取消导出。可重新选择源码。');}
  catch(error){status(error?.message||error);}
  finally{busy=false;}
 }
 window.DKDSElectronJsAuthoringUI=Object.freeze({configure({host:target}={}){
  host=target;const pick=by(chooseId),saveButton=by(exportId);
  if(pick){pick.hidden=false;pick.onclick=event=>void choose(event);}
  if(saveButton)saveButton.onclick=event=>void save(event);
  refresh();
 }});
})();
