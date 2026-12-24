'use strict';
// Scoped main factory witness, not a whole-project capture or a write.
function bindings({state,activeProjectTab,projectTabs,bridge}){
 return {
  registerSignedBundledMainFactory:controller=>bridge.configureSignedBundledMainFactory(controller),
  readSignedBundledMainFactoryPackage:descriptor=>bridge.readSignedBundledMainFactoryPackage(descriptor),
  loadSignedBundledMainScript:(grant,file)=>bridge.loadSignedBundledMainScript(grant,file),
  captureSignedBundledMainFactory:(descriptor,grant)=>{
    const id='com.dkds.tools.pulse-sampler',scope=projectTabs.readMainHotUpdateScope(),tab=activeProjectTab(),store=state.artifactStore;
    const route=bridge.captureMainWorkspaceRoute(descriptor);
    if(!scope||!tab||!store||!route||grant.previousMainOwner.projectId!==scope.projectId||grant.previousMainOwner.tabId!==scope.tabId)return null;
    const canonical=x=>JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
    const saved=canonical(tab.pluginState?.[id]||{}),revision=store.revision?.();
    const live=window.DKDSPlugins?.project?.serialize?.({}, {onlyPlugin:id,strict:true})?.[id]||{};
    // Shared mounted child tab must agree with its authoritative owner slice.
    // In a sibling active tab retain that factory's live slice only.
    const child=descriptor.previousOwner.tabId===scope.tabId?bridge.hotCandidateWorkspace(descriptor.previousOwner.sessionId):null;
    if(descriptor.previousOwner.tabId===scope.tabId&&!child)return null;
    const pluginState=structuredClone(child?child.pluginState:live);
    return Object.freeze({pluginState,verify:()=>{const now=projectTabs.readMainHotUpdateScope();return now?.projectId===scope.projectId&&now.tabId===scope.tabId&&activeProjectTab()===tab&&state.artifactStore===store&&store.revision?.()===revision&&canonical(tab.pluginState?.[id]||{})===saved&&route.verify()===true;}});
  },
  freezeMainHotUpdate:()=>{if(document.body.inert||state.mainHotWorkspaceOperations||state.importDraft?.loading||state.importDraft?.fileDialogOpen)return null;state.mainHotUpdateHeld=true;document.body.inert=true;return()=>{state.mainHotUpdateHeld=false;document.body.inert=false;};}
 };
}
module.exports=Object.freeze({bindings});
