'use strict';
// Bridge exact owner-native transaction and signed global archive selector.
// Global selector digest hashes archive bytes; native package digest hashes
// normalized manifest/files. Never confuse or substitute those identities.
const crypto=require('node:crypto');
const {generation}=require('./plugin-hot-runtime');
const {sameOwner}=require('./auxiliary-hot-owner-transport');
const ID='com.dkts.keithley-4200';
const canonical=x=>JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),equal=(a,b)=>canonical(a)===canonical(b);
const copy=x=>JSON.parse(canonical(x));
function verifyCheckpoint(bytes,w){
 if(!Buffer.isBuffer(bytes)||!w||w.schema!==1||Object.keys(w).length!==6||typeof w.leaseId!=='string'||!w.leaseId||typeof w.oldPackageDigest!=='string'||!/^[a-f0-9]{64}$/.test(w.oldPackageDigest)||typeof w.receipt!=='string'||!w.receipt||!w.owner||w.owner.pluginId!==ID||sha(bytes)!==w.digest)return false;
 try{const s=JSON.parse(bytes.toString('utf8'));if(!bytes.equals(Buffer.from(canonical(s))))return false;
 return s?.schema===1&&s.activeTabId===w.owner.tabId&&s.activityId===w.owner.activityId&&Array.isArray(s.tabs)&&s.tabs.length>0&&
  new Set(s.tabs.map(t=>t.id)).size===s.tabs.length&&new Set(s.tabs.map(t=>t.projectId)).size===s.tabs.length&&
  s.tabs.every(t=>typeof t.id==='string'&&typeof t.projectId==='string'&&t.host?.projectId===t.projectId&&t.dataModel&&t.pluginState&&Number.isSafeInteger(t.artifactRevision)&&t.artifactRevision>=0)&&s.tabs.some(t=>t.id===w.owner.tabId&&t.projectId===w.owner.projectId);
 }catch{return false;}
}
function create({channel,staged,oldPackage,verifyNative}){
 const oldGeneration=generation(oldPackage),candidateGeneration=generation(staged?.pkg);
 if(!oldGeneration||!candidateGeneration||oldGeneration===candidateGeneration||oldPackage?.manifest?.id!==ID||staged.pkg?.manifest?.id!==ID||staged.revision?.id!==ID||typeof verifyNative!=='function')throw Error('Signed main publication scope invalid.');
 let tx=null,candidate=null,armed=null,selected=null;
 const validContext=c=>c&&c.descriptor&&c.info&&c.descriptor.owner?.pluginId===ID&&c.descriptor.ticket===c.info.ticket&&c.descriptor.pending?.packageDigest===c.info.packageDigest&&c.descriptor.checkpoint?.receipt===c.info.checkpointReceipt&&c.descriptor.checkpoint?.digest===c.info.workspaceDigest;
 function begin(context){
  if(tx||!validContext(context))return false;
  const d=context.descriptor,p=d.checkpoint,checkpoint=Buffer.from(canonical(p.snapshot));
  if(d.phase!=='restore'||!sameOwner(d.previousOwner,p.owner)||d.previousOwner.version!==oldPackage.manifest.version||d.owner.version!==staged.revision.version||
     d.pending.packageDigest!==candidateGeneration||p.oldPackageDigest!==oldGeneration||p.digest!==sha(checkpoint)||generation(context.pkg)!==candidateGeneration||verifyNative('source-checkpoint',context)!==true)return false;
  const witness={schema:1,owner:copy(p.owner),receipt:p.receipt,digest:p.digest,leaseId:p.leaseId,oldPackageDigest:p.oldPackageDigest};if(!verifyCheckpoint(checkpoint,witness))return false;
  const row=channel.begin({expectDigest:staged.oldDigest,candidate:staged.revision,ticket:d.ticket,checkpoint,checkpointWitness:witness});
  if(!row||row.phase!=='reserved')return false;
  tx=Object.freeze({ticket:d.ticket,oldDigest:staged.oldDigest,candidateDigest:staged.revision.digest,checkpointDigest:sha(checkpoint)});candidate=copy({owner:d.owner,previousOwner:d.previousOwner,checkpoint:p,info:context.info});
  return true;
 }
 function matches(context,phase){
  if(!tx||!validContext(context))return false;const d=context.descriptor;
  if(d.phase!==phase||!sameOwner(d.previousOwner,candidate.previousOwner)||!equal(d.checkpoint,candidate.checkpoint))return false;
  if(phase==='restore')return d.ticket===tx.ticket&&sameOwner(d.owner,candidate.owner)&&equal(context.info,candidate.info)&&generation(context.pkg)===candidateGeneration;
  return phase==='rollback'&&d.rollbackOfTicket===tx.ticket&&d.ticket!==tx.ticket&&d.owner.version===candidate.previousOwner.version&&['pluginId','ownerId','projectId','tabId','activityId'].every(k=>d.owner[k]===candidate.previousOwner[k])&&d.owner.documentGeneration!==candidate.previousOwner.documentGeneration&&d.owner.documentGeneration!==candidate.owner.documentGeneration&&d.owner.sessionId!==candidate.previousOwner.sessionId&&d.owner.sessionId!==candidate.owner.sessionId&&d.pending.packageDigest===oldGeneration&&generation(context.pkg)===oldGeneration;
 }
 const ack=context=>copy({owner:context.descriptor.owner,ticket:context.info.ticket,checkpointReceipt:context.info.checkpointReceipt,workspaceDigest:context.info.workspaceDigest,packageGeneration:context.info.packageDigest,publicationId:context.info.publicationId});
 function arm(context){
  const phase=context?.descriptor?.phase;if(!matches(context,phase)||verifyNative('local-publication-ack',context)!==true)return false;
  if(phase==='rollback')return true;
  const a=ack(context),ok=channel.arm({...tx,ack:a},(_row,declared)=>equal(declared,a)&&verifyNative('local-publication-ack',context)===true);
  if(ok)armed=a;return ok;
 }
 function finalize(context){
  const phase=context?.descriptor?.phase;if(!matches(context,phase)||verifyNative('native-publication',context)!==true)return false;
  let ok=false;
  if(phase==='restore'&&armed&&equal(armed,ack(context)))ok=channel.finalize({...tx,ack:armed},(_row,a)=>equal(a,armed)&&verifyNative('native-publication',context)===true);
  else if(phase==='rollback')ok=channel.abort(tx,()=>verifyNative('native-publication',context)===true);
  if(ok)selected=Object.freeze({owner:copy(context.descriptor.owner),publicationId:context.info.publicationId,digest:phase==='restore'?tx.candidateDigest:tx.oldDigest,canonicalGeneration:context.info.packageDigest});
  return ok;
 }
 function authorityAllows(context){
  if(!selected||!validContext(context)||!sameOwner(context.descriptor.owner,selected.owner)||context.info.publicationId!==selected.publicationId||generation(context.pkg)!==selected.canonicalGeneration)return false;
  const observed=channel.selected();return observed?.revision?.digest===selected.digest&&['native-publication','live-ack'].includes(context.authorization)&&verifyNative(context.authorization,context)===true;
 }
 function acknowledgeLive(context){
  if(!authorityAllows(context)||verifyNative('live-ack',context)!==true)return false;
  return channel.acknowledgeRecovery({...tx,selectedDigest:selected.digest},()=>verifyNative('live-ack',context)===true);
 }
 // Before native navigation, only the exact still-current old owner may
 // abandon reservation; recovery acknowledgement happens after lease release.
 function cancelOld(context){
  if(!matches(context,'restore')||verifyNative('old-current',context)!==true)return false;
  return channel.abort(tx,()=>verifyNative('old-current',context)===true);
 }
 function acknowledgeOld(context){
  if(!matches(context,'restore')||verifyNative('old-released',context)!==true)return false;
  return channel.acknowledgeRecovery({...tx,selectedDigest:tx.oldDigest},()=>verifyNative('old-released',context)===true);
 }
 return Object.freeze({begin,arm,finalize,authorityAllows,acknowledgeLive,cancelOld,acknowledgeOld});
}
// Startup after process death: global journal is primary authority. The old
// process's per-document grants never survive. This object is constructed only
// by the exclusive native process after signed archive+checkpoint verification.
function createStartup({channel,readPackage,verifyNative}){
 const recovery=channel?.recover(),archives=channel?.recoveryArchives?.();
 if(channel?.writer!==true||recovery?.state!=='recovery-required'||!archives||typeof readPackage!=='function'||typeof verifyNative!=='function')return null;
 const row=recovery.row,tx=row.transaction,w=tx.checkpointWitness;
 if(!verifyCheckpoint(recovery.checkpoint,w)||tx.checkpointDigest!==w.digest||
    recovery.selected.digest!==(row.phase==='published'?tx.candidate.digest:tx.old.digest))throw Error('Signed startup recovery identity mismatch.');
 const oldPackage=readPackage(archives.old.bytes),candidatePackage=readPackage(archives.candidate.bytes),oldGeneration=generation(oldPackage),candidateGeneration=generation(candidatePackage);
 if(oldPackage?.manifest?.id!==ID||candidatePackage?.manifest?.id!==ID||oldPackage.manifest.version!==tx.old.version||candidatePackage.manifest.version!==tx.candidate.version||w.owner.version!==tx.old.version||w.oldPackageDigest!==oldGeneration||!candidateGeneration)throw Error('Signed startup archive identity mismatch.');
 const oldOwner=copy(w.owner),checkpoint={owner:oldOwner,leaseId:w.leaseId,receipt:w.receipt,digest:w.digest,oldPackageDigest:oldGeneration,snapshot:JSON.parse(recovery.checkpoint.toString('utf8'))};
 const selectedOld=row.phase!=='published',phase=selectedOld?'rollback':'restore',selectedDigest=selectedOld?tx.old.digest:tx.candidate.digest;
 const selectedGeneration=selectedOld?oldGeneration:candidateGeneration,args={ticket:tx.ticket,oldDigest:tx.old.digest,candidateDigest:tx.candidate.digest,checkpointDigest:tx.checkpointDigest};let published=null;
 function matches(c){
  const d=c?.descriptor,info=c?.info;
  return !!d&&d.phase===phase&&d.ticket!==tx.ticket&&d.ticket===info?.ticket&&sameOwner(d.previousOwner,oldOwner)&&equal(d.checkpoint,checkpoint)&&
   ['pluginId','ownerId','projectId','tabId','activityId'].every(k=>d.owner?.[k]===oldOwner[k])&&d.owner.sessionId!==oldOwner.sessionId&&d.owner.documentGeneration!==oldOwner.documentGeneration&&
   d.owner.version===(selectedOld?tx.old.version:tx.candidate.version)&&d.pending.packageDigest===selectedGeneration&&info.packageDigest===selectedGeneration&&info.checkpointReceipt===checkpoint.receipt&&info.workspaceDigest===checkpoint.digest&&
   generation(c.pkg)===selectedGeneration&&(selectedOld?d.rollbackOfTicket===tx.ticket:d.rollbackOfTicket==null);
 }
 function finalize(c){
  if(!matches(c)||verifyNative('native-publication',c)!==true)return false;
  const current=channel.recover();if(current?.state!=='recovery-required'||current.row.transaction.ticket!==tx.ticket||current.selected.digest!==selectedDigest)return false;
  if(selectedOld&&['reserved','armed'].includes(current.row.phase)&&channel.abort(args,()=>verifyNative('native-publication',c)===true)!==true)return false;
  if(selectedOld&&channel.recover().row.phase!=='aborted'||!selectedOld&&channel.recover().row.phase!=='published')return false;
  published={owner:copy(c.descriptor.owner),publicationId:c.info.publicationId};return true;
 }
 function authorityAllows(c){
  return !!published&&matches(c)&&sameOwner(published.owner,c.descriptor.owner)&&published.publicationId===c.info.publicationId&&channel.selected()?.revision?.digest===selectedDigest&&
   ['native-publication','live-ack'].includes(c.authorization)&&verifyNative(c.authorization,c)===true;
 }
 const hooks=Object.freeze({begin:()=>false,arm:c=>matches(c)&&verifyNative('local-publication-ack',c)===true,finalize,authorityAllows,
  acknowledgeLive:c=>authorityAllows(c)&&verifyNative('live-ack',c)===true&&channel.acknowledgeRecovery({...args,selectedDigest},()=>verifyNative('live-ack',c)===true),cancelOld:()=>false,acknowledgeOld:()=>false});
 return Object.freeze({hooks,oldPackage,candidatePackage,plan:Object.freeze({oldOwner,checkpoint,oldPending:{version:tx.old.version,packageDigest:oldGeneration},candidatePending:{version:tx.candidate.version,packageDigest:candidateGeneration},selectedOld,transactionTicket:tx.ticket})});
}
module.exports=Object.freeze({create,createStartup,verifyCheckpoint});