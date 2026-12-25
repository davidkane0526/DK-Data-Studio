'use strict';

const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const TTL=120000,MAX_INPUT=10*1024*1024;
const denied=()=>Object.assign(Error('生成插件必须经过当前主窗口的原生确认。'),{code:'PLUGIN_GENERATED_APPROVAL_REQUIRED'});
const changed=()=>Object.assign(Error('等待确认时插件内容或当前版本已变更。'),{code:'PLUGIN_INSTALL_STATE_CHANGED'});
const sameOwner=(a,b)=>!!a&&!!b&&a.owner===b.owner&&a.document===b.document;
const samePrevious=(a,b)=>a.target===b.target&&a.installationKind===b.installationKind&&
  a.previousVersion===b.previousVersion&&isDeepStrictEqual(a.previousPackage,b.previousPackage);
const text=(v,n=320)=>String(v??'').replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').slice(0,n);

function create({identify,planFor,commit,encode,ask,now=Date.now,nonce=randomUUID}){
  const pending=new Map(),busy=new Set();
  function sweep(){
    for(const [token,row] of pending)if(now()>=row.until)pending.delete(token);
  }
  function inspect(raw){
    const serialized=JSON.stringify(raw||{});
    if(Buffer.byteLength(serialized,'utf8')>MAX_INPUT)throw Error('插件包超过 10 MB 限制。');
    const plan=planFor(raw),digest=createHash('sha256').update(encode(plan.pkg)).digest('hex');
    return {plan,digest};
  }
  async function approve(event,{package:raw,notice}={}){
    sweep();
    const owner=identify(event);if(!owner||busy.has(owner.owner))throw denied();
    // Only a single outstanding native-reviewed package per owner.
    for(const [token,row] of pending)if(row.owner.owner===owner.owner){
      if(sameOwner(row.owner,owner))throw denied();pending.delete(token);
    }
    const {plan,digest}=inspect(raw);
    busy.add(owner.owner);
    try{
      const yes=await ask(event,owner,{manifest:plan.manifest,digest,previousVersion:plan.previousVersion,notice:text(notice)});
      if(yes!==true)return null;
      if(!sameOwner(owner,identify(event)))throw denied();
      const current=inspect(plan.pkg);
      if(current.digest!==digest||!samePrevious(plan,current.plan))throw changed();
      const token=nonce();
      pending.set(token,{owner,plan,digest,until:now()+TTL});
      return {token,packageDigest:digest};
    }finally{busy.delete(owner.owner);}
  }
  function install(event,{token,package:raw,expectedPrevious}={}){
    sweep();
    const row=typeof token==='string'?pending.get(token):null;
    if(!row||!sameOwner(row.owner,identify(event)))throw denied();
    // A review cannot be retried or repurposed, including after a failed write.
    pending.delete(token);
    const current=inspect(raw);
    if(current.digest!==row.digest||!samePrevious(row.plan,current.plan))throw changed();
    return {plan:current.plan,installed:commit(current.plan,{confirmedPlan:row.plan,expectedPrevious,generatedBy:'native-reviewed-generated'})};
  }
  function cancel(event,token){
    sweep();
    const row=typeof token==='string'?pending.get(token):null;
    return !!row&&sameOwner(row.owner,identify(event))&&pending.delete(token);
  }
  return Object.freeze({approve,install,cancel});
}

function wire({ipcMain,identify,planFor,commit,encode,confirm,nativeDialogBroker,installPlanError,exposed}){
  const approval=create({identify,planFor,commit,encode,
    ask:(event,owner,{manifest,digest,previousVersion,notice})=>nativeDialogBroker.run(event,
      {kind:'pluginGeneratedApproval',source:'core.plugin-generated',defaultName:manifest.id},async parent=>{
        if(!parent||parent.webContents!==owner.owner)return false;
        const meta=[['插件',text(manifest.name,120)+' v'+text(manifest.version,64)],['ID',text(manifest.id,120)],
          ...(previousVersion?[['当前版本',text(previousVersion,64)]]:[]),['SHA-256',digest],...(notice?[['更新说明',notice]]:[])];
        return confirm(parent,{tone:'warning',title:'确认安装生成插件',
          message:'该插件包含可执行 JavaScript，可访问工作区。仅安装你信任的代码。',meta,accept:'安装',cancel:'取消'});
      },{blockedValue:false})});
  ipcMain.handle('plugins:approveGeneratedPackage',async(event,payload={})=>{
    try{const result=await approval.approve(event,payload);return result?{ok:true,...result}:{ok:true,canceled:true};}
    catch(err){return {ok:false,error:installPlanError(err,null,'PLUGIN_GENERATED_APPROVAL_FAILED','生成插件确认失败')};}
  });
  ipcMain.handle('plugins:cancelGeneratedPackage',async(event,token)=>approval.cancel(event,token));
  ipcMain.handle('plugins:installGeneratedPackage',async(event,payload={})=>{
    try{const {plan,installed}=approval.install(event,payload);return {ok:true,package:plan.installationKind==='external'?exposed(installed,event):installed,installationKind:plan.installationKind,requiresRestart:plan.requiresRestart};}
    catch(err){return {ok:false,error:installPlanError(err,null,'PLUGIN_GENERATED_INSTALL_FAILED','生成插件安装失败')};}
  });
}
module.exports=Object.freeze({create,wire});
