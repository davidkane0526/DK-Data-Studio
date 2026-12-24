'use strict';
// Explicit SDK subtype: a native dedicated tool has a manifest-only opener
// in the main renderer. The actual plugin factory and project slices run
// normally in its dedicated window, never in the registration-only main.
const marker='top.cooperative-hot-update';
function requested(definition,host){
 return definition?.packageSource==='external'&&host?.isAuxiliaryWindow===false&&host?.dedicatedRouteOnlySupported===true&&definition.manifest?.workspace?.routeOnly===true;
}
function valid(manifest){
 const w=manifest?.workspace,d=manifest?.window;
 return manifest?.pluginType==='tool'&&w?.role==='top'&&w?.routeOnly===true&&typeof w.activity==='string'&&!!w.activity&&w.activity===d?.activity&&
  d.persistence==='project'&&d.artifactHydration==='live'&&manifest.systemCritical!==true&&manifest.defaultSuper!==true&&w.defaultSuper!==true&&
  manifest.algorithmProvider!==true&&!manifest.tasks?.length&&!manifest.algorithmProvides?.length&&!manifest.algorithmCategories?.length&&!manifest.pluginDependencies?.length&&
  Array.isArray(manifest.capabilities)&&manifest.capabilities.includes(marker);
}
module.exports=Object.freeze({requested,valid});
