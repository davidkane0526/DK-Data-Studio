'use strict';
const {state,stagedMainFactories}=require('./context');
const {runtimeFacade,connectivityRuntimeFacade,providerCandidateRequired}=require('./hot-update-connection');

// Plugin callbacks receive only stable runtime facts and platform-neutral host services.
// A native-client boolean is an environment fact; presentation identity, zones and
// Desktop/Mobile placement managers remain private Core implementation details.
const SAFE_VALUE_KEYS=Object.freeze(['appVersion','isAuxiliaryWindow','isWebClient']);
const SAFE_FUNCTION_KEYS=Object.freeze([
  'setStatus','getRuntimeStatus','getLanWebStatus','openLanWebPanel','hideLanWebPanel',
  'openImportWorkbench','makeProject','getActiveProjectTab','captureActiveProjectTab',
  'copyTextToClipboard','saveChartImage'
]);
let cachedSource=null,cachedView=null;
function pluginHostView(){
  const source=state.host||{};
  if(source===cachedSource&&cachedView)return cachedView;
  const view={};
  for(const key of SAFE_VALUE_KEYS){
    if(key==='appVersion')view[key]=String(source[key]||'');
    else view[key]=!!source[key];
  }
  for(const key of SAFE_FUNCTION_KEYS){
    if(typeof source[key]==='function')view[key]=(...args)=>source[key](...args);
  }
  cachedSource=source;cachedView=Object.freeze(view);return cachedView;
}
function resetPluginHostView(){cachedSource=null;cachedView=null;}
function runtimeFacts(pluginId,version){const host=state.host;return Object.freeze({
        appVersion:String(state.host?.appVersion||''),
        isAuxiliaryWindow:!!state.host?.isAuxiliaryWindow,
        isWebClient:!!state.host?.isWebClient,
        get hotUpdateStaged(){return stagedMainFactories.has(pluginId)||!!state.host?.hotUpdateStaged?.()},
        get hotUpdateConnectionReceipt(){return runtimeFacade(host,pluginId,version,()=>state.host===host);},
        get hotUpdateConnectivityReceipt(){return connectivityRuntimeFacade(host,pluginId,version,()=>state.host===host);},
        get hotUpdateConnectivityCandidateRequired(){return state.host===host&&providerCandidateRequired(host,pluginId,version);},
        supportsExistingDataProtection:typeof globalThis.window?.DKDSAutomationDataPolicy?.allows==='function'
      });}
module.exports=Object.freeze({pluginHostView,resetPluginHostView,runtimeFacts});
