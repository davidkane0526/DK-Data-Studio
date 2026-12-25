'use strict';
// Staged native package selection is not runtime publication. Active cooperative owners require a verified lease and rollback callback.
function create({inspect,eligible,eligibleCandidate,lock,begin,finish,published,remove,load,restore,changed}){
  const pending=new Map(),running=new Set();
  const notify=id=>{try{changed(id);}catch(error){console.error('[DKDS hot update state notification]',error);}};
  function stage(id,version){
    if(typeof id!=='string'||!id||typeof version!=='string'||!version)throw Error('插件更新身份无效。');
    if(running.has(id))throw Error('插件热更新正在处理。');
    pending.set(id,{pendingVersion:version,hotUpdateState:'pending',requiresRestart:true});
    notify(id);
  }
  const state=id=>pending.get(id)||{};
  async function apply(id){
    const p=pending.get(id);if(!p)return null;
    if(running.has(id))throw Error('插件热更新正在处理。');
    const before=inspect(id);
    const defer=reason=>{pending.set(id,{...p,hotUpdateState:reason,requiresRestart:true});notify(id);return state(id);};
    if(!before||!eligible(before))return defer(before?.active?'deferred-active':'deferred-unsupported');
    const unlock=lock(id);
    if(!unlock)return defer('deferred-active');
    running.add(id);
    let ticket=null,removed=false,keepLock=false,commitAttempted=false,next=null;
    try{
      pending.set(id,{...p,hotUpdateState:'ready',requiresRestart:true});notify(id);
      const trial=await begin({id,version:p.pendingVersion,expectedScriptBase:before.package.scriptBase,expectedPackageGeneration:before.package.packageGeneration});
      ticket=trial?.ticket;
      if(!ticket)throw Error('未获得原生更新凭证。');
      next=trial.package;
      if(next?.manifest?.id!==id||next.manifest.version!==p.pendingVersion||!(eligibleCandidate?.(before,next)??eligible({...before,package:next,manifest:next.manifest})))throw Error('插件更新不符合当前热更新范围。');
      removed=true;await remove(id,before,unlock);
      await load(next,before,unlock);
      const observed=inspect(id);
      if(observed?.package!==next||observed.manifest.version!==p.pendingVersion||!eligible(observed))throw Error('候选插件没有完成注册。');
      commitAttempted=true;
      if(await finish({ticket,keep:true})!==true)throw Error('原生插件版本提交失败。');
      ticket=null;pending.delete(id);notify(id);
      return {hotUpdateState:'applied',requiresRestart:false};
    }catch(error){
      let failure=null;
      try{
        if(commitAttempted){
          const selected=await published(id);
          const matches=pkg=>selected?.manifest?.id===id&&selected.manifest.version===pkg?.manifest?.version&&(pkg.packageGeneration?selected.packageGeneration===pkg.packageGeneration:selected.scriptBase===pkg.scriptBase);
          if(matches(next)){pending.delete(id);notify(id);return {hotUpdateState:'applied',requiresRestart:false};}
          if(!matches(before.package))throw Error('原生版本归属不明确，需重新加载应用文档。');
        }
        if(removed)await remove(id,inspect(id),unlock);
        if(ticket&&await finish({ticket,keep:false})!==true)throw Error('原生版本恢复失败。');
        if(removed){
          if(restore)await restore(before,unlock);else await load(before.package,before,unlock);
          const restored=inspect(id);
          if(restored?.package!==before.package||restored.manifest.version!==before.manifest.version)throw Error('旧版本没有重新注册。');
        }
      }catch(rollbackError){failure=rollbackError;}
      pending.set(id,{...p,hotUpdateState:failure?'rollback-failed':ticket||removed?'rollback':'pending',requiresRestart:true,hotUpdateError:String(failure||error)});
      notify(id);
      if(failure){keepLock=true;throw Error('插件更新回滚失败：'+failure.message);}
      return state(id);
    }finally{if(!keepLock){running.delete(id);unlock();}}
  }
  return Object.freeze({stage,apply,state,isRunning:id=>running.has(id)});
}
module.exports=Object.freeze({create});
