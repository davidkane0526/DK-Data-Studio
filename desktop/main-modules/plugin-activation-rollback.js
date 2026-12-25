'use strict';

const {randomUUID,createHash}=require('node:crypto');
const TTL=120000;
const denied=()=>Object.assign(Error('插件恢复必须属于当前主窗口的已确认安装。'),{code:'PLUGIN_ROLLBACK_NOT_APPROVED'});
function sameOwner(a,b){return !!a&&!!b&&a.owner===b.owner&&a.document===b.document;}

function create({identify,lookup,restore,encode,now=Date.now,nonce=randomUUID}){
  const pending=new Map();
  const fingerprint=pkg=>pkg&&{digest:createHash('sha256').update(encode(pkg)).digest('hex'),revision:pkg.installedAt,path:pkg.installedPath};
  const same=(a,b)=>!!a&&!!b&&a.digest===b.digest&&a.revision===b.revision&&a.path===b.path;
  function sweep(){for(const [token,row] of pending)if(now()>=row.until)pending.delete(token);}
  // Only successful immediate external installs can issue a rollback.
  // The old package is host-owned, never supplied by the renderer.
  function attach(event,installed){
    sweep();
    const owner=identify(event),id=installed?.manifest?.id;
    if(!owner||!id||installed.installationKind!=='external'||installed.requiresRestart)return installed;
    const after=fingerprint(lookup(id));
    if(!after||after.digest!==fingerprint(installed)?.digest)throw Error('已安装插件的身份发生变更。');
    for(const [token,row] of pending)if(row.id===id)pending.delete(token);
    const token=nonce();
    pending.set(token,{owner,id,after,previous:installed.previousPackage||null,until:now()+TTL});
    return {...installed,rollbackToken:token};
  }
  function take(event,token){
    sweep();const row=typeof token==='string'?pending.get(token):null;
    if(!row||!sameOwner(row.owner,identify(event)))throw denied();
    pending.delete(token);return row;
  }
  function rollback(event,payload={}){
    const {id,rollbackToken}=payload,row=take(event,rollbackToken);
    if(Object.hasOwn(payload,'package')||id!==row.id||!same(row.after,fingerprint(lookup(id))))throw denied();
    return restore(row.id,row.previous);
  }
  function finish(event,token){
    try{take(event,token);return true;}catch{return false;}
  }
  return Object.freeze({attach,rollback,finish});
}
module.exports=Object.freeze({create,sameOwner});
