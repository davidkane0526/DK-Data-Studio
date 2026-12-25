// Hosted-only: real Pulse owner, real isolated candidate and native durable startup.
(async()=>{
'use strict';
const id='com.dkds.tools.pulse-sampler',activity='pulse-sampler-tool',pending=globalThis.__DKDS_SIGNED_PULSE_PROOF;
const bridge=window.DKDSTauriActivityHost,invoke=(command,args)=>window.__TAURI__.core.invoke(command,args);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,fn,timeout=45000){const until=Date.now()+timeout;while(Date.now()<until){const value=await fn();if(value)return value;await sleep(100);}throw Error(label+' timed out');}
const manager=()=>window.DKDSPlugins?.manager,plugin=()=>manager()?.get(id);
try{
 await wait('real Pulse main factory',()=>document.readyState==='complete'&&plugin()?.active===true&&bridge?.main);
 if(pending.reopen){
  if(plugin().version!==pending.version)throw Error('durable selected Pulse main factory mismatch');
  // Actual selected dedicated child construction is native-gated by the
  // startup activation acknowledgement, not by JS version text alone.
  if(await window.DKDSPlugins.activities.set(activity)!=='window')throw Error('selected signed child did not open after restart');
  await wait('selected signed native owner',()=>bridge.hasSessions());
  const catalog=await invoke('activity_signed_bundled_startup',{request:{operation:'list'}});
  if(catalog.digest!==pending.packageDigest||catalog.trialIds.length)throw Error('restart selector not confirmed');
  await sleep(4000); // runner independently requires the exact native child Ready witness
  await invoke('top_fixture_report',{passed:true,message:'PASS real signed Pulse startup main activation and selected native child open.'});
  return;
 }
 if(plugin().version===pending.version)throw Error('pending signed revision leaked into original startup');
 const call=(name,args)=>window.DKDSKernel.call(name,args,{source:'view'});
 const rowId='signed-pulse-protected-'+pending.version;
 if(await call('data.artifacts.get',{id:rowId}))throw Error('Synthetic proof row must be new.');
 const table=window.DKDSData.createTable({id:rowId,name:'Synthetic Pulse witness',semanticType:'science.transport.iv',metadata:{synthetic:true},columns:[
 {id:'t',key:'t',name:'Time',unit:'s',role:'x',values:[0,1,2]},{id:'I',key:'I',name:'Current',unit:'A',role:'y',values:[1,3,5]}]});
 await call('data.artifacts.upsert',{artifact:table});
 if(await window.DKDSPlugins.activities.set(activity)!=='window')throw Error('real old Pulse dedicated window did not open');
 await wait('real owner transport',()=>bridge.hasSessions());
 // This exact digest and version were obtained by the native disposable
 // signer fixture, not a renderer-selected package or a production key.
 let result;
 await wait('actual Pulse candidate lifecycle',async()=>{
  result=await bridge.updateDedicatedPlugin(id,{version:pending.version,packageDigest:pending.packageDigest});
  if(result?.state==='applied')return true;
  if(['rollback','reconcile-required'].includes(result?.state))throw Error('candidate '+JSON.stringify(result));
  return false;
 });
 const final=await invoke('activity_signed_bundled_startup',{request:{operation:'list'}});
 if(final.digest!==pending.packageDigest||final.trialIds.length||plugin().version!==pending.version)throw Error('main factory durable publication mismatch');
 const saved=await call('data.artifacts.get',{id:rowId});
 if(JSON.stringify(saved?.columns?.find(c=>c.id==='I')?.values)!=='[1,3,5]')throw Error('protected synthetic data changed');
 await invoke('top_fixture_report',{passed:true,message:'PASS real signed Pulse isolated native child and main factory CAS, protected synthetic data unchanged.'});
}catch(error){await invoke('top_fixture_report',{passed:false,message:'Signed Pulse real WebView proof: '+(error?.message||error)});}
})();
