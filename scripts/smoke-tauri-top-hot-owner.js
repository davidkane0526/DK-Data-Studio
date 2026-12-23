// Compiled only into the isolated hosted TOP QA binary. No real hardware,
// package update, data mutation or candidate activation occurs here.
(async()=>{
'use strict';
const main=location.pathname==='/src/index.html',id='org.dkds.fixture.nativetop',activity='fixture-native-top';
const channel=new BroadcastChannel('dkds-native-hot-owner-qa'),events=new Map();
channel.onmessage=({data})=>{if(data?.type)events.set(data.type,data.value??true);};
const invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn){const end=Date.now()+30000;while(Date.now()<end){
  if(events.has('failed'))throw Error(String(events.get('failed')));
  const value=fn();if(value)return value;await sleep(100);
}throw Error(label+' timed out');}
async function reject(task,label){if(await task.then(()=>true,()=>false))throw Error(label);}
try{
 if(main){
  await wait('active synthetic plugin and owner bridge',()=>window.DKDSPlugins?.manager?.get(id)?.active&&window.DKDSTauriActivityHost?.hotOwnerRequest);
  if(await window.DKDSPlugins.activities.set(activity)!=='window')throw Error('synthetic TOP did not open');
  const owner=await wait('exact native child ready scope',()=>events.get('owner')),label=owner.sessionId;
  const host=window.DKDSTauriActivityHost,current=await host.hotOwnerCurrent(label);
  if(!current?.checkpointIdle||JSON.stringify(current.owner)!==JSON.stringify(owner))throw Error('native owner identities differ');
  const request=(operation,args)=>host.hotOwnerRequest(label,owner,operation,{owner,...args});
  const wrong={...owner,documentGeneration:'wrong'};
  await reject(host.hotOwnerRequest(label,wrong,'prepare',{owner:wrong}),'stale native owner accepted');
  const busy=await request('prepare',{});
  if(busy?.ready!==false)throw Error('busy synthetic owner was not deferred');
  const lease=await request('prepare',{});
  if(!lease?.ready||!lease.leaseId)throw Error('cooperative owner did not acquire lease');
  const args={leaseId:lease.leaseId};
  channel.postMessage({type:'held'});
  await wait('native close and ordinary checkpoint rejected while held',()=>events.get('held-checked'));
  const checkpoint=await request('checkpoint',args);
  if(!checkpoint?.receipt||!Number.isSafeInteger(checkpoint.artifactRevision)||checkpoint.pluginState?.qa?.value!==1)
    throw Error('owner checkpoint lost exact plugin state');
  await reject(request('verify-checkpoint',{...args,receipt:'wrong',artifactRevision:checkpoint.artifactRevision}),'wrong checkpoint receipt accepted');
  if(await request('verify-checkpoint',{...args,receipt:checkpoint.receipt,artifactRevision:checkpoint.artifactRevision})!==true)
    throw Error('exact current checkpoint did not verify');
  if((await request('release',args))?.state!=='released')throw Error('cooperative owner release failed');
  channel.postMessage({type:'released'});
  await wait('explicit owner release observed',()=>events.get('released-checked'));
  await wait('normal child close after release',()=>!host.hasSessions());
  await invoke('top_fixture_report',{passed:true,message:'PASS native synthetic TOP owner: exact document and child scope, busy deferral, cooperative hold, close and checkpoint blocked, exact checkpoint verified, explicit release and normal close.'});
 }else{
  await wait('synthetic child ready',()=>document.body?.dataset.dkdsNativeTopReady==='true'&&window.__dkdsHotOwnerFixture);
  await sleep(750);
  let scope;
  for(let i=0;i<40;i++){scope=(await invoke('activity_hot_take')).scope;if(scope?.owner&&scope.checkpointIdle)break;await sleep(100);}
  if(!scope?.owner||!scope.checkpointIdle)throw Error('child native scope unavailable');
  channel.postMessage({type:'owner',value:scope.owner});
  await wait('main acquired lease',()=>events.get('held'));
  if(!window.__dkdsHotOwnerFixture().hotHeld||!document.body.inert)throw Error('child cooperative lease not actually held');
  await invoke('activity_window_control',{action:'close'});
  await reject(invoke('activity_window_submit_checkpoint',{sequence:1,nonce:'a'.repeat(32),save:false,snapshot:{pluginState:{},artifactDelta:{upserts:[],removedIds:[]},final:false}}),'ordinary checkpoint accepted while hot-held');
  channel.postMessage({type:'held-checked'});
  await wait('main released lease',()=>events.get('released'));
  const state=window.__dkdsHotOwnerFixture();
  if(state.hotHeld||state.hotCalls!==2||state.hotReleases!==1||document.body.inert)throw Error('child release did not restore exact UI and plugin lease');
  channel.postMessage({type:'released-checked'});
  await window.DKDSTauriActivityHost.closeCurrentWindow();
 }
}catch(error){if(main)await invoke('top_fixture_report',{passed:false,message:'Native TOP owner proof: '+(error?.message||error)});
 else channel.postMessage({type:'failed',value:String(error?.message||error)});}
})();
