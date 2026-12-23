(() => {
 'use strict';
 function create({bridge,bootstrap,body}){
  if(typeof bridge?.currentHotUpdateCandidate!=='function')return null;
  const descriptor=bridge.currentHotUpdateCandidate();
  if(descriptor==null)return null;
  if(typeof bridge.configureHotUpdateCandidate!=='function'||typeof bridge.reportHotUpdateCandidateReady!=='function')throw Error('Candidate transport unavailable.');
  const {owner,checkpoint}=descriptor;
  const spec=bootstrap?.pluginWindow,project=bootstrap?.project;
  if(!owner||!checkpoint||owner.pluginId!==spec?.pluginId||owner.version!==spec.version||
     owner.projectId!==project?.host?.projectId||owner.tabId!==bootstrap.projectTabId||owner.activityId!==bootstrap.activityId||
     bootstrap.prewarm===true||checkpoint.artifactRevision!==bootstrap.artifactRevision)throw Error('Candidate bootstrap does not match authenticated checkpoint.');
  if(spec.artifactHydration==='live'&&!Array.isArray(bootstrap.artifactSnapshot))throw Error('Candidate artifact snapshot missing.');
  const element=body();if(!element)throw Error('Candidate root missing.');
  const initialInert=element.inert;element.inert=true;
  let controller=null;
  const staged=()=>!controller||controller.staged();
  const assertWritable=()=>{if(staged())throw Error('Candidate plugin is not the active owner.');};
  function release(){element.inert=initialInert;return true;}
  const host={
   hotUpdateStaged:staged,readHotUpdateCandidate:()=>descriptor,
   registerHotUpdateCandidate(next){if(controller)throw Error('Candidate controller already registered.');controller=next;bridge.configureHotUpdateCandidate(next);},
   releaseHotUpdateCandidate:release
  };
  return Object.freeze({host,staged,assertWritable,restore:()=>controller?.restoreCheckpoint()===true,
   async reportReady(appendOwnerArtifact){if(!controller)throw Error('Candidate controller unavailable.');if(await bridge.reportHotUpdateCandidateReady(controller.ready(),appendOwnerArtifact)!==true)throw Error('Native candidate Ready rejected.');}});
 }
 window.DKDSPluginWindowHotUpdateCandidate=Object.freeze({create});
})();
