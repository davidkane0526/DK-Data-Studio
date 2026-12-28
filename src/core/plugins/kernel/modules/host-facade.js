'use strict';
const {state,stagedMainFactories,definitions,bundledDefinitions,overridePackages}=require('./context');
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
function runtimeFacts(pluginId,version,definition=null,registerCleanup=()=>{}){const host=state.host;
  const current=()=>state.host===host&&!host?.isAuxiliaryWindow&&!host?.isWebClient&&!stagedMainFactories.has(pluginId)&&
     !host?.hotUpdateStaged?.()&&definitions.includes(definition)&&definition?.manifest?.id===pluginId&&definition?.manifest?.version===version;
  function nativeSource(){
    if(!current()||pluginId!=='com.dkts.keithley-4200')return null;
    if(definition.packageSource==='builtin'&&bundledDefinitions.has(definition))return definition.sourceIdentity;
    const pkg=overridePackages.get(pluginId);
    if(definition.packageSource==='override'&&pkg?.manifest?.version===version&&definition.sourceIdentity===pkg?.manifest?.entry&&window.DKDSTauriPluginStageHost?.isOfficialDktsPackage?.(pkg)===true)
      return pkg.scriptBase+definition.manifest.entry;
    return null;
  }
  return Object.freeze({
        appVersion:String(state.host?.appVersion||''),
        isAuxiliaryWindow:!!state.host?.isAuxiliaryWindow,
        isWebClient:!!state.host?.isWebClient,
        get pairedRoutineControl(){
          const source=nativeSource();
          return source&&typeof host?.pairedRoutineControlFor==='function'?host.pairedRoutineControlFor(definition,()=>nativeSource()===source,registerCleanup,source):null;
        },
        get pairedArchiveRecovery(){
          const source=nativeSource();
          return source&&typeof host?.pairedArchiveRecoveryFor==='function'?host.pairedArchiveRecoveryFor(definition,()=>nativeSource()===source,registerCleanup,source):null;
        },
        get hotUpdateStaged(){return stagedMainFactories.has(pluginId)||!!state.host?.hotUpdateStaged?.()},
        get hotUpdateConnectionReceipt(){return runtimeFacade(host,pluginId,version,()=>state.host===host);},
        get hotUpdateConnectivityReceipt(){return connectivityRuntimeFacade(host,pluginId,version,()=>state.host===host);},
        get hotUpdateConnectivityCandidateRequired(){return state.host===host&&providerCandidateRequired(host,pluginId,version);},
        supportsExistingDataProtection:typeof globalThis.window?.DKDSAutomationDataPolicy?.allows==='function'
      });}
module.exports=Object.freeze({pluginHostView,resetPluginHostView,runtimeFacts});
