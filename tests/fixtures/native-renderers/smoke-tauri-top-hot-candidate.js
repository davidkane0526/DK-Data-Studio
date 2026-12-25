// Hosted-only synthetic versioned TOP candidate proof. All native state is
// disposable. No instrument commands, user project files, or active DKTS.
(async()=>{
'use strict';
const main=location.pathname==='/src/index.html',id='org.dkds.fixture.nativetop',activity='fixture-native-top',key='dkds-hosted-candidate-storage-sentinel';
const channel=new BroadcastChannel('dkds-native-hot-candidate-qa'),events=new Map();
channel.onmessage=({data})=>{if(data?.type)events.set(data.type,data.value??true);};
const invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,timeout=30000){const end=Date.now()+timeout;while(Date.now()<end){
 if(events.has('failed'))throw Error(String(events.get('failed')));
 const value=await fn();if(value)return value;await sleep(100);
}throw Error(label+' timed out');}
async function tcpDenied(){
 try{await invoke('tcp_open',{request:{host:'127.0.0.1',port:1,localAddress:'127.0.0.1',connectTimeoutMs:50}});return false;}
 catch(error){return String(error?.message||error).includes('TOP staged or retired owner has no TCP rights');}
}
try{
 if(main){
  localStorage.setItem(key,'old-profile');
  const host=await wait('native owner bridge and active fixture',()=>window.DKDSPlugins?.manager?.get(id)?.active&&window.DKDSTauriActivityHost?.hotCandidateStage&&window.DKDSTauriActivityHost);
  if(await window.DKDSPlugins.activities.set(activity)!=='window')throw Error('native old TOP did not open');
  const owner=await wait('old native owner',()=>events.get('owner')),label=owner.sessionId;
  const current=await host.hotOwnerCurrent(label);
  if(!current?.checkpointIdle||JSON.stringify(current.owner)!==JSON.stringify(owner))throw Error('old owner identity mismatch');
  const request=(operation,args)=>host.hotOwnerRequest(label,owner,operation,{owner,...args});
  const busy=await request('prepare',{});if(busy?.ready!==false)throw Error('busy old owner not deferred');
  const lease=await request('prepare',{});if(!lease?.ready||!lease.leaseId)throw Error('old owner lease missing');
  const args={leaseId:lease.leaseId},checkpoint=await request('checkpoint',args);
  if(checkpoint.pluginState?.qa?.value!==1)throw Error('original checkpoint missing');
  let candidate=await host.hotCandidateStage(label,owner,checkpoint);
  const first=candidate;
  const ready=await wait('first isolated candidate Ready and native isolation probe',async()=>{
    const status=await host.hotCandidateStatus(candidate);
    if(status.state==='failed')throw Error('first candidate startup failed');
    return status.state==='ready'&&status.isolationProven&&status;
  });
  if(ready.selectorVersion!=='1.0.0'||ready.ready?.restored!==true||ready.ready.checkpointReceipt!==checkpoint.receipt||
    ready.owner.sessionId===owner.sessionId||ready.owner.documentGeneration===owner.documentGeneration||localStorage.getItem(key)!=='old-profile')
      throw Error('candidate Ready changed old authority, checkpoint or storage');
  if((await host.hotCandidateDiscard(candidate)).state!=='rollback-reserved')throw Error('isolated candidate rollback was not reserved');
  await wait('candidate Core rollback ack',async()=>{const status=await host.hotCandidateStatus(candidate);return status.state==='rollback-ack';});
  if((await host.hotCandidateDiscard(candidate)).state!=='discarded')throw Error('isolated candidate discard failed');
  const discarded=await host.hotCandidateStatus(candidate);
  if(discarded.selectorVersion!=='1.0.0'||discarded.state!=='discarded')throw Error('rollback changed original selector');
  candidate=await host.hotCandidateStage(label,owner,checkpoint);
  if(candidate.owner.sessionId===first.owner.sessionId||candidate.owner.documentGeneration===first.owner.documentGeneration||candidate.ticket===first.ticket)
      throw Error('candidate was not a fresh isolated renderer');
  await wait('second isolated candidate Ready',async()=>{const status=await host.hotCandidateStatus(candidate);return status.state==='ready'&&status.isolationProven;});
  if(await request('verify-checkpoint',{...args,receipt:checkpoint.receipt,artifactRevision:checkpoint.artifactRevision})!==true)
    throw Error('old scoped checkpoint no longer matches');
  const reserved=await host.hotCandidateCommit(candidate);
  if(reserved.state!=='commit-reserved')throw Error('native CAS reservation failed');
  const published=await wait('native publication after Core commit and publish acknowledgements',async()=>{
    const status=await host.hotCandidateStatus(candidate);
    if(['commit-rejected','publish-rejected','failed'].includes(status.state))throw Error('candidate local publication rejected');
    return status.state==='published'&&status;
  });
  if(published.selectorVersion!=='1.1.0'||published.selectorDigest!==candidate.packageDigest||
     localStorage.getItem(key)!=='old-profile')throw Error('native selector or profile isolation failed');
  if((await request('release',args))?.state!=='released')throw Error('old cooperative release failed after publication');
  channel.postMessage({type:'retired'});
  await wait('retired old renderer native rights denied',()=>events.get('old-retired'));
  await host.retargetHotCandidate(label,candidate);
  await invoke('top_fixture_report',{passed:true,message:'PASS native TOP candidate: two fresh isolated WebView2 sessions, Ready scope and profile/TCP denial, rollback retains old selector, verified checkpoint CAS reservation, Core commit plus publish acknowledgement, durable new selector, retired old renderer denied and explicitly released.'});
 }else{
  const bridge=window.DKDSTauriActivityHost;
  await wait('old child ready or candidate bootstrap',()=>bridge?.currentHotUpdateCandidate?.()||document.body?.dataset.dkdsNativeTopReady==='true');
  const descriptor=bridge.currentHotUpdateCandidate?.();
  if(descriptor){
    const isolated=localStorage.getItem(key)===null;
    localStorage.setItem(key,'candidate-profile');
    const denied=await tcpDenied();
    await invoke('activity_hot_candidate_probe',{ticket:descriptor.ticket,owner:descriptor.owner,isolated,tcpDenied:denied});
    // No BroadcastChannel receipt: the candidate is intentionally isolated.
  }else{
    await sleep(750);
    let scope;for(let i=0;i<40;i++){scope=(await invoke('activity_hot_take')).scope;if(scope?.owner&&scope.checkpointIdle)break;await sleep(100);}
    if(!scope?.owner||!scope.checkpointIdle)throw Error('old native TOP scope missing');
    channel.postMessage({type:'owner',value:scope.owner});
    await wait('old retirement',()=>events.get('retired'),90000);
    const state=window.__dkdsHotOwnerFixture?.();
    if(!state||state.hotHeld||state.hotReleases!==1||!await tcpDenied())throw Error('retired renderer retained native rights or lease');
    channel.postMessage({type:'old-retired'});
  }
 }
}catch(error){
 if(main)await invoke('top_fixture_report',{passed:false,message:'Native TOP candidate proof: '+(error?.message||error)});
 else channel.postMessage({type:'failed',value:String(error?.message||error)});
}
})();
