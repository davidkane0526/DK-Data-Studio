'use strict';
// Explicit SDK subtype: a native dedicated tool has a manifest-only opener
// in the main renderer. The actual plugin factory and project slices run
// normally in its dedicated window, never in the registration-only main.
const marker='top.cooperative-hot-update';
// Deliberately fixed subtype, not a provenance claim. Native still requires
// exact locally approved ZIP bytes; this is only the admitted authority shape.
const pureTableMarker='top.cooperative-pure-table.v1';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function pureTable(manifest){
 const w=manifest?.workspace,d=manifest?.window;
 return manifest?.pluginType==='tool'&&manifest.apiVersion==='1.19.0'&&
  typeof manifest.id==='string'&&manifest.id.startsWith('generated.workflow.')&&manifest.id.endsWith('.cooperative')&&
  typeof w?.activity==='string'&&w.activity.endsWith('-cooperative')&&
  manifest.entry==='plugin.js'&&same(manifest.scripts,['plugin.js'])&&
  same(manifest.requiresCore,["status","ui.workspace","ui.unit-templates","ui.pages","workspace","ui.activities","ui.top-workspace","execution.tasks","data.artifacts","data.sources","data.model","project","runtime"])&&
  same(manifest.capabilities,["ui.page","ui.plugin-workspace","ui.top-workspace","data.scoped-sources","top.cooperative-hot-update","top.cooperative-pure-table.v1"])&&
  Array.isArray(manifest.tasks)&&manifest.tasks.length===1&&Object.keys(manifest.tasks[0]||{}).sort().join('|')==='entry|id'&&manifest.tasks[0].id==='run-workflow'&&manifest.tasks[0].entry==='generated-table-transform-run-workflow.js'&&
  same(manifest.data?.accepts,['data.table'])&&same(manifest.data?.produces,['generated.table-transform'])&&
  !manifest.styles?.length&&!d?.scripts?.length&&!d?.runtime&&!d?.dependencies?.length&&
  !manifest.pluginDependencies?.length&&!manifest.algorithmProvides?.length&&!manifest.algorithmCategories?.length&&manifest.algorithmProvider!==true&&manifest.systemCritical!==true&&manifest.defaultSuper!==true&&w?.defaultSuper!==true&&
  manifest.platformPresentation?.desktop?.mode==='shared'&&manifest.platformPresentation?.mobile?.mode==='adaptive'&&
  Object.keys(manifest.platformPresentation.desktop).length===1&&Object.keys(manifest.platformPresentation.mobile).length===1;
}
function requested(definition,host){
 return definition?.packageSource==='external'&&host?.isAuxiliaryWindow===false&&host?.dedicatedRouteOnlySupported===true&&definition.manifest?.workspace?.routeOnly===true;
}
function valid(manifest){
 const w=manifest?.workspace,d=manifest?.window;
 return manifest?.pluginType==='tool'&&w?.role==='top'&&w?.routeOnly===true&&typeof w.activity==='string'&&!!w.activity&&w.activity===d?.activity&&
  d.persistence==='project'&&d.artifactHydration==='live'&&manifest.systemCritical!==true&&manifest.defaultSuper!==true&&w.defaultSuper!==true&&
  manifest.algorithmProvider!==true&&(!manifest.tasks?.length&&!manifest.capabilities?.includes(pureTableMarker)||pureTable(manifest))&&!manifest.algorithmProvides?.length&&!manifest.algorithmCategories?.length&&!manifest.pluginDependencies?.length&&
  Array.isArray(manifest.capabilities)&&manifest.capabilities.includes(marker);
}
module.exports=Object.freeze({requested,valid,pureTable});
