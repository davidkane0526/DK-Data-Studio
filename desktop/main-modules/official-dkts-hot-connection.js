'use strict';
// Production private one-socket handoff. Native origin and exact signed target
// admission are necessary but not sufficient: the source target/provider
// receipts must independently agree on the socket and every owner field.
const {sameOwner}=require('./auxiliary-hot-owner-transport'),{create:makeBroker}=require('./tcp-hot-private-receipt');
const ID='com.dkts.keithley-4200',keys=['tcpSessions','tcpOperations','smbOperations','mcpServers','mcpClients','mcpRequests','aiRequests','other'];
const exactCounts=(s,tcp)=>!!s&&Number.isSafeInteger(s.resourceEpoch)&&Object.keys(s.counts||{}).length===keys.length&&keys.every(k=>s.counts[k]===(k==='tcpSessions'?tcp:0));
const copy=v=>JSON.parse(JSON.stringify(v));
function create({primary,tcpRuntime,resourceSnapshot}){
 let live=null,source=null,broker=null,certification=null;
 const tcp=()=>tcpRuntime?.();
 const exactFrame=(win,frame)=>!!win&&!win.isDestroyed()&&win===primary()&&win.webContents.mainFrame===frame&&!win.webContents.isDestroyed?.();
 const usable=row=>row&&exactFrame(row.win,row.frame)&&tcp()?.hotAuthority.allow(row.grant.sessionId,{owner:row.owner,grant:row.grant})===true;
 function liveCredential(event){
  const row=live;if(!usable(row)||event?.sender!==row.win.webContents||event.senderFrame!==row.frame)return null;
  return {owner:copy(row.owner),grant:copy(row.grant)};
 }
 function preparePlan(win,scope){
  const state=resourceSnapshot(),authority=tcp()?.hotAuthority;
  if(live&&authority?.state(live.grant.sessionId)==='unavailable')live=null;
  if(exactCounts(state,0))return Object.freeze({kind:'offline'});
  if(!exactCounts(state,1)||!scope||scope.pluginId!==ID||!win||win!==primary()||win.isDestroyed())return null;
  const frame=win.webContents.mainFrame;
  if(live){
   // Never reuse a prior lease on another tab, project or document.
   if(!usable(live)||live.owner.pluginId!==scope.pluginId||live.owner.version!==scope.version||live.owner.activityId!==scope.activityId||live.owner.projectId!==scope.projectId||live.owner.tabId!==scope.tabId)return null;
   return Object.freeze({kind:'connected',win,frame,sessionId:live.grant.sessionId,seed:copy(live.owner),credential:copy({owner:live.owner,grant:live.grant})});
  }
  const origin=tcp()?.nativeOrigin(win.webContents),sessionId=tcp()?.soleSessionId(origin);
  if(!origin||!sessionId||authority?.state(sessionId)!=='unclaimed')return null;
  return Object.freeze({kind:'connected',win,frame,sessionId,origin,seed:null});
 }
 function certify(owner,row){
  const c=certification;
  return !!c&&sameOwner(c.owner,owner)&&c.owner.pluginId===ID&&c.sessionId===row.id&&c.origin===row.origin&&exactFrame(c.win,c.frame)&&exactCounts(resourceSnapshot(),1);
 }
 function bind(plan,owner,registry){
  if(!plan||plan.kind!=='connected'||!exactFrame(plan.win,plan.frame)||!exactCounts(resourceSnapshot(),1)||owner?.pluginId!==ID)return false;
  const native=tcp(),authority=native?.hotAuthority;let grant;
  if(plan.seed){
   if(!sameOwner(plan.seed,owner)||!sameOwner(plan.credential?.owner,owner)||!usable(live))return false;
   grant=plan.credential.grant;
  }else{
   if(native.nativeOrigin(plan.win.webContents)!==plan.origin||native.soleSessionId(plan.origin)!==plan.sessionId)return false;
   certification={...plan,owner};try{grant=authority.claim(plan.sessionId,owner,plan.origin);}finally{certification=null;}
   if(!grant)return false;
  }
  if(authority.allow(plan.sessionId,{owner,grant})!==true)return false;
  source={win:plan.win,frame:plan.frame,owner:copy(owner),grant:copy(grant)};live=source;
  broker=makeBroker({authority,owner:source.owner,nativeGrant:source.grant,resourceSnapshot,requireAbortFirst:true});return true;
 }
 function sourceDispatch(method){return broker?.sourceDispatch(method)||null;}
 function hooks(registry){
  return Object.freeze({requiresPreflight:true,
   bindLease:lease=>broker?.bindPreparation(lease.connectionAdoption,lease.connectivityAdoption)?{connectionLeaseId:lease.connectionAdoption.leaseId,connectivityLeaseId:lease.connectivityAdoption.leaseId}:null,
   reserve:d=>broker?.reserve(d),privateReceipts:d=>broker?.candidateReceipts({...d,checkpointReceipt:d.checkpoint.receipt}),verifyReady:r=>broker?.verifyProviderReady(r)===true,
   acknowledgeProvider:r=>broker?.acknowledgeProvider(r)===true,
   publishProvider:(r,d)=>{
    const win=primary();if(!win||win.isDestroyed()||broker?.publish(r,x=>registry.authorityAllows(x.owner,d.publicationId))!==true)return false;
    const credential=broker.credentialFor(d.owner);if(!credential||!sameOwner(credential.owner,d.owner))return false;
    live={win,frame:win.webContents.mainFrame,owner:copy(credential.owner),grant:copy(credential.grant)};return usable(live)===true;
   },
   abortOld:o=>{
    if(!source||!sameOwner(source.owner,o)||!exactFrame(source.win,source.frame))return false;
    const ok=broker?.abort(exact=>sameOwner(exact,o)&&sameOwner(registry.currentOwner(exact),o)&&registry.authorityAllows(o,registry.recover(o)?.record?.publicationId));
    if(ok){live=source;return usable(live)===true;}return false;
   }
  });
 }
 function diagnostics(scope){const state=resourceSnapshot(),row=live;return {counts:Object.fromEntries(keys.map(k=>[k,Number.isSafeInteger(state?.counts?.[k])?state.counts[k]:-1])),live:!!row,frameCurrent:!!row&&exactFrame(row.win,row.frame),scopeCurrent:!!row&&['pluginId','version','activityId','projectId','tabId'].every(k=>row.owner[k]===scope?.[k]),authorityLive:!!row&&tcp()?.hotAuthority.state(row.grant.sessionId)==='live',credentialCurrent:usable(row)===true};}
 return Object.freeze({preparePlan,certify,bind,sourceDispatch,hooks,credentialFor:liveCredential,exactCounts,diagnostics});
}
module.exports=Object.freeze({create,exactCounts});
