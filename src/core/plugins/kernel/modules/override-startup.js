'use strict';

const {active,disabled,overridePackages,externalPackages,overrideLoadErrors,externalLoadErrors,removeDefinition,state}=require('./context');
const {definitionById,isDefinitionEnabled}=require('./bootstrap');
const {activateDefinition}=require('./lifecycle');

function create({loadOverridePackage,loadBundledRow,loadPackagedPlugin}) {
  const packages=new Map(), errors=new Map(), trials=new Set(), rows=new Map(),externalTrials=new Set();
  const loadErrors=id=>externalTrials.has(id)?externalLoadErrors:overrideLoadErrors;
  const loading=new Map(),activating=new Map(),recoveries=new Map(),recoveryFailed=new Set();
  let settleTrial;
  const pulseId=require('../../../../product/native-analysis-policy').signedBundledTool.pluginId;
  let signedPulse=null;

  function once(jobs,id,run){
    if(jobs.has(id))return jobs.get(id);
    const task=Promise.resolve().then(run).finally(()=>jobs.delete(id));
    jobs.set(id,task);
    return task;
  }
  async function scan(){
    const host=window.electronAPI,native=window.DKDSTauriPluginStageHost?.officialDkts;
    signedPulse=window.DKDSTauriPluginStageHost?.signedPulse||null;
    if(signedPulse){
      try{
        const result=await signedPulse.list();
        if(result?.fallback)overrideLoadErrors.push({file:pulseId,error:result.fallback});
        for(const pkg of result?.packages||[])packages.set(pkg.manifest.id,pkg);
        for(const id of result?.trialIds||[])if(id===pulseId&&packages.has(id))trials.add(id);
      }catch(err){
        // A signed authority failure cannot silently select an unverified
        // package or open a differently versioned native child.
        errors.set(pulseId,{error:err.message});overrideLoadErrors.push({file:pulseId,error:err.message});
      }
    }
    if(!native&&(!host?.pluginOverrideList||host.isWebClient))return;
    try{
      const result=native?await native.list():await host.pluginOverrideList();
      if(result?.fallback)overrideLoadErrors.push({file:'<official DKTS update>',error:result.fallback});
      for(const pkg of result?.packages||[])packages.set(String(pkg?.manifest?.id||''),pkg);
      for(const row of result?.errors||[]){
        overrideLoadErrors.push(row);
        if(row?.id)errors.set(String(row.id),row);
      }
      if(native)settleTrial=(_id,action,version)=>native.settle(version,action==='keep');
      else if(host.isNativeClient&&typeof host.pluginSettleMobileOverride==='function')settleTrial=(id,action)=>host.pluginSettleMobileOverride(id,action);
      if(settleTrial)for(const id of result?.trialIds||[])if(packages.has(id)&&!errors.has(id))trials.add(id);
    }catch(err){overrideLoadErrors.push({file:'<override directory>',error:err.message});}
  }

  function settle(id,action,version,pkg=packages.get(id)){
    if(externalTrials.has(id))return window.DKDSTauriPluginStageHost.settleExternalDkts(pkg,action==='keep');
    return id===pulseId&&signedPulse?signedPulse.settle(version,action==='keep'):settleTrial(id,action,version);
  }

  async function restore(id,error){
    const pkg=packages.get(id),version=pkg?.manifest?.version,external=externalTrials.has(id);
    const row=rows.get(id);
    trials.delete(id);
    packages.delete(id);
    removeDefinition(id);
    if(external)externalPackages.delete(id);else overridePackages.delete(id);
    try{
      const result=await settle(id,'restore',version,pkg);
      if(!result?.ok)throw Error('安装记录已改变，请重启后重试。');
      if(result.package){
        packages.set(id,result.package);
        if(external)await loadPackagedPlugin(result.package,'external',window.DKDSTauriPluginStageHost);else await loadOverridePackage(result.package);
      }else if(external)throw Error('没有可恢复的外部插件 ZIP。');else await loadBundledRow(row);
      const definition=definitionById(id);
      if(!definition)throw Error('没有可恢复的插件定义。');
      return {definition,version,error};
    }catch(err){
      // An unconfirmed restore must not fall through to another bundled load
      // during deferred reconciliation in this same renderer.
      const message=`更新 v${version} 启动失败：${error}；自动恢复未完成：${err.message}`;
      errors.set(id,{error:message});
      loadErrors(id).push({file:id,error:message});
      throw Error(message);
    }
  }

  function report(id,{definition,version,error},enabled){
    const recovered=definition.manifest.version;
    const outcome=enabled?`已启用之前的 v${recovered}`:`已恢复 v${recovered}，保持停用`;
    const message=`更新 v${version} 启动失败，${outcome}：${error}`;
    loadErrors(id).push({file:id,error:message});
    state.host?.setStatus?.(message);
  }

  function warnFailedRecovery(id,error){
    recoveryFailed.add(id);
    if(!errors.has(id))loadErrors(id).push({file:id,error:`本地更新启动失败，自动恢复未完成：${error}`});
    state.host?.setStatus?.(`插件 ${id} 更新恢复失败，请检查插件管理器。`);
  }

  async function activateRecovery(id,options){
    const fallback=recoveries.get(id);
    recoveries.delete(id);
    try{
      if(!isDefinitionEnabled(fallback.definition)){report(id,fallback,false);return null;}
      const result=await activateDefinition(fallback.definition,options);
      if(!active.has(id))throw Error(disabled.get(id)||'之前的版本未能启用。');
      if(id===pulseId&&signedPulse&&fallback.definition.packageSource==='override'){
        if(!(await settle(id,'keep',fallback.definition.manifest.version))?.ok)throw Error('Recovered signed Pulse activation not acknowledged.');
      }
      report(id,fallback,true);
      return result;
    }catch(err){
      warnFailedRecovery(id,`v${fallback.version}：${fallback.error}；之前的 v${fallback.definition.manifest.version} 无法启用：${err.message}`);
      return null;
    }
  }

  async function loadOnce(row){
    const id=String(row?.id||'');
    const recordedError=errors.get(id);
    if(recordedError)throw Error(`Installed override failed current-contract validation for ${id}: ${recordedError.error}`);
    const definition=definitionById(id);
    // A trial can restore the bundled row itself. Its definition is already
    // installed and must not run again during deferred/manager reconciliation.
    if(definition&&(rows.has(id)||definition.packageSource==='override'))return true;
    const pkg=packages.get(id);
    if(!pkg)return false;
    if(trials.has(id))rows.set(id,row);
    try{await loadOverridePackage(pkg);}
    catch(err){
      if(!trials.has(id)){
        overrideLoadErrors.push({file:id,error:err.message});
        throw Error(`Installed override failed current-contract load for ${id}: ${err.message}`);
      }
      const recovered=await restore(id,err.message);
      if(isDefinitionEnabled(recovered.definition))recoveries.set(id,recovered);
      else report(id,recovered,false);
    }
    return true;
  }

  function load(row){
    const id=String(row?.id||'');
    if(!trials.has(id)&&!loading.has(id))return loadOnce(row);
    return once(loading,id,()=>loadOnce(row));
  }

  async function activateTrial(definition,options){
    const id=definition.manifest.id;
    let error,result;
    try{result=await activateDefinition(definition,options);}
    catch(err){error=err?.message||String(err);}
    if(active.has(id)){
      trials.delete(id);
      try{
        if(!((await settle(id,'keep',definition.manifest.version))?.ok))throw Error('安装记录已改变。');
      }catch(err){loadErrors(id).push({file:id,error:`无法确认新的本地更新记录：${err.message}`});}
      return result;
    }
    try{
      recoveries.set(id,await restore(id,error||disabled.get(id)||'插件未能启用。'));
      return await activateRecovery(id,options);
    }catch(err){
      warnFailedRecovery(id,err.message);
      return null;
    }
  }
  function activate(definition,options){
    const id=definition.manifest.id;
    if(activating.has(id))return activating.get(id);
    if(recoveryFailed.has(id))return null;
    if(trials.has(id))return once(activating,id,()=>activateTrial(definition,options));
    if(recoveries.has(id))return once(activating,id,()=>activateRecovery(id,options));
    const current=rows.has(id)?definitionById(id):definition;
    return current?activateDefinition(current,options):null;
  }
  async function loadExternal(pkg,native){
    const id=pkg?.manifest?.id,load=()=>loadPackagedPlugin(pkg,'external',native);
    if(!id||!native?.signedExternalTrial?.(pkg))return load();
    // A signed external trial has no bundled fallback: only the prior
    // immutable native-approved revision may be recovered by the host.
    externalTrials.add(id);packages.set(id,pkg);trials.add(id);
    try{return await load();}
    catch(err){
      const recovered=await restore(id,err.message);
      if(isDefinitionEnabled(recovered.definition))recoveries.set(id,recovered);
      else report(id,recovered,false);
      return recovered.definition;
    }
  }
  return Object.freeze({scan,load,activate,loadExternal});
}

module.exports=Object.freeze({create});
