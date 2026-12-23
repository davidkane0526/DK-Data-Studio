(() => {
 'use strict';
 function create({bridge,bootstrap,body}){
  if(typeof bridge?.currentHotUpdateCandidate!=='function')return null;
  const authenticated=bridge.currentHotUpdateCandidate();
  if(authenticated==null)return null;
  const descriptor=JSON.parse(JSON.stringify(authenticated));
  if(typeof bridge.configureHotUpdateCandidate!=='function'||typeof bridge.reportHotUpdateCandidateReady!=='function'||typeof bridge.isHotUpdateCandidatePublished!=='function')throw Error('Candidate transport unavailable.');
  const {owner,checkpoint}=descriptor;
  const spec=bootstrap?.pluginWindow,project=bootstrap?.project;
  if(!owner||!checkpoint||owner.pluginId!==spec?.pluginId||owner.version!==spec.version||
     owner.projectId!==project?.host?.projectId||owner.tabId!==bootstrap.projectTabId||owner.activityId!==bootstrap.activityId||
     bootstrap.prewarm===true||checkpoint.artifactRevision!==bootstrap.artifactRevision)throw Error('Candidate bootstrap does not match authenticated checkpoint.');
  if(spec.artifactHydration==='live'&&!Array.isArray(bootstrap.artifactSnapshot))throw Error('Candidate artifact snapshot missing.');
  const element=body();if(!element)throw Error('Candidate root missing.');
  const initialInert=element.inert;element.inert=true;
  let controller=null,localReleaseApproved=false,nativeReleaseCompleted=false;
  const keys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
  const same=(a,b)=>!!a&&!!b&&keys.every(k=>typeof a[k]==='string'&&a[k]&&a[k]===b[k]);
  const authorized=()=>{try{const current=bridge.currentHotUpdateCandidate();return typeof descriptor.ticket==='string'&&!!descriptor.ticket&&current?.ticket===descriptor.ticket&&same(current.owner,descriptor.owner)&&same(current.previousOwner,descriptor.previousOwner)&&current.checkpoint?.receipt===descriptor.checkpoint.receipt&&current.checkpoint?.leaseId===descriptor.checkpoint.leaseId&&current.checkpoint?.artifactRevision===descriptor.checkpoint.artifactRevision&&current.pending?.packageDigest===descriptor.pending?.packageDigest&&current.connectionLeaseId===descriptor.connectionLeaseId;}catch{return false;}};
  if(!authorized())throw Error('Candidate native document not authenticated.');
  const nativePublished=()=>{try{return authorized()&&bridge.isHotUpdateCandidatePublished()===true;}catch{return false;}};
  function staged(){
   const affirmative=nativePublished();
   if(nativeReleaseCompleted&&!affirmative){element.inert=true;nativeReleaseCompleted=false;}
   return !controller||controller.staged()!==false||!localReleaseApproved||!nativeReleaseCompleted||!affirmative;
  }
  const assertWritable=()=>{if(staged())throw Error('Candidate plugin is not the active owner.');};
  // Local publish ACK still precedes native durable authority. Never open UI
  // or local writes until the exact native bridge confirms final publication.
  function release(){localReleaseApproved=true;return true;}
  function onNativePublished(){
   if(!nativePublished()){staged();return false;}
   if(!controller||controller.staged()!==false||!localReleaseApproved||!nativePublished())return false;
   if(!nativeReleaseCompleted){element.inert=initialInert;nativeReleaseCompleted=true;}
   return true;
  }
  const host={
   hotUpdateStaged:staged,readHotUpdateCandidate:()=>authorized()?descriptor:null,
   readCandidateHotUpdateConnectionReceipt:scope=>authorized()&&scope?.role==='candidate'&&same(scope.owner,descriptor.owner)&&scope.ticket===descriptor.ticket&&scope.checkpointReceipt===descriptor.checkpoint.receipt&&scope.connectionLeaseId===descriptor.connectionLeaseId?bridge.readActivityHotUpdateConnectionReceipt?.(scope):null,
   registerHotUpdateCandidate(next){if(controller)throw Error('Candidate controller already registered.');controller=next;bridge.configureHotUpdateCandidate(next,onNativePublished);},
   releaseHotUpdateCandidate:release
  };
  return Object.freeze({host,staged,assertWritable,restore:()=>controller?.restoreCheckpoint()===true,
   async reportReady(appendOwnerArtifact){if(!controller)throw Error('Candidate controller unavailable.');if(await bridge.reportHotUpdateCandidateReady(controller.ready(),appendOwnerArtifact)!==true)throw Error('Native candidate Ready rejected.');}});
 }
 window.DKDSPluginWindowHotUpdateCandidate=Object.freeze({create});
})();
