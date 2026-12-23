'use strict';
const {state,active,registries,projectSlices,cleanupByPlugin,externalPackages,removeDefinition}=require('./context');
const {definitionById,isDefinitionEnabled}=require('./bootstrap');
const {pluginStateRow,listPluginStates}=require('./lifecycle');
const {eventEmit}=require('./events/history');
function create({loadPackagedPlugin,lockPackage}){
  const hotUpdate=require('./hot-update-transaction').create({
    inspect(id){
      const d=definitionById(id),pkg=externalPackages.get(id);
      if(!d||!pkg)return null;
      return {id,definition:d,manifest:d.manifest,package:pkg,active:active.has(id)};
    },
    eligible(row){
      const {id,definition,manifest}=row;
      return definition.packageSource==='external'&&manifest.pluginType==='extension'
        &&!manifest.window&&!manifest.defaultSuper&&!manifest.workspace&&!manifest.tasks?.length
        &&!manifest.algorithmProvides?.length&&!manifest.dependencies?.length&&!manifest.pluginDependencies?.length&&!manifest.systemCritical
        &&!isDefinitionEnabled({...definition,manifest})&&!active.has(id)&&state.superPluginId!==id
        &&!projectSlices.has(id)&&!cleanupByPlugin.has(id)
        &&![...registries.values()].some(reg=>[...reg.values()].some(item=>item.pluginId===id));
    },
    lock:lockPackage,
    begin:args=>window.DKDSTauriPluginStageHost.hotBegin(args),
    finish:args=>window.DKDSTauriPluginStageHost.hotFinish(args),
    published:async id=>(await window.DKDSTauriPluginStageHost.list())?.packages?.find(pkg=>pkg.manifest?.id===id),
    remove(id){removeDefinition(id);externalPackages.delete(id);},
    load:pkg=>loadPackagedPlugin(pkg,'external',window.DKDSTauriPluginStageHost,{hot:true}),
    changed:()=>eventEmit('plugin:manager-changed',{plugins:listManagedPluginStates()})
  });
  function managedPluginState(def){return {...pluginStateRow(def),...hotUpdate.state(def.manifest.id)};}
  function listManagedPluginStates(){return listPluginStates().map(row=>({...row,...hotUpdate.state(row.id)}));}
  async function applyPendingHotUpdate(id){
    const result=await hotUpdate.apply(id),d=definitionById(id);
    return result&&d?{...managedPluginState(d),...result}:result;
  }
  async function stagePendingHotUpdate(id,version){
    hotUpdate.stage(id,version);
    return applyPendingHotUpdate(id);
  }

  return Object.freeze({managedPluginState,listManagedPluginStates,applyPendingHotUpdate,stagePendingHotUpdate});
}
module.exports=Object.freeze({create});
