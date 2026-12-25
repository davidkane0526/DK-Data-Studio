'use strict';
// Owner-scoped factory CAS for the reviewed task-backed Pulse tool.
// Native signed delivery supplies the exact candidate factory and owner;
// generic ordinary TOP registration-only publication never enters here.
const ID=require('../../../../product/native-analysis-policy').signedBundledTool.pluginId;
const ownerKeys=['pluginId','ownerId','projectId','tabId','activityId','sessionId','documentGeneration','version'];
const valid=o=>!!o&&ownerKeys.every(k=>typeof o[k]==='string'&&o[k]);
const same=(a,b)=>valid(a)&&valid(b)&&ownerKeys.every(k=>a[k]===b[k]);
const canonical=v=>v===undefined?'undefined':JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const copy=v=>JSON.parse(canonical(v));
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const equal=(a,b)=>canonical(a)===canonical(b);
const sync=v=>{if(v&&typeof v.then==='function')throw Error('Bundled factory lifecycle must be synchronous.');return v;};
function compatible(before,after){
 if(before?.id!==ID||after?.id!==ID||before.version===after.version||before.pluginType!=='tool'||before.workspace?.role!=='top'||
  before.workspace?.activity!=='pulse-sampler-tool'||before.defaultSuper===true||before.workspace?.defaultSuper===true||before.systemCritical===true)return false;
 const normalize=m=>{const row=copy(m);delete row.version;if(row.window&&!Object.hasOwn(row.window,'scripts'))row.window.scripts=[];return row;};
 return equal(normalize(before),normalize(after))&&equal(after.tasks,[{id:'extract-steady-state',entry:'steady-state-task.js'}])&&
  after.scripts?.at(-2)==='cooperative-hot-lifecycle.js'&&after.scripts?.at(-1)===after.entry;
}
function descriptorMatches(a,b){
 return !!a&&!!b&&a.ticket===b.ticket&&same(a.owner,b.owner)&&same(a.previousOwner,b.previousOwner)&&
  a.packageDigest===b.packageDigest&&a.checkpointReceipt===b.checkpointReceipt&&a.artifactRevision===b.artifactRevision&&equal(a.manifest,b.manifest);
}
function grantMatches(d,g){
 const a=g?.mainOwner,b=g?.previousMainOwner;
 return !!g&&g.ticket===d.ticket&&g.packageDigest===d.packageDigest&&digest(g.previousPackageDigest)&&g.previousPackageDigest!==g.packageDigest&&equal(g.manifest,d.manifest)&&
   valid(a)&&valid(b)&&a.pluginId===ID&&b.pluginId===ID&&a.activityId===d.owner.activityId&&a.sessionId==='main'&&b.sessionId==='main'&&
   a.ownerId===b.ownerId&&a.projectId===b.projectId&&a.tabId===b.tabId&&a.documentGeneration===b.documentGeneration&&
   a.version===d.owner.version&&b.version===d.previousOwner.version&&typeof g.checkpointReceipt==='string'&&!!g.checkpointReceipt&&
   /^http:\/\/dkds-plugin\.localhost\/[a-f0-9]{48}\/$/.test(g.scriptBase||'')&&
   equal(Object.keys(g.taskSources||{}).sort(),['steady-state-task.js'])&&typeof g.taskSources['steady-state-task.js']==='string'&&
   !!g.taskCoreSources&&Object.keys(g.taskCoreSources).length===0;
}
function create({inspect,capture,lock,freeze,prepareDraft,activate,restore,serialize,stageBit,nativeStatus,nativePackage,changed=()=>{}}){
 let row=null;
 const state=(s,reason)=>({state:s,...(reason?{reason}:{})});
 const emit=()=>{try{changed(ID);}catch{}};
 function release(r){
  try{
   if(r.lease){if(sync(r.lease.release())!==true)return false;r.lease=null;}
   if(r.unlock){r.unlock();r.unlock=null;}
   if(r.unfreeze){r.unfreeze();r.unfreeze=null;}
   row=null;emit();return true;
  }catch{return false;}
 }
 function exactMain(r,definition,instance){
  const cur=inspect(ID);
  return cur?.definition===definition&&cur.instance===instance&&!cur.super&&r.witness.verify()===true;
 }
 async function undo(r){
  // Never run disposal/re-activation twice on an ambiguous native receipt.
  try{
   if(r.draftInstalled&&!r.candidateDeactivated){
    if(r.candidate&&r.candidateHooksStarted&&!r.rollbackAck){
     if(sync(r.candidate.rollbackHotUpdate(r.request))!==true)return false;r.rollbackAck=true;
    }
    await r.unlock.deactivate();r.candidateDeactivated=true;r.candidate=null;
   }
   if(r.draft&&!r.draftRolledBack){if(r.draft.rollback()!==true)return false;r.draftRolledBack=true;}
   if(r.oldDeactivated){
    const original=inspect(ID);
    if(original?.definition!==r.old.definition)throw Error('Bundled original definition unavailable.');
    if(!original.instance){
     if(!await activate(r.unlock,r.old.definition))throw Error('Bundled old factory restoration failed.');
    }
    restore(ID,r.snapshot);
    if(!equal(serialize(ID),r.snapshot))throw Error('Bundled old factory restore changed state.');
    r.oldDeactivated=false;r.oldRestored=true;
   }
   stageBit(ID,false);
   // Old instance disposal revoked the original lease; it must not be
   // released through a replacement callback. Otherwise release exact old lease.
   if(r.oldRestored)r.lease=null;
   return release(r);
  }catch{return false;}
 }
 async function stage(candidate){
  if(row)return state('pending','transaction-in-flight');
  const old=inspect(ID);
  if(candidate?.owner?.pluginId!==ID||!old?.definition||!old.instance||old.super||!compatible(old.manifest,candidate.manifest)||
    !valid(candidate.owner)||!valid(candidate.previousOwner)||candidate.previousOwner.version!==old.manifest.version||
    !ownerKeys.slice(0,5).every(k=>candidate.owner[k]===candidate.previousOwner[k])||candidate.owner.sessionId===candidate.previousOwner.sessionId||
    candidate.owner.documentGeneration===candidate.previousOwner.documentGeneration||!digest(candidate.packageDigest)||typeof candidate.ticket!=='string'||!candidate.ticket)
   return state('deferred-unsupported');
  const descriptor=copy(candidate),r={descriptor,old,witness:null,lease:null,unlock:null,unfreeze:null,draft:null,candidate:null,oldDeactivated:false,candidateHooksStarted:false};
  row=r;r.refusal='native-grant-unavailable';
  try{
   const proof=await nativeStatus(descriptor);
   if(!descriptorMatches(descriptor,proof)||proof.state!=='ready'||proof.isolationProven!==true)throw Error('Native signed child receipt not exact.');
   const grant=await nativePackage(descriptor);
   if(!grantMatches(descriptor,grant))throw Error('Native signed main grant not exact.');
   r.refusal='main-scope-changed';
   r.witness=capture(descriptor,grant);
   if(!r.witness||r.witness.verify()!==true||!exactMain(r,old.definition,old.instance))throw Error('Main factory scope changed.');
   r.snapshot=copy(serialize(ID));
   if(!equal(r.snapshot,r.witness.pluginState))throw Error('Live main factory draft differs from authoritative tab.');
   r.refusal='main-factory-busy';r.lease=sync(old.instance.prepareMainHotUpdate(grant.previousMainOwner));
   if(r.lease?.ready!==true||!same(r.lease.owner,grant.previousMainOwner)||typeof r.lease.verify!=='function'||typeof r.lease.release!=='function'||sync(r.lease.verify())!==true)throw Error('Main factory busy.');
   r.unlock=lock(ID);if(typeof r.unlock!=='function'||typeof r.unlock.activateFactory!=='function')throw Error('Main factory lifecycle unavailable.');
   r.unfreeze=freeze();if(typeof r.unfreeze!=='function')throw Error('Main workspace active.');
   r.refusal='main-factory-source-changed';r.draft=await prepareDraft(grant,old.definition);
   if(!r.draft||typeof r.draft.install!=='function'||r.draft.verify()!==true||!exactMain(r,old.definition,old.instance)||sync(r.lease.verify())!==true)throw Error('Main factory source changed during staging.');
   stageBit(ID,true);
   // No data capture on teardown; old modules, callback and state stay
   // in the held draft so the exact source is recoverable without replay.
   r.oldDeactivated=true;await r.unlock.deactivate();
   if(r.draft.install()!==true)throw Error('Main definition CAS refused.');
   r.draftInstalled=true;
   r.candidate=await activate(r.unlock,r.draft.definition);
   if(!r.candidate)throw Error('Candidate main factory activation failed.');
   restore(ID,r.snapshot);
   if(!equal(serialize(ID),r.snapshot))throw Error('Main factory candidate state changed.');
   r.request=Object.freeze({owner:grant.mainOwner,checkpointReceipt:grant.checkpointReceipt});
   if(sync(r.candidate.hotUpdateReady(r.request))!==true)throw Error('Main candidate Ready refused.');
   r.candidateHooksStarted=true;
   if(sync(r.candidate.commitHotUpdate(r.request))!==true||sync(r.candidate.publishHotUpdate(r.request))!==true)throw Error('Main candidate acknowledgement refused.');
   if(!verify(ID,descriptor.ticket))throw Error('Main factory changed before native publication.');
   emit();return {state:'ready',ticket:descriptor.ticket,mainOwner:grant.mainOwner,mainCheckpointReceipt:grant.checkpointReceipt};
  }catch{
   // A definitive pre-activation failure may release immediately. Keep any
   // partly switched runtime frozen until native child rollback confirms.
   if(!r.oldDeactivated){
    if(r.draft){if(r.draft.rollback()!==true)return state('reconcile-required','main-draft-rollback-unconfirmed');r.draftRolledBack=true;}
    if(r.lease?.ready!==true)r.lease=null;
    if(release(r))return state(r.refusal==='main-factory-busy'?'deferred-active':'deferred-unsupported',r.refusal);
   }
   return state('reconcile-required','main-factory-awaiting-native-rollback');
  }
 }
 function verify(id,ticket){
  const r=row;
  return id===ID&&!!r&&r.descriptor.ticket===ticket&&!!r.candidate&&!!r.request&&r.candidateHooksStarted&&
   r.draft?.verify()===true&&exactMain(r,r.draft.definition,r.candidate)&&equal(serialize(ID),r.snapshot);
 }
 async function commit(id,ticket){
  const r=row;
  if(!r||id!==ID||r.descriptor.ticket!==ticket||(!r.localCommitted&&!verify(id,ticket)))return state('reconcile-required','main-factory-changed');
  const proof=await nativeStatus(r.descriptor);
  if(!descriptorMatches(r.descriptor,proof)||proof.state!=='published'||proof.presentationReady!==true||(!r.localCommitted&&!verify(id,ticket)))return state('reconcile-required','native-publication-not-exact');
  if(!r.localCommitted){if(r.draft.commit()!==true)return state('reconcile-required','main-definition-commit-refused');r.localCommitted=true;}
  // Native child and durable selector have settled; candidate operations
  // may resume only now. The disposed source lease has no live authority.
  r.lease=null;stageBit(ID,false);return release(r)?state('applied'):state('reconcile-required','main-factory-release-unconfirmed');
 }
 async function rollback(id,ticket){
  const r=row;if(id!==ID||!r||r.descriptor.ticket!==ticket)return false;
  const proof=await nativeStatus(r.descriptor);
  if(!descriptorMatches(r.descriptor,proof)||!['rolled-back','discarded','failed'].includes(proof.state))return false;
  return undo(r);
 }
 return Object.freeze({stage,verify,commit,rollback,pending:id=>id===ID&&row?{ticket:row.descriptor.ticket}:null});
}
module.exports=Object.freeze({create,compatible,grantMatches});
