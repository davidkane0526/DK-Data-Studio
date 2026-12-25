'use strict';
const {state,definitions,active,registries,projectSlices,cleanupByPlugin,externalPackages,removeDefinition}=require('./context');
const {definitionById,isDefinitionEnabled}=require('./bootstrap');
const {pluginStateRow,listPluginStates}=require('./lifecycle');
const {eventEmit}=require('./events/history');
const algorithmOwner=require('./algorithm-hot-owner');
function create({loadPackagedPlugin,lockPackage}){
  const hotUpdate=require('./hot-update-transaction').create({
    inspect(id){
      const d=definitionById(id),pkg=externalPackages.get(id);
      if(!d||!pkg)return null;
      return {id,definition:d,manifest:d.manifest,package:pkg,active:active.has(id),index:definitions.indexOf(d)};
    },
    eligible(row){
      const {id,definition,manifest}=row;
      if(algorithmOwner.requests(manifest)){
        const live=active.get(id),cleanups=cleanupByPlugin.get(id)||[];
        return definition.packageSource==='external'&&row.active&&isDefinitionEnabled({...definition,manifest})
          &&state.superPluginId!==id&&!projectSlices.has(id)&&![...registries.values()].some(reg=>[...reg.values()].some(item=>item.pluginId===id))
          &&live?.algorithmOnly===true&&Number.isInteger(live.baseCleanupCount)&&cleanups.length-live.baseCleanupCount===1&&algorithmOwner.registered(manifest);
      }
      return definition.packageSource==='external'&&manifest.pluginType==='extension'
        &&!manifest.window&&!manifest.defaultSuper&&!manifest.workspace&&!manifest.tasks?.length
        &&!manifest.algorithmProvides?.length&&!manifest.dependencies?.length&&!manifest.pluginDependencies?.length&&!manifest.systemCritical
        &&!isDefinitionEnabled({...definition,manifest})&&!active.has(id)&&state.superPluginId!==id
        &&!projectSlices.has(id)&&!cleanupByPlugin.has(id)
        &&![...registries.values()].some(reg=>[...reg.values()].some(item=>item.pluginId===id));
    },
    eligibleCandidate(before,next){return algorithmOwner.requests(before.manifest)?algorithmOwner.compatible(before.package.manifest,next.manifest):null;},
    lock(id){
      const d=definitionById(id),isAlgorithm=algorithmOwner.requests(d?.manifest);
      const release=isAlgorithm?algorithmOwner.hold(d.manifest):null;if(isAlgorithm&&!release)return null;
      const unlock=lockPackage(id);if(!unlock){release?.();return null;}if(!release)return unlock;
      const both=()=>{release();unlock();};both.activate=unlock.activate;both.deactivate=unlock.deactivate;return both;
    },
    begin:args=>window.electronAPI.pluginHotBegin(args),
    finish:args=>window.electronAPI.pluginHotFinish(args),
    published:async id=>(await window.electronAPI.pluginExternalList())?.packages?.find(pkg=>pkg.manifest?.id===id),
    async remove(id,row,lease){if(active.has(id))await lease.deactivate();removeDefinition(id);externalPackages.delete(id);},
    async load(pkg,before,lease){const d=await loadPackagedPlugin(pkg,'external',{hot:true});if(before.active)await lease.activate(d);},
    async restore(before,lease){
      if(!before.active){await loadPackagedPlugin(before.package,'external',{hot:true});return;}
      definitions.splice(Math.max(0,before.index),0,before.definition);externalPackages.set(before.id,before.package);
      await lease.activate(before.definition);if(!active.has(before.id))throw Error('旧插件未恢复。');
    },
    changed:()=>eventEmit('plugin:manager-changed',{plugins:listManagedPluginStates()})
  });
  function managedPluginState(def){const pending=hotUpdate.state(def.manifest.id);return {...pluginStateRow(def),...pending,...(pending.pendingVersion?{requiresRestart:false,pendingSessionOnly:true}:{})};}
  function listManagedPluginStates(){return listPluginStates().map(row=>{const pending=hotUpdate.state(row.id);return {...row,...pending,...(pending.pendingVersion?{requiresRestart:false,pendingSessionOnly:true}:{})};});}
  async function applyPendingHotUpdate(id){
    const result=await hotUpdate.apply(id),d=definitionById(id);
    return result&&d?{...managedPluginState(d),...result,...(result.pendingVersion?{requiresRestart:false,pendingSessionOnly:true}:{})}:result;
  }
  async function stagePendingHotUpdate(id,version){
    hotUpdate.stage(id,version);
    return applyPendingHotUpdate(id);
  }

  return Object.freeze({managedPluginState,listManagedPluginStates,applyPendingHotUpdate,stagePendingHotUpdate});
}
module.exports=Object.freeze({create});
