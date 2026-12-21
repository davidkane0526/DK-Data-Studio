'use strict';
async function locateAlgorithmPackage(ref){
  const native=window.DKDSTauriPluginStageHost;
  if(native?.algorithmCatalog)return native.algorithmCatalog(ref);
  if(!window.electronAPI?.isWebClient&&window.electronAPI?.pluginAlgorithmCatalog)return window.electronAPI.pluginAlgorithmCatalog(ref);
  const requested=window.DKDSScientificAlgorithms?.normalizeRef?.(ref)||ref;
  return {requested,count:0,candidates:[]};
}

module.exports=locateAlgorithmPackage;
