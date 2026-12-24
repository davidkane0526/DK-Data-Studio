'use strict';

const state={
  preferences:null,
  prewarmPreferences:null,
  host:null,
  loadingPromise:null,
  externalLoadingPromise:null,
  activeActivityId:null,
  superPluginId:null,
  primePlacements:null,
  shellBound:false,
  shellResizeObserver:null,
  contextOverflowPopup:null,
  layoutResizePending:null,
  layoutResizeFrame:0,
  layoutResizeDispatching:false
};

const definitions=[];
// Loader-owned identity; a package-supplied ID, version or source string
// cannot stand in for the script node and definition registered from it.
const bundledDefinitions=new WeakSet();
const active=new Map();
const disabled=new Map();
const registries=new Map();
const projectSlices=new Map();
const cleanupByPlugin=new Map();
// Only this kernel-owned transaction may stage a task-bearing main factory.
const stagedMainFactories=new Set();
const themeRegistrationCleanups=new WeakSet();
const eventListeners=new Map();
const externalPackages=new Map();
const overridePackages=new Map();
const overrideLoadErrors=[];
const externalLoadErrors=[];
const builtinLoadErrors=[];
const commandMenuPortals=new WeakMap();

// Only the kernel may release a plugin's modules (core/plugins/module-runtime.js):
// it takes the handle as it loads, before any plugin runs, and removes it.
// A removed plugin definition takes its modules with it, so the next load of
// the same plugin (replace, rollback, reinstall) registers them afresh.
const moduleHost=typeof window!=='undefined'?window.DKDSPluginModuleHost||null:null;
if(moduleHost)delete window.DKDSPluginModuleHost;
// The Android receipt store is scoped by the real plugin context, not a
// renderer-global method that accepts an arbitrary plugin ID.
const mobilePackageRecovery=typeof window!=='undefined'?window.DKDSMobilePackageRecoveryHost||null:null;
if(mobilePackageRecovery)delete window.DKDSMobilePackageRecoveryHost;
function removeDefinition(id){
  const index=definitions.findIndex(d=>d.manifest.id===id);
  if(index>=0)definitions.splice(index,1);
  disabled.delete(id);
  moduleHost?.release?.(id);
}

module.exports=Object.freeze({
  state,
  definitions,
  bundledDefinitions,
  active,
  disabled,
  registries,
  projectSlices,
  cleanupByPlugin,
  themeRegistrationCleanups,
  eventListeners,
  externalPackages,
  overridePackages,
  overrideLoadErrors,
  externalLoadErrors,
  builtinLoadErrors,
  commandMenuPortals,
  mobilePackageRecovery,
  removeDefinition,stagedMainFactories,
  beginModuleReplacement:id=>moduleHost?.beginReplacement?.(id)||null
});
