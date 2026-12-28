'use strict';
// Candidate only: the native owner must first establish the signed-package
// identity and implement this fixed mailbox. JS is not a same-origin trust
// boundary. The adapter never starts before a native pending-open event.
const ID='com.dkts.keithley-4200';
const tok=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&!/^0+$/.test(v);
const digest=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)&&!/^0+$/.test(v);
const text=v=>typeof v==='string'&&v.length>0&&v.length<=4096;
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const same=(a,b)=>!!a&&!!b&&Object.keys(a).every(k=>a[k]===b[k])&&Object.keys(a).length===Object.keys(b).length;
const unavailable=()=>Error('Selected routine native scope unavailable.');
const identityKeys=['pluginId','version','digest','documentToken','ownerToken'];
const validIdentity=(x,request)=>exact(x,identityKeys)&&x.pluginId===ID&&x.version===request.version&&digest(x.digest)&&text(x.documentToken)&&text(x.ownerToken);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function bindings(native,{isMain=()=>false,appWritable=()=>false}={}){
 // Missing candidate native host = ordinary Electron/Tauri code path. No IPC,
 // event subscription, polling, native discovery or runtime change.
 if(!native||!['canBind','subscribeScope','mailbox'].every(k=>typeof native[k]==='function'))return {};
 const mounts=new WeakMap(),archiveMounts=new WeakMap();
 const hasArchiveRecovery=typeof native.subscribeArchiveRecovery==='function'&&typeof native.archiveRecoveryMailbox==='function';
 return Object.freeze({pairedRoutineControlFor(definition,isCurrent,registerCleanup,source){
  if(!isMain()||!appWritable()||!isCurrent()||!definition||definition.manifest?.id!==ID||!source)return null;
  const request=Object.freeze({pluginId:ID,version:String(definition.manifest.version||''),sourceIdentity:source});
  try{if(native.canBind(request)!==true)return null;}catch{return null;}
  const known=mounts.get(definition);if(known)return same(known.request,request)?known.facade:null;
  // No native identity query at startup. Actual mount identity is supplied
  // only with the native pending-open event; native verifies it on every IPC.
  let identity=null;
  const ownerLive=()=>{try{return isMain()&&appWritable()&&isCurrent()&&native.canBind(request)===true;}catch{return false;}};
  let bound=false,disposed=false,active=false,draining=false,session=null,bridge=null,unsubscribe=null,poll=null,drain=null;
  let pending=new Set(),callbackTail=Promise.resolve(),failure=false,scopeClosed=null,signalClosed=null,scopeFault=null,signalFault=null,closedWitness=false,closeTask=null,queuedOpen=null,acceptScope=null;
  const retiredSessions=new Set();
  // Only these six fixed callback actions plus the explicit delivered ACK;
  // no arbitrary IPC, process, device, file or command operation is exposed.
  const rpc=(action,payload={})=>native.mailbox(identity,{session,action,payload});
  function callback(action,payload){
   const job=callbackTail.then(async()=>{
    if(!session||!bridge||!active&&!draining)throw unavailable();
    let envelope;
    try{
     envelope=await rpc(action,payload);
     if(!exact(envelope,['ok','value','deliveryToken'])||typeof envelope.ok!=='boolean'||!tok(envelope.deliveryToken))throw unavailable();
     if(await rpc('delivered',{deliveryToken:envelope.deliveryToken})!==true)throw unavailable();
    }catch{fault();throw unavailable();}
    // An explicit native refusal was delivered and acknowledged. It is not a
    // lost response: native can close this pending-open, and a new explicit
    // user action may open another scope once that closed witness arrives.
    if(!envelope.ok)throw unavailable();
    return envelope.value;
   });
   callbackTail=job.then(()=>{},()=>{});return job;
  }
  const callbacks=Object.freeze({
   approve:p=>callback('approve',p),claimStart:p=>callback('claimStart',p),claimStop:p=>callback('claimStop',p),
   record:p=>callback('record',p),complete:p=>callback('complete',p),revokeLocal:p=>callback('retire',p)
  });
  function fault(){if(!closedWitness){failure=true;signalFault?.();try{bridge?.revokeLocal();}catch{}}}
  async function runPump(){
   try{
    while(active||draining){
     if(!ownerLive()&&!draining){draining=true;fault();}
     const envelope=await rpc('next');
     if(envelope!==null){
      if(!exact(envelope,['session','packet'])||envelope.session!==session)throw unavailable();
      if(!active&&!draining)break;
      // Native admits exact original callbacks while retiring; no new
      // execution packet is valid after local retirement.
      if(draining&&envelope.packet?.kind==='open')throw unavailable();
      const job=bridge.deliver(envelope.packet);pending.add(job);
      void Promise.resolve(job).catch(()=>{}).finally(()=>pending.delete(job));
     }
     if(active||draining)await sleep(80);
    }
   }catch{if(active||draining)fault();}
  }
  async function idle(){
   await poll;await Promise.allSettled([...pending]);await callbackTail;
   if(bridge&&!bridge.hotUpdateIdle())throw unavailable();
  }
  function releaseMount(){
   if(identity)return false;
   unsubscribe?.();unsubscribe=null;mounts.delete(definition);return true;
  }
  function finishClosed(){
   if(!closedWitness||!identity)return Promise.reject(unavailable());
   if(closeTask)return closeTask;
   const oldIdentity=identity,oldSession=session,oldBridge=bridge;
   const task=(async()=>{
    await idle();
    // Exact closed is independent of a merely failed renderer callback.
    // Only now may the old private control become formally replaceable.
    await oldBridge?.dispose({nativeClosed:true});
    if(oldBridge&&!oldBridge.hotUpdateIdle()||identity!==oldIdentity||session!==oldSession||bridge!==oldBridge)throw unavailable();
    retiredSessions.add(oldSession);if(retiredSessions.size>64)retiredSessions.delete(retiredSessions.values().next().value);
    bridge=null;session=null;identity=null;poll=null;pending=new Set();callbackTail=Promise.resolve();
    failure=false;active=false;draining=false;closedWitness=false;
    signalClosed?.();scopeClosed=null;scopeFault=null;signalClosed=null;signalFault=null;
    if(disposed)releaseMount();
    return true;
   })();
   closeTask=task;
   void task.then(()=>{
    if(closeTask===task)closeTask=null;
    const next=queuedOpen;queuedOpen=null;
    if(next&&!disposed)acceptScope?.(next);
   },()=>{if(closeTask===task)closeTask=null;queuedOpen=null;signalFault?.();});
   return task;
  }
  async function dispose(){
   if(disposed)return drain;disposed=true;
   drain=(async()=>{
    if(identity){
     if(closedWitness)await finishClosed();
     else{
      // No arbitrary timeout that clears a still pending original receipt.
      // On a real transport fault reject without detaching the old subscriber
      // or forgetting identity; a late exact closed can still retire it.
      draining=true;bridge?.revokeLocal();
      if(failure)throw unavailable();
      await Promise.race([scopeClosed,scopeFault]);
     }
    }
    if(!releaseMount())throw unavailable();
    return true;
   })();
   return drain;
  }
  const facade=Object.freeze({
   // No new callback or authority. Only this exact private official SDK
   // mount can discover support; native still validates actual consent.
   supportsSmuTimeSystem:native.supportsSmuTimeSystem===true,
   async bind(createBridge){
   if(bound||disposed||!ownerLive()||typeof createBridge!=='function')return null;
   bound=true;
   const onScope=acceptScope=event=>{
    if(!exact(event,['kind','identity','session'])||!tok(event.session)||!validIdentity(event.identity,request))return;
    if(event.kind==='closed'){
     if(!identity||event.session!==session||!same(identity,event.identity))return;
     active=false;draining=false;closedWitness=true;
     void finishClosed().catch(()=>{});return;
    }
    if(event.kind!=='open'||disposed||!ownerLive()||retiredSessions.has(event.session))return;
    // A fresh pending native scope must have a fresh session/identity. Never
    // interpret another open as authority to replace an unfinished lease.
    if(identity||closeTask||poll||pending.size||bridge){
     // Native emitted this explicit new pending-open after its old exact
     // closed event, while the old JS callback tail is still retiring.
     // Keep only that one issued event; never invent a replacement or retry.
     if(closedWitness&&event.session!==session&&!queuedOpen)queuedOpen=Object.freeze({...event,identity:Object.freeze({...event.identity})});
     return;
    }
    identity=Object.freeze({...event.identity});session=event.session;failure=false;closedWitness=false;
    scopeClosed=new Promise(resolve=>{signalClosed=resolve;});
    scopeFault=new Promise((_,reject)=>{signalFault=()=>reject(unavailable());});
    void scopeFault.catch(()=>{});
    try{
     bridge=createBridge(Object.freeze({session,native:callbacks}));
     if(!bridge||!['deliver','revokeLocal','hotUpdateIdle','dispose'].every(k=>typeof bridge[k]==='function'))throw unavailable();
     active=true;
     const task=runPump();poll=task;void task.finally(()=>{if(poll===task)poll=null;});
    }catch{fault();}
   };
   try{const off=await native.subscribeScope(request,onScope);if(typeof off!=='function')throw unavailable();unsubscribe=off;
    if(disposed||!ownerLive()){await dispose();return null;}
    return Object.freeze({dispose});
   }catch{try{await dispose();}catch{}return null;}
  }});
  mounts.set(definition,{request,facade});registerCleanup(()=>{void dispose().catch(()=>{});});
  return facade;
 },...(hasArchiveRecovery?{pairedArchiveRecoveryFor(definition,isCurrent,registerCleanup,source){
  if(!isMain()||!appWritable()||!isCurrent()||!definition||definition.manifest?.id!==ID||!source)return null;
  const request=Object.freeze({pluginId:ID,version:String(definition.manifest.version||''),sourceIdentity:source});
  try{if(native.canBind(request)!==true)return null;}catch{return null;}
  const known=archiveMounts.get(definition);if(known)return same(known.request,request)?known.facade:null;
  const ownerLive=()=>{try{return isMain()&&appWritable()&&isCurrent()&&native.canBind(request)===true;}catch{return false;}};
  let bound=false,disposed=false,off=null,active=null;
  const seen=new Set();
  const validRun=v=>typeof v==='string'&&/^dkts-routine-paired-[a-f0-9]{32}$/.test(v)&&!v.endsWith('0'.repeat(32));
  const rpc=(event,action,extra={})=>native.archiveRecoveryMailbox(event.identity,{action,challenge:event.challenge,...extra});
  async function dispose(){
   if(disposed)return;disposed=true;active?.controller.abort();off?.();off=null;
   await active?.task?.catch(()=>{});archiveMounts.delete(definition);
  }
  const facade=Object.freeze({async bind(verify){
   if(bound||disposed||!ownerLive()||typeof verify!=='function')return null;
   bound=true;
   const onRecovery=event=>{
    if(event?.kind==='owner-invalidated'){active?.controller.abort();return;}
    if(!exact(event,['kind','identity','challenge','runId'])||!tok(event.challenge)||!validRun(event.runId)||
       !validIdentity(event.identity,request))return;
    if(event.kind==='cancel-original-archive'){
     if(active&&active.event.challenge===event.challenge&&active.event.runId===event.runId&&same(active.event.identity,event.identity))active.controller.abort();
     return;
    }
    if(event.kind!=='verify-original-archive'||disposed||!ownerLive()||active||seen.has(event.challenge))return;
    seen.add(event.challenge);if(seen.size>64)seen.delete(seen.values().next().value);
    const controller=new AbortController(),entry={event,controller,task:null};active=entry;
    const signal=controller.signal;
    const cancelled=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}));
    entry.task=(async()=>{
     let begun=false;
     try{
      begun=await rpc(event,'begin')===true;
      if(!begun)return;
      let proof=null;
      if(!signal.aborted&&ownerLive()){
       try{
        // Only the actual signed verifier; never scan at mount or dispatch
        // any measurement/restore write. Abort wins even if a read is slow.
        proof=await Promise.race([Promise.resolve().then(()=>signal.aborted?null:verify(Object.freeze({runId:event.runId,signal}))),cancelled]);
       }catch{proof=null;}
      }
      if(signal.aborted||!ownerLive())proof=null;
      // Native independently sees the original exact owner, challenge and
      // actual signed active package; refusal carries no arbitrary errors.
      await rpc(event,'complete',{proof:proof??null}).catch(()=>{});
     }catch{/* Unavailable native handshake; no local retry or raw write. */}
     finally{controller.abort();if(active===entry)active=null;}
    })();
   };
   try{off=await native.subscribeArchiveRecovery(request,onRecovery);if(typeof off!=='function')throw unavailable();
    if(disposed||!ownerLive()){off?.();off=null;await dispose();return null;}
    return Object.freeze({dispose});
   }catch{try{await dispose();}catch{}return null;}
  }});
  archiveMounts.set(definition,{request,facade});registerCleanup(()=>{void dispose().catch(()=>{});});
  return facade;
 }}:{})});
}
module.exports=Object.freeze({bindings});
