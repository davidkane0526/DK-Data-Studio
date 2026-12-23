(() => {
  'use strict';
  // A renderer cannot manufacture a native document identity from bootstrap
  // labels. The host transport must supply a current authenticated owner
  // receipt and register the private Core controller; absent means disabled.
  function host({bridge,readScope,body}){
    if(typeof bridge?.configureHotUpdateOwner!=='function'||typeof bridge.currentHotUpdateOwner!=='function')return {};
    function readHotUpdateOwner(){
      const native=bridge.currentHotUpdateOwner(),scope=readScope();
      if(native?.checkpointIdle!==true||!scope?.ready||scope.pendingArtifacts!==false)return null;
      const owner=native.owner;
      if(owner?.pluginId!==scope.pluginId||owner?.version!==scope.version||owner?.projectId!==scope.projectId||
         owner?.tabId!==scope.tabId||owner?.activityId!==scope.activityId)return null;
      return {owner,scope:scope.identity,artifactRevision:scope.artifactRevision,pendingArtifacts:false};
    }
    return {
      registerHotUpdateOwner:controller=>bridge.configureHotUpdateOwner(controller),
      readHotUpdateOwner,
      readSourceHotUpdateConnectionReceipt(scope){
        const owner=readHotUpdateOwner()?.owner,keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
        if(scope?.role!=='source'||!owner||!keys.every(k=>typeof owner[k]==='string'&&owner[k]&&owner[k]===scope.owner?.[k]))return null;
        return bridge.readActivityHotUpdateConnectionReceipt?.(scope)||null;
      },
      freezeHotUpdateOwner(){
        const element=body();
        if(!element||element.inert||!readHotUpdateOwner())return null;
        element.inert=true;
        return ()=>{element.inert=false;};
      }
    };
  }
  window.DKDSPluginWindowHotUpdateOwner=Object.freeze({host});
})();
