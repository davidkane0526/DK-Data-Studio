'use strict';
const {isSignedBundledTool}=require('../../../../product/native-analysis-policy');
const {state,definitions,active,registries,projectSlices,cleanupByPlugin,themeRegistrationCleanups,externalPackages,removeDefinition}=require('./context');
const {definitionById,isDefinitionEnabled}=require('./bootstrap');
const {pluginStateRow,listPluginStates}=require('./lifecycle');
const {eventEmit}=require('./events/history');
const algorithmOwner=require('./algorithm-hot-owner');
const empty=v=>v==null||Array.isArray(v)&&v.length===0;
const basicCore=v=>v==null||Array.isArray(v)&&v.every(x=>x==='runtime'||x==='status');
const onlyTheme=v=>Array.isArray(v)&&v.length===1&&v[0]==='ui.theme';
const simple=m=>!m.window&&!m.defaultSuper&&!m.workspace&&!m.tasks?.length&&!m.algorithmProvides?.length&&!m.algorithmCategories?.length&&!m.algorithmProvider&&!m.dependencies?.length&&!m.pluginDependencies?.length&&!m.systemCritical&&!m.styles?.length&&!m.platformPresentation&&!m.data&&!m.ui&&(!m.scripts?.length||m.scripts.length===1&&m.scripts[0]===m.entry);
const typedTheme=m=>simple(m)&&m.pluginType==='theme'&&onlyTheme(m.requiresCore)&&(empty(m.capabilities)||onlyTheme(m.capabilities));
function create({loadPackagedPlugin,lockPackage}){
  const hotUpdate=require('./hot-update-transaction').create({
    inspect(id){
      const d=definitionById(id),pkg=externalPackages.get(id);
      if(!d||!pkg)return null;
      return {id,definition:d,manifest:d.manifest,package:pkg,active:active.has(id),index:definitions.indexOf(d)};
    },
    eligible(row){
      const {id,definition,manifest}=row;
      if(definition.packageSource!=='external'||definition.manifest.pluginType!==manifest.pluginType||state.superPluginId===id||projectSlices.has(id)
        ||[...registries.values()].some(reg=>[...reg.values()].some(item=>item.pluginId===id)))return false;
      // Keep the existing inactive ordinary-extension scope intact.
      if(!row.active)return manifest.pluginType==='extension'&&!manifest.window&&!manifest.defaultSuper&&!manifest.workspace&&!manifest.tasks?.length&&!manifest.algorithmProvides?.length&&!manifest.dependencies?.length&&!manifest.pluginDependencies?.length&&!manifest.systemCritical&&!isDefinitionEnabled({...definition,manifest})&&!active.has(id)&&!cleanupByPlugin.has(id);
      if(!isDefinitionEnabled({...definition,manifest}))return false;
      const live=active.get(id),cleanups=cleanupByPlugin.get(id)||[];
      if(!live||!Number.isInteger(live.baseCleanupCount)||live.baseCleanupCount>cleanups.length)return false;
      const owned=cleanups.slice(live.baseCleanupCount);
      if(algorithmOwner.requests(manifest))return algorithmOwner.contract(manifest)&&live.algorithmOnly===true&&owned.length===1&&algorithmOwner.registered(manifest);
      if(typedTheme(manifest))return owned.length>0&&owned.every(fn=>themeRegistrationCleanups.has(fn))&&typeof window.DKDSTheme?.beginOwnerRefresh==='function'
        && (!live.instance||Object.keys(live.instance).every(k=>k==='deactivate'&&typeof live.instance[k]==='function'));
      // A loaded inert extension has no owned work, exported effects or lifecycle object.
      return simple(manifest)&&manifest.pluginType==='extension'&&basicCore(manifest.requiresCore)&&empty(manifest.capabilities)&&owned.length===0&&!live.instance;
    },
    eligibleCandidate(before,next){
      return algorithmOwner.requests(before.manifest)?algorithmOwner.compatible(before.package.manifest,next.manifest):null;
    },
    lock(id){
      const d=definitionById(id);
      const release=algorithmOwner.requests(d?.manifest)?algorithmOwner.hold(d.manifest):null;
      if(algorithmOwner.requests(d?.manifest)&&!release)return null;
      const unlock=lockPackage(id);
      if(!unlock){release?.();return null;}
      if(!release)return unlock;
      const both=()=>{release();unlock();};both.activate=unlock.activate;both.deactivate=unlock.deactivate;return both;
    },
    begin:args=>window.DKDSTauriPluginStageHost.hotBegin(args),
    finish:args=>window.DKDSTauriPluginStageHost.hotFinish(args),
    published:async id=>(await window.DKDSTauriPluginStageHost.list())?.packages?.find(pkg=>pkg.manifest?.id===id),
    prepare:before=>before.active&&typedTheme(before.manifest)?window.DKDSTheme.beginOwnerRefresh(before.id):null,
    validate:scope=>scope?.validate(),
    commit:scope=>scope?.commit(),
    abort:scope=>scope?.abort(),
    async remove(id,row,lease){if(active.has(id))await lease.deactivate();removeDefinition(id);externalPackages.delete(id);},
    async load(pkg,before,lease){const d=await loadPackagedPlugin(pkg,'external',window.DKDSTauriPluginStageHost,{hot:true});if(before.active)await lease.activate(d);},
    async restore(before,lease){
      if(!before.active){await loadPackagedPlugin(before.package,'external',window.DKDSTauriPluginStageHost,{hot:true});return;}
      // Retain the old single-script callback, never execute old raw source again.
      definitions.splice(Math.max(0,before.index),0,before.definition);externalPackages.set(before.id,before.package);
      await lease.activate(before.definition);
      if(!active.has(before.id))throw Error('旧插件未恢复。');
    },
    changed:()=>eventEmit('plugin:manager-changed',{plugins:listManagedPluginStates()})
  });
  const dedicatedPending=new Map();
  const dedicatedState=id=>{
    const row=dedicatedPending.get(id);return row?{pendingVersion:row.version,hotUpdateState:row.state,hotUpdateReason:row.reason,...(row.proofDiagnostic?{hotUpdateProofDiagnostic:row.proofDiagnostic}:{})}:{};
  };
  function managedPluginState(def){return {...pluginStateRow(def),...hotUpdate.state(def.manifest.id),...dedicatedState(def.manifest.id)};}
  function listManagedPluginStates(){return listPluginStates().map(row=>({...row,...hotUpdate.state(row.id),...dedicatedState(row.id)}));}
  async function applyDedicated(id){
    const pending=dedicatedPending.get(id),d=definitionById(id);
    if(!pending||!d)return null;
    const host=window.DKDSTauriActivityHost;
    let answer;try{answer=await host.updateDedicatedPlugin(id,{version:pending.version,packageDigest:pending.digest});}
    catch{answer={state:'reconcile-required',reason:'native-receipt-unavailable'};}
    if(answer?.state==='applied'){dedicatedPending.delete(id);eventEmit('plugin:manager-changed',{plugins:listManagedPluginStates()});return {...managedPluginState(definitionById(id)||d),hotUpdateState:'applied'};}
    pending.state=answer?.state||'deferred-unsupported';pending.reason=answer?.reason||'exact-update-unavailable';
    // Only the disposable hosted proof exposes the coordinator's already
    // bounded diagnostic. No user-facing copy, paths, or project values.
    if(isSignedBundledTool(id)&&window.__DKDS_SIGNED_PULSE_PROOF?.product===true)pending.proofDiagnostic=answer?.diagnostic;
    eventEmit('plugin:manager-changed',{plugins:listManagedPluginStates()});return managedPluginState(d);
  }
  async function applyPendingHotUpdate(id){
    if(dedicatedPending.has(id))return applyDedicated(id);
    const result=await hotUpdate.apply(id),d=definitionById(id);
    return result&&d?{...managedPluginState(d),...result}:result;
  }
  async function stagePendingHotUpdate(id,version,packageDigest){
    if((active.get(id)?.registrationOnly===true||(isSignedBundledTool(id)&&window.DKDSTauriPluginStageHost?.signedPulse?.productAvailable===true))&&typeof window.DKDSTauriActivityHost?.updateDedicatedPlugin==='function'&&/^[a-f0-9]{64}$/.test(packageDigest||'')){
      const old=dedicatedPending.get(id);
      if(old?.state==='reconcile-required'&&(old.version!==version||old.digest!==packageDigest))return {...managedPluginState(definitionById(id)),hotUpdateReason:'different-update-pending'};
      dedicatedPending.set(id,{version,digest:packageDigest,state:'pending'});return applyDedicated(id);
    }
    hotUpdate.stage(id,version);return applyPendingHotUpdate(id);
  }
  const updateSignedPulse=event=>window.DKDSTauriPluginStageHost?.signedPulse?.checkAndStage(event,{stagePendingHotUpdate});
  return Object.freeze({managedPluginState,listManagedPluginStates,applyPendingHotUpdate,stagePendingHotUpdate,updateSignedPulse});
}
module.exports=Object.freeze({create});
